import { createHttp, type TokenPair, type TokenStore } from '../src/api/http';
import { createMockTasksApi } from '../src/api/tasksMock';
import { createTaskToolsApi } from '../src/api/taskTools';
import { createMockTaskToolsApi } from '../src/api/taskToolsMock';

function harness(status: number, body: unknown) {
  const saved: TokenPair = { accessToken: 'tok', refreshToken: 'r', signedIn: true };
  const tokens: TokenStore = { load: async () => saved, save: async () => {} };
  const calls: [string, string, unknown][] = [];
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    calls.push([(init.method as string) ?? 'GET', url.replace('https://api.test/api/v1', ''), init.body ? JSON.parse(String(init.body)) : undefined]);
    const text = JSON.stringify(body);
    return { ok: status < 300, status, text: async () => text } as Response;
  }) as unknown as typeof fetch;
  return { calls, api: createTaskToolsApi(createHttp({ baseUrl: 'https://api.test/api/v1', fetch: fetchFn, tokens })) };
}

describe('task tools use RV web’s endpoints', () => {
  test('links and time', async () => {
    const h = harness(200, { tasks: [], timer: null, entries: [] });
    await h.api.addLink('t1', 'waiting_on', 't2');
    await h.api.removeLink('t1', 'k1');
    await h.api.startTimer('t1');
    await h.api.stopTimer();
    await h.api.addTime('t1', { minutes: 90, on: '2026-12-29', note: '' }, 'cid');
    expect(h.calls).toEqual([
      ['POST', '/staff/tasks/t1/links', { kind: 'waiting_on', taskId: 't2' }], ['DELETE', '/staff/tasks/t1/links/k1', undefined],
      ['POST', '/staff/tasks/t1/time/start', undefined], ['POST', '/staff/tasks/time/stop', undefined],
      ['POST', '/staff/tasks/t1/time', { minutes: 90, on: '2026-12-29', note: '', clientId: 'cid' }],
    ]);
  });
  test('month leaves out unset filters; many at once carries each revision', async () => {
    const h = harness(200, { results: [], tasks: [] });
    await h.api.month({ month: '2026-12', who: 'me', group: 'all', priority: '', place: '' });
    await h.api.bulk([{ id: 'a', rev: 2 }], { priority: 'high' });
    expect(h.calls).toEqual([
      ['GET', '/staff/tasks/month?month=2026-12&who=me&group=all', undefined],
      ['POST', '/staff/tasks/bulk', { items: [{ id: 'a', rev: 2 }], changes: { priority: 'high' } }],
    ]);
  });
  test('projects, details and slips send the revision; a conflict reaches the screen', async () => {
    const h = harness(409, { success: false, message: 'Someone changed this project.' });
    await expect(h.api.updateProject({ id: 'p1', rev: 5 }, { archived: true })).rejects.toMatchObject({ status: 409 });
    await expect(h.api.saveDetails({ id: 'p1', rev: 5 }, { template: 'sales', values: { a: '1' }, custom: [] })).rejects.toMatchObject({ status: 409 });
    await expect(h.api.saveSlip({ id: 'p1', rev: 5 }, 'gate pass', {})).rejects.toMatchObject({ status: 409 });
    expect(h.calls).toEqual([
      ['PATCH', '/staff/tasks/projects/p1', { rev: 5, archived: true }],
      ['PUT', '/staff/tasks/projects/p1/details', { rev: 5, template: 'sales', values: { a: '1' }, custom: [] }],
      ['PUT', '/staff/tasks/projects/p1/slips/gate%20pass', { rev: 5, values: {} }],
    ]);
  });
  test('lists: a refusal is an error, not a success', async () => {
    const h = harness(403, { success: false, message: 'Only the team head or the admin can change folders and lists.' });
    await expect(h.api.deleteSpaceItem('l1')).rejects.toMatchObject({ status: 403 });
  });
});

test('demo: changing many reports the one that was changed by someone else', async () => {
  const tasks = createMockTasksApi();
  const r = await createMockTaskToolsApi(tasks).bulk([{ id: 't104', rev: 1 }, { id: 't101', rev: 99 }], { priority: 'high' });
  expect([r.changed, r.failed]).toEqual([1, 1]);
  expect((await tasks.task('t104')).priority).toBe('high');
});
