import { ApiError, createHttp, type TokenPair, type TokenStore } from '../src/api/http';
import { createMockTasksApi } from '../src/api/tasksMock';
import { createTaskToolsApi } from '../src/api/taskTools';
import { createMockTaskToolsApi } from '../src/api/taskToolsMock';
import type { Me } from '../src/api/types';
import { linkedStatus, maySeeLinkedMoney } from '../src/lib/linkedMoney';

function harness(status: number, body: unknown) {
  const saved: TokenPair = { accessToken: 'tok', refreshToken: 'r', signedIn: true };
  const tokens: TokenStore = { load: async () => saved, save: async () => {} };
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url.replace('https://api.test/api/v1', ''));
    return { ok: status < 300, status, text: async () => JSON.stringify(body) } as Response;
  }) as unknown as typeof fetch;
  return { urls, api: createTaskToolsApi(createHttp({ baseUrl: 'https://api.test/api/v1', fetch: fetchFn, tokens })) };
}
const who = (id: string, role: string, team?: string) => ({ id, role, staff: team ? { team } : null }) as unknown as Me;

test('a task and a project read RV web’s endpoints, page by page', async () => {
  const h = harness(200, { payments: { items: [], nextCursor: null } });
  await h.api.linkedMoney('task', 't1');
  await h.api.linkedMoney('project', 'p1', 'c2');
  expect(h.urls).toEqual(['/staff/tasks/t1/payments', '/staff/tasks/projects/p1/payments?cursor=c2']);
});

test('a refusal is passed on, never shown as an empty list', async () => {
  const h = harness(403, { message: 'Only the owner sees its money.' });
  await expect(h.api.linkedMoney('task', 't1')).rejects.toBeInstanceOf(ApiError);
});

test('only the people the server lets in ask for it', () => {
  const people = ['maker', 'doer'];
  expect(maySeeLinkedMoney(who('a', 'admin'), { people })).toBe(true);
  expect(maySeeLinkedMoney(who('b', 'staff', 'accounts'), { people })).toBe(true);
  expect(maySeeLinkedMoney(who('doer', 'staff', 'sales'), { people })).toBe(true);
  expect(maySeeLinkedMoney(who('other', 'staff', 'sales'), { people })).toBe(false);
  expect(maySeeLinkedMoney(who('doer', 'customer'), { people })).toBe(false);
});

test('an unknown status shows as the server sent it, and the demo adds up', async () => {
  expect(linkedStatus('paid')).toBe('Paid');
  expect(linkedStatus('something_new')).toBe('something_new');
  const page = await createMockTaskToolsApi(createMockTasksApi()).linkedMoney('task', 't1');
  const paid = page.payments.items.filter((r) => r.status === 'paid').reduce((n, r) => n + r.amount, 0);
  expect(page.totals?.paid.amount).toBe(paid);
});
