import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { MongoMemoryReplSet } from 'mongodb-memory-server';

/**
 * Jest globalSetup — boots ONE in-memory MongoDB for the whole run.
 *
 * This used to live in `tests/setup.js` (setupFilesAfterEnv), which Jest executes
 * once per *test file*. That spawned a separate `mongod` process for each of the
 * ~167 suites — roughly 2.5s of fixed startup cost per file, paid even by pure
 * unit suites that never open a connection. It was the single largest component
 * of the suite's wall time.
 *
 * globalSetup runs once, in the main Jest process, *before* any worker is forked,
 * so `process.env` written here is inherited by every worker. Each test file then
 * connects to this one server under its own database name (see tests/setup.js),
 * which preserves the previous per-file isolation without the per-file process.
 *
 * A REPLICA SET, not a standalone. Order creation wraps order + payment record +
 * cart clear in a MongoDB transaction, as CLAUDE.md requires for multi-document
 * writes, and transactions need a replica set or mongos. Against a standalone every
 * checkout returned 500 "Transaction numbers are only allowed on a replica set
 * member or mongos", which read as broken order code rather than a harness gap.
 */

/**
 * Extra `mongod` flags for the test server. Each one is here because of a measured
 * failure, not as tuning.
 *
 * ROOT CAUSE of the mid-run "mass ECONNREFUSED" crashes: mongod ran out of FILE
 * DESCRIPTORS. WiredTiger keeps one file per collection and per index, and every
 * suite builds a fresh database of ~100 models — about 670 `.wt` files per test
 * file. mongod's default only closes an idle file handle after 600 s, so a run never
 * gave any back: measured locally, 8 test files left 5,400 descriptors open, growing
 * linearly. A full run (~480 files, ~300k handles) passes the Mac's per-process cap
 * (kern.maxfilesperproc 122,880); a 165-file CI shard passes the runner's 65,536.
 * The first CI full-suite run proved it: 944 x "Too many open files" in mongod's log,
 * then an fassert in WiredTigerIndex::create (2026-12-09, shard 1).
 *
 * `file_manager=(close_idle_time=15,...)` — close a handle 15 s after its last use
 * (dropped test databases are never touched again). The same 8 files now hold a flat
 * ~1,000–1,400 descriptors however long the run is, at the same speed.
 *
 * `diagnosticDataCollectionEnabled=false` — turns off FTDC, mongod's once-a-second
 * self-diagnostics thread. On the Mac it was the first victim of the exhaustion: all
 * 13 macOS crash reports (2026-12-03..09, ~/Library/Logs/DiagnosticReports/mongod-*.ips)
 * are std::terminate() from the FTDCController thread, which mongod 7.0 treats as
 * process-fatal on any error (here: failing to open its diagnostic.data file). It only
 * feeds MongoDB support tooling; a throwaway test server has no use for it.
 *
 * `wiredTigerCacheSizeGB=1` — mongod otherwise reserves 50% of (RAM - 1 GB) for its
 * cache: ~15.5 GB on the 32 GB dev Mac, per run. Test data is a few MB, and several
 * sessions' runs used to overlap; one GB is ample and keeps a run's footprint small.
 */
export const TEST_MONGOD_ARGS = Object.freeze([
  '--wiredTigerEngineConfigString', 'file_manager=(close_idle_time=15,close_scan_interval=5,close_handle_minimum=250)',
  '--setParameter', 'diagnosticDataCollectionEnabled=false',
  '--wiredTigerCacheSizeGB', '1',
]);

/** Lines of mongod output kept in memory, written out only if mongod dies mid-run. */
const LOG_TAIL_LINES = 400;

/**
 * If mongod exits while tests are still running, every later suite fails with
 * ECONNREFUSED and the actual reason (mongod's own last log lines, including the
 * exception behind a std::terminate) was lost. Keep a rolling tail of its output in
 * memory and, on an unexpected exit, write it to a file and say so loudly — once,
 * in the main Jest process, rather than as 400 identical connection errors.
 */
function watchForUnexpectedExit(replSet, state) {
  for (const server of replSet.servers) {
    const instance = server.instanceInfo?.instance;
    if (!instance) continue;

    const tail = [];
    const remember = (line) => {
      tail.push(String(line).trimEnd());
      if (tail.length > LOG_TAIL_LINES) tail.shift();
    };
    instance.on('instanceSTDOUT', remember);
    instance.on('instanceSTDERR', remember);

    instance.once('instanceClosed', (code, signal) => {
      if (state.stopping) return;

      const file = path.join(os.tmpdir(), `jest-mongod-crash-${process.pid}-${Date.now()}.log`);
      let where = file;
      try {
        fs.writeFileSync(file, `${tail.join('\n')}\n`);
      } catch (error) {
        where = `(could not write ${file}: ${error.message})`;
      }

      console.error(
        `\n[jest globalSetup] The test mongod EXITED MID-RUN (code=${code}, signal=${signal}).\n` +
        'Every suite from here on will fail with ECONNREFUSED: that is this crash, not your change.\n' +
        `mongod's last ${tail.length} log lines: ${where}\n`
      );
    });
  }
}

export default async function globalSetup() {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    instanceOpts: [{ launchTimeout: 120000, args: [...TEST_MONGOD_ARGS] }], // 2 minutes for slow CI
    binary: {
      version: '7.0.14' // Match production MongoDB version
    }
  });

  const state = { stopping: false };
  watchForUnexpectedExit(replSet, state);

  // globalTeardown reads these to stop the server. Jest runs globalSetup and
  // globalTeardown in the same process, so globalThis carries across.
  globalThis.__MONGO_REPLSET__ = replSet;
  globalThis.__MONGO_REPLSET_STATE__ = state;

  // Workers are forked after this returns and inherit process.env.
  process.env.MONGO_TEST_URI = replSet.getUri();
}
