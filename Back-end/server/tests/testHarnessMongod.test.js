import mongoose from 'mongoose';

/**
 * Guards the shared test mongod's configuration (tests/globalSetup.js).
 *
 * FTDC, mongod's self-diagnostics thread, aborted the whole server mid-run on this
 * project's full suite (13 identical SIGABRT crash reports, 2026-12-03..09), after
 * which every remaining suite failed with ECONNREFUSED. If FTDC is ever switched back
 * on — e.g. the args get dropped while editing globalSetup — this fails at once
 * instead of the next full run dying an hour in.
 */
describe('test mongod (globalSetup)', () => {
  const admin = () => mongoose.connection.db.admin();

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
