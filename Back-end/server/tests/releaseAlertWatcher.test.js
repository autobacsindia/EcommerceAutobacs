import { jest } from '@jest/globals';
import { parseAlerts, rowsFor, watchOnce, ALERT_MARK } from '../services/releaseSlots/alertWatcher.js';
import { describe as describeLine } from '../services/workspacePush/kinds.js';

const config = { enabled: true, token: 't', repo: 'o/r', workflow: 'release-slots.yml' };
const line = (a) => `2026-12-16T16:16:03.1Z ${ALERT_MARK} ${JSON.stringify(a)}`;
const NEEDS = { key: 'release:2026-12-16:10:00 PM:needs-person', title: '10:00 PM release needs you', body: 'Merge Release PR #1233 at the slot.' };

/** A fake GitHub API: runs → jobs → log text. */
function fakeGitHub({ runs, logs }) {
  const calls = [];
  const f = jest.fn(async (url) => {
    calls.push(url);
    const body = (data, text) => ({ ok: true, status: 200, json: async () => data, text: async () => text ?? JSON.stringify(data) });
    if (url.includes('/actions/workflows/')) return body({ workflow_runs: runs });
    const job = url.match(/\/actions\/runs\/(\d+)\/jobs/);
    if (job) return body({ jobs: [{ id: Number(job[1]) * 10 }] });
    const log = url.match(/\/actions\/jobs\/(\d+)\/logs/);
    if (log) return body(null, logs[Number(log[1]) / 10] || '');
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  });
  return { f, calls };
}

/** Redis SET NX stand-in. */
const fakeRedis = () => {
  const keys = new Set();
  return {
    set: async (k) => (keys.has(k) ? null : (keys.add(k), 'OK')),
    del: async (k) => keys.delete(k),
  };
};

