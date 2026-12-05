/**
 * "New work" pings on the panel's live stream (services/liveWork.js).
 *
 * What must hold:
 *   - A task given to Ravi pings Ravi's open panel stream within moments — not
 *     Asha (not on the task), not the giver (they did it themselves).
 *   - The ping never carries the recipient list or any task data.
 *   - The same event again (a retry) writes no new line and pings nobody.
 *   - publishWork drops junk ids, de-duplicates, and sends nothing for nobody.
 */
import http from 'http';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.unstable_mockModule('../services/hr/notify/expoPush.js', () => ({
  EXPO_TOKEN_RE: /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$/,
  EXPO_PUSH_URL: 'https://exp.host/--/api/v2/push/send',
  ExpoTransportError: class extends Error {},
  getExpoReceipts: async () => ({}),
  sendExpoPush: async (messages) => messages.map(() => ({ ok: true, id: 't' })),
}));
const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { default: WorkspaceNotification } = await import('../models/WorkspaceNotification.js');
const { default: StaffTaskInbox } = await import('../models/StaffTaskInbox.js');
const ws = await import('../services/workspacePush/index.js');
const { publishWork, workEventFor, MAX_WORK_RECIPIENTS } = await import('../services/liveWork.js');
const { onChatEvent } = await import('../services/chatEvents.js');

const PW = 'SecurePass123!';
const B = '/api/v1';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let n = 0;
async function person(name) {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({
    name, email, role: 'staff', staff: { team: 'operations', isHead: false, active: true }, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4),
  });
  const res = await request(server).post(`${B}/auth/login`).set({ 'X-Client': 'rv-workspace' }).send({ email, password: PW });
  expect(res.status).toBe(200);
  const auth = `Bearer ${res.body.accessToken}`;
  return { user, id: String(user._id), auth, post: (u, body) => request(server).post(`${B}${u}`).set({ Authorization: auth }).send(body) };
}

/** Hold /chat/stream open like a panel tab; `events` fills as data arrives. */
function openStream(p) {
  const { port } = server.address();
  const events = [];
  let buf = '';
  let req;
  const ready = new Promise((resolve, reject) => {
    req = http.get({ host: '127.0.0.1', port, path: `${B}/chat/stream`, headers: { Authorization: p.auth, Accept: 'text/event-stream' } }, (res) => {
      if (res.statusCode !== 200) { reject(new Error(`stream ${res.statusCode}`)); return; }
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)));
          if (events.some((e) => e.type === 'connected')) resolve();
        }
      });
    });
    req.on('error', () => {});
  });
  return { events, ready, close: () => req.destroy() };
}

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all([WorkspaceNotification.init(), StaffTaskInbox.init()]);
});
afterAll(async () => {
  await new Promise((resolve) => { server.close(resolve); });
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});
afterEach(async () => { await dbHandler.clearDatabase(); });

describe('panel stream: new work reaches only the people it is for', () => {
  test('a task given to Ravi pings Ravi, not Asha or the giver; no data leaks; a retry pings nobody', async () => {
    const giver = await person('Giver');
    const ravi = await person('Ravi');
    const asha = await person('Asha');
    const streams = { giver: openStream(giver), ravi: openStream(ravi), asha: openStream(asha) };
    try {
      await Promise.all(Object.values(streams).map((s) => s.ready));

      const res = await giver.post('/staff/tasks', { title: 'Fit the dash cam', assigneeIds: [ravi.id], dueOn: null });
      expect(res.status).toBe(201);
      for (let i = 0; i < 40 && !streams.ravi.events.some((e) => e.type === 'work'); i += 1) await wait(25);
      await wait(100);

      const raviWork = streams.ravi.events.filter((e) => e.type === 'work');
      expect(raviWork).toHaveLength(1);
      expect(raviWork[0]).toEqual({ type: 'work', what: 'inbox', timestamp: expect.any(Number) });
      expect(streams.asha.events.some((e) => e.type === 'work')).toBe(false);
      expect(streams.giver.events.some((e) => e.type === 'work')).toBe(false);

      // The same Inbox event again (a retried write): no new line, so no ping.
      const line = await WorkspaceNotification.findOne({ user: ravi.user._id }).lean();
      const again = await ws.notifyWorkspace([{ user: ravi.user._id, key: line.key, kind: 'assigned', task: new mongoose.Types.ObjectId(), number: 1, title: 'x' }]);
      expect(again.written).toBe(0);
      await wait(100);
      expect(streams.ravi.events.filter((e) => e.type === 'work')).toHaveLength(1);
    } finally {
      Object.values(streams).forEach((s) => s.close());
    }
  });
});

describe('publishWork / workEventFor', () => {
  test('de-duplicates, drops junk ids, sends nothing for nobody', async () => {
    const seen = [];
    const off = onChatEvent((e) => { if (e.type === 'work') seen.push(e); });
    try {
      const a = new mongoose.Types.ObjectId();
      publishWork([a, String(a), { _id: a }, 'junk', null]);
      publishWork([]);
      publishWork(['nope']);
      publishWork(undefined);
      await wait(30);
      expect(seen).toEqual([{ type: 'work', what: 'inbox', users: [String(a)] }]);

      const many = Array.from({ length: MAX_WORK_RECIPIENTS + 5 }, () => new mongoose.Types.ObjectId());
      publishWork(many, 'x');
      await wait(30);
      expect(seen[1].users).toHaveLength(MAX_WORK_RECIPIENTS);
    } finally {
      off();
    }
  });

  test('only the named people get it, without the list', () => {
    const a = String(new mongoose.Types.ObjectId());
    const b = String(new mongoose.Types.ObjectId());
    const event = { type: 'work', what: 'inbox', users: [a] };
    expect(workEventFor(a, event)).toEqual({ type: 'work', what: 'inbox' });
    expect(workEventFor({ _id: a }, event)).toEqual({ type: 'work', what: 'inbox' });
    expect(workEventFor(b, event)).toBeNull();
    expect(workEventFor(a, { type: 'message', users: [a] })).toBeNull();
    expect(workEventFor(a, { type: 'work' })).toBeNull();
    expect(workEventFor(a, null)).toBeNull();
  });
});
