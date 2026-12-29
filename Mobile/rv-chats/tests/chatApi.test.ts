import { createChatApi, messageForm } from '../src/api/chat';
import type { Http } from '../src/api/http';

function fakeHttp() {
  const calls: { method: string; path: string; body?: unknown; form?: boolean }[] = [];
  const reply = (r: unknown) => Promise.resolve(r);
  const http = {
    get: (path: string) => (calls.push({ method: 'GET', path }), reply({ channels: [], people: [], messages: [], nextBefore: null })),
    post: (path: string, body?: unknown) => (calls.push({ method: 'POST', path, body }), reply({ message: {}, thread: null, channel: { id: 'c9' } })),
    put: (path: string, body?: unknown) => (calls.push({ method: 'PUT', path, body }), reply({})),
    patch: (path: string, body?: unknown) => (calls.push({ method: 'PATCH', path, body }), reply({ message: {} })),
    del: (path: string, body?: unknown) => (calls.push({ method: 'DELETE', path, body }), reply({})),
    upload: (path: string) => (calls.push({ method: 'POST', path, form: true }), reply({ message: {}, thread: null })),
    request: (path: string, o: { method?: string; body?: unknown }) => (calls.push({ method: o.method ?? 'GET', path, body: o.body }), reply({ accessToken: 'a', refreshToken: 'r' })),
    setTokens: jest.fn(async () => {}),
    logout: jest.fn(async () => {}),
  } as unknown as Http;
  return { http, calls };
}

test('uses the existing web chat endpoints', async () => {
  const { http, calls } = fakeHttp();
  const api = createChatApi(http, async () => new Blob());
  await api.channels();
  await api.messages('c1', 40);
  await api.send('c1', { text: 'hi @Priya', clientId: 'cid-12345678', mentions: ['u2'] });
  await api.send('c1', { text: 'reply', clientId: 'cid-87654321', threadRoot: 'r1' });
  await api.markRead('c1', 12);
  await api.openDm(['u2']);
  await api.openDm(['u2', 'u3']);
  await api.search('brake pads');
  await api.setNotify('c1', 'mentions');
  await api.registerPush('ExponentPushToken[abc]', 'android');
  expect(calls).toEqual([
    { method: 'GET', path: '/chat/channels' },
    { method: 'GET', path: '/chat/channels/c1/messages?before=40&limit=40' },
    { method: 'POST', path: '/chat/channels/c1/messages', body: { text: 'hi @Priya', clientId: 'cid-12345678', mentions: ['u2'] } },
    { method: 'POST', path: '/chat/channels/c1/messages', body: { text: 'reply', clientId: 'cid-87654321', threadRoot: 'r1' } },
    { method: 'POST', path: '/chat/channels/c1/read', body: { seq: 12, part: 'all' } },
    { method: 'POST', path: '/chat/dm', body: { userId: 'u2' } },
    { method: 'POST', path: '/chat/dm', body: { userIds: ['u2', 'u3'] } },
    { method: 'GET', path: '/chat/search?q=brake%20pads&limit=25' },
    { method: 'PUT', path: '/chat/channels/c1/notify', body: { notify: 'mentions' } },
    { method: 'PUT', path: '/chat/push-token', body: { token: 'ExponentPushToken[abc]', platform: 'android' } },
  ]);
});

test('files go as one multipart upload; login keeps the token pair', async () => {
  const { http, calls } = fakeHttp();
  const api = createChatApi(http, async () => new Blob());
  await api.send('c1', { text: '', clientId: 'cid-12345678', files: [{ uri: 'file:///a.jpg', name: 'a.jpg', mime: 'image/jpeg' }] });
  expect(calls[0]).toEqual({ method: 'POST', path: '/chat/channels/c1/messages', form: true });
  await api.login(' priya@autobacs.test ', 'pw');
  expect(calls[1]).toEqual({ method: 'POST', path: '/auth/login', body: { email: 'priya@autobacs.test', password: 'pw' } });
  expect(http.setTokens).toHaveBeenCalledWith({ accessToken: 'a', refreshToken: 'r', signedIn: true });
});