describe('release alerts → developer phones (no email)', () => {
  test('parseAlerts reads the marked JSON lines from a job log and ignores everything else', () => {
    const log = [
      '2026-12-16T16:16:01Z Release slots — check · 10:00 PM',
      line(NEEDS),
      `2026-12-16T16:16:04Z ${ALERT_MARK} {not json`,
      `2026-12-16T16:16:05Z ${ALERT_MARK} ${JSON.stringify({ key: '', title: 'no key' })}`,
      line(NEEDS), // repeated in one log → once
      '📱 Alert the developer team: **10:00 PM release needs you**',
    ].join('\n');
    expect(parseAlerts(log)).toEqual([NEEDS]);
    expect(parseAlerts('')).toEqual([]);
  });

  test('rowsFor gives every developer one release_alert row with the alert key', () => {
    expect(rowsFor([NEEDS], ['u1', 'u2'])).toEqual([
      { user: 'u1', key: NEEDS.key, kind: 'release_alert', title: NEEDS.title, text: NEEDS.body },
      { user: 'u2', key: NEEDS.key, kind: 'release_alert', title: NEEDS.title, text: NEEDS.body },
    ]);
  });

  test('the phone line: own mute group, reminders channel, the alert words', () => {
    const d = describeLine({ kind: 'release_alert', title: NEEDS.title, text: NEEDS.body });
    expect(d).toMatchObject({ kind: 'release_alert', group: 'releases', channel: 'reminders', title: NEEDS.title, body: NEEDS.body, path: '/' });
  });

  test('watchOnce: alert lines in a finished slot run → one notify call for the developer team', async () => {
    const { f } = fakeGitHub({ runs: [{ id: 7, event: 'workflow_dispatch', run_attempt: 1 }], logs: { 7: line(NEEDS) } });
    const notify = jest.fn(async (rows) => ({ written: rows.length }));
    const r = await watchOnce({ config, fetch: f, redis: fakeRedis(), developers: async () => ['d1', 'd2'], notify });
    expect(r).toEqual({ runs: 1, alerts: 1, written: 2 });
    expect(notify).toHaveBeenCalledWith(rowsFor([NEEDS], ['d1', 'd2']));
  });

  test('watchOnce reads each run once (Redis mark), so the next pass sends nothing', async () => {
    const redis = fakeRedis();
    const { f } = fakeGitHub({ runs: [{ id: 7, event: 'schedule' }], logs: { 7: line(NEEDS) } });
    const notify = jest.fn(async (rows) => ({ written: rows.length }));
    await watchOnce({ config, fetch: f, redis, developers: async () => ['d1'], notify });
    const again = await watchOnce({ config, fetch: f, redis, developers: async () => ['d1'], notify });
    expect(again.runs).toBe(0);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  test('pull_request / push runs are never read; runs without alerts notify nobody', async () => {
    const { f, calls } = fakeGitHub({
      runs: [{ id: 1, event: 'pull_request' }, { id: 2, event: 'push' }, { id: 3, event: 'schedule' }],
      logs: { 1: line(NEEDS), 2: line(NEEDS), 3: 'all green, released' },
    });
    const notify = jest.fn();
    const r = await watchOnce({ config, fetch: f, redis: fakeRedis(), developers: async () => ['d1'], notify });
    expect(r.alerts).toBe(0);
    expect(notify).not.toHaveBeenCalled();
    expect(calls.some((u) => u.includes('/runs/1/') || u.includes('/runs/2/'))).toBe(false);
  });

  test('a GitHub error on one run gives its Redis mark back, so the next pass retries it', async () => {
    const redis = fakeRedis();
    const notify = jest.fn(async (rows) => ({ written: rows.length }));
    let fail = true;
    const { f: ok } = fakeGitHub({ runs: [{ id: 9, event: 'schedule' }], logs: { 9: line(NEEDS) } });
    const flaky = jest.fn(async (url, init) => {
      if (fail && url.includes('/logs')) { fail = false; return { ok: false, status: 502, json: async () => ({}), text: async () => '' }; }
      return ok(url, init);
    });
    const first = await watchOnce({ config, fetch: flaky, redis, developers: async () => ['d1'], notify });
    expect(first.written).toBe(0);
    const second = await watchOnce({ config, fetch: flaky, redis, developers: async () => ['d1'], notify });
    expect(second.written).toBe(1);
  });

  test('skipped jobs have no log on GitHub (404): they are not read, and the alert still goes out', async () => {
    const { f: base } = fakeGitHub({ runs: [{ id: 7, event: 'schedule' }], logs: { 7: line(NEEDS) } });
    const f = jest.fn(async (url, init) => {
      if (url.includes('/runs/7/jobs')) {
        return { ok: true, status: 200, json: async () => ({ jobs: [{ id: 70, conclusion: 'success' }, { id: 71, conclusion: 'skipped' }] }) };
      }
      if (url.includes('/jobs/71/logs')) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
      return base(url, init);
    });
    const notify = jest.fn(async (rows) => ({ written: rows.length }));
    const r = await watchOnce({ config, fetch: f, redis: fakeRedis(), developers: async () => ['d1'], notify });
    expect(r).toEqual({ runs: 1, alerts: 1, written: 1 });
    expect(f.mock.calls.some(([url]) => url.includes('/jobs/71/'))).toBe(false);
  });

  test('no developer on the team → nothing sent, no crash', async () => {
    const { f } = fakeGitHub({ runs: [{ id: 7, event: 'schedule' }], logs: { 7: line(NEEDS) } });
    const notify = jest.fn();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await watchOnce({ config, fetch: f, redis: fakeRedis(), developers: async () => [], notify });
    expect(r.alerts).toBe(1);
    expect(notify).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  test('off without RELEASE_TRIGGER_TOKEN: no GitHub call at all', async () => {
    const f = jest.fn();
    expect(await watchOnce({ config: { ...config, enabled: false }, fetch: f })).toEqual({ runs: 0, alerts: 0, written: 0 });
    expect(f).not.toHaveBeenCalled();
  });
});
