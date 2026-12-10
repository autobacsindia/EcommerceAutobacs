import mongoose from 'mongoose';

/**
 * Guards the shared test mongod's configuration (tests/globalSetup.js).
 *
 * mongod used to run out of file descriptors mid-run (open WiredTiger files were
 * never closed), abort, and leave every remaining suite failing with ECONNREFUSED.
 * If these flags are ever dropped while editing globalSetup, this fails at once
 * instead of the next full run dying an hour in.
 */
describe('test mongod (globalSetup)', () => {
  const admin = () => mongoose.connection.db.admin();

  it('closes idle WiredTiger file handles quickly, so a long run cannot exhaust descriptors', async () => {
    // Without this a full run leaked ~670 open files per test file until mongod hit
    // "Too many open files" and aborted (see TEST_MONGOD_ARGS in globalSetup.js).
    const opts = await admin().command({ getCmdLineOpts: 1 });
    expect(opts.parsed.storage.wiredTiger.engineConfig.configString).toMatch(/file_manager=\(close_idle_time=15\b/);
  });

  it('has FTDC (diagnostic data collection) turned off', async () => {
    const res = await admin().command({ getParameter: 1, diagnosticDataCollectionEnabled: 1 });
    expect(res.diagnosticDataCollectionEnabled).toBe(false);
  });

  it('caps the WiredTiger cache at 1 GB instead of half the machine RAM', async () => {
    const status = await admin().command({ serverStatus: 1, wiredTiger: 1 });
    expect(status.wiredTiger.cache['maximum bytes configured']).toBe(1024 ** 3);
  });

  it('is a replica set, so transactions work', async () => {
    const hello = await admin().command({ hello: 1 });
    expect(hello.setName).toBeTruthy();
  });
});
