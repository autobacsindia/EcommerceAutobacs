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
 * `diagnosticDataCollectionEnabled=false` — turns off FTDC, mongod's once-a-second
 * self-diagnostics thread. Every one of the 13 mongod crash reports macOS recorded
 * between 2026-12-03 and 2026-12-09 (~/Library/Logs/DiagnosticReports/mongod-*.ips)
 * is the same SIGABRT: std::terminate() called from the FTDCController thread. In
 * mongod 7.0 that loop is `noexcept` and documented as "all exceptions thrown in
 * this loop are considered process fatal", so any error while it samples
 * serverStatus/oplog stats or writes `diagnostic.data` under a run's heavy catalog
 * churn (~480 suites each creating and dropping a database of ~100 collections)
 * kills the whole server. Every suite after that point failed with ECONNREFUSED,
 * wasting about an hour per crash. FTDC only feeds MongoDB support tooling; a
 * throwaway test server has no use for it.
 *
 * `wiredTigerCacheSizeGB=1` — mongod otherwise reserves 50% of (RAM - 1 GB) for its
 * cache: ~15.5 GB on the 32 GB dev Mac, per run. Test data is a few MB, and several
 * sessions' runs used to overlap; one GB is ample and keeps a run's footprint small.
 */
export const TEST_MONGOD_ARGS = Object.freeze([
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