test('star / pin / mark unread / starred use the web chat routes, ids encoded', async () => {
  const { http, calls } = fakeHttp();
  const api = createChatApi(http, async () => new Blob());
  await api.star('m/1', true);
  await api.star('m1', false);
  await api.pin('m1', true);
  await api.markUnread('m1');
  await api.starred();
  await api.starred('s9');
  expect(calls).toEqual([
    { method: 'PUT', path: '/chat/messages/m%2F1/star', body: { on: true } },
    { method: 'PUT', path: '/chat/messages/m1/star', body: { on: false } },
    { method: 'PUT', path: '/chat/messages/m1/pin', body: { on: true } },
    { method: 'POST', path: '/chat/messages/m1/unread', body: {} },
    { method: 'GET', path: '/chat/starred?limit=25' },
    { method: 'GET', path: '/chat/starred?before=s9&limit=25' },
  ]);
});

test('a long thread is read page by page until the newest reply, within a fixed bound', async () => {
  const paths: string[] = [];
  const page = (from: number, more: boolean) => ({
    root: { id: 'root' },
    replies: Array.from({ length: 100 }, (_, i) => ({ id: `r${from + i}`, seq: from + i })),
    nextAfter: more ? from + 99 : null,
  });
  const http = {
    get: (path: string) => {
      paths.push(path);
      const after = Number(/after=(\d+)/.exec(path)?.[1] ?? 0);
      return Promise.resolve(after === 0 ? page(1, true) : after === 100 ? page(101, true) : { root: { id: 'root' }, replies: [{ id: 'r201', seq: 201 }], nextAfter: null });
    },
  } as unknown as Http;
  const t = await createChatApi(http, async () => new Blob()).thread('root');
  expect(t.replies).toHaveLength(201);
  expect(t.replies[200]).toMatchObject({ id: 'r201' });
  expect(paths).toEqual(['/chat/messages/root/thread?limit=100', '/chat/messages/root/thread?after=100&limit=100', '/chat/messages/root/thread?after=200&limit=100']);
});

test('a thread that never ends stops at the page bound', async () => {
  let n = 0;
  const http = { get: () => Promise.resolve({ root: {}, replies: [{ id: `r${(n += 1)}` }], nextAfter: n }) } as unknown as Http;
  const t = await createChatApi(http, async () => new Blob()).thread('root');
  expect(n).toBe(10);
  expect(t.replies).toHaveLength(10);
});

test('@all, @team and orders go with the message; nothing extra when there are none', async () => {
  const { http, calls } = fakeHttp();
  const api = createChatApi(http, async () => new Blob());
  await api.send('c1', { text: '@all @gtm', clientId: 'cid-12345678', mentionAll: true, mentionTeams: ['sales'], orderIds: ['o1'] });
  await api.send('c1', { text: 'hi', clientId: 'cid-12345679', mentionAll: false, mentionTeams: [], orderIds: [] });
  expect(calls.map((c) => c.body)).toEqual([
    { text: '@all @gtm', clientId: 'cid-12345678', mentionAll: true, mentionTeams: ['sales'], orderIds: ['o1'] },
    { text: 'hi', clientId: 'cid-12345679' },
  ]);
});

test('the same with files: the form fields the server reads', async () => {
  const form = await messageForm(
    { text: '@all', clientId: 'cid-12345678', mentionAll: true, mentionTeams: ['sales', 'hr'], orderIds: ['o1'], files: [] },
    async () => new Blob(),
  );
  expect([form.get('mentionAll'), form.get('mentionTeams'), form.get('orderIds')]).toEqual(['true', '["sales","hr"]', '["o1"]']);
  const plain = await messageForm({ text: 'hi', clientId: 'cid-12345678', mentionAll: false }, async () => new Blob());
  expect([plain.get('mentionAll'), plain.get('mentionTeams'), plain.get('orderIds')]).toEqual([null, null, null]);
});

test('call link, order list and deleted groups use the web chat routes', async () => {
  const { http, calls } = fakeHttp();
  const api = createChatApi(http, async () => new Blob());
  await api.setMeet('c1', 'https://meet.google.com/abc-defg-hij');
  await api.setMeet('c1', null);
  expect(await api.recentOrders()).toEqual([]);
  expect(await api.deletedGroups()).toEqual([]);
  expect(await api.restoreGroup('g1')).toEqual({ id: 'c9' });
  expect(calls).toEqual([
    { method: 'PUT', path: '/chat/channels/c1/meet', body: { url: 'https://meet.google.com/abc-defg-hij' } },
    { method: 'PUT', path: '/chat/channels/c1/meet', body: { url: null } },
    { method: 'GET', path: '/chat/orders/recent' },
    { method: 'GET', path: '/chat/groups/deleted' },
    { method: 'POST', path: '/chat/groups/g1/restore', body: {} },
  ]);
});
