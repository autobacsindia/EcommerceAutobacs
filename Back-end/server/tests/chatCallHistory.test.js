/**
 * Call history (GET /chat/calls) and the ring on staff phones — what the RV
 * Chats app's Calls tab and incoming-call screen depend on.
 *
 * What must hold:
 *   - I see only calls I was in, newest first, each from MY side: outgoing /
 *     incoming, answered / missed / declined / cancelled, with the duration.
 *     A caller giving up before I answered is a MISSED call for me.
 *   - Keyset pages: `limit` rows, `nextBefore` until the last page (then null);
 *     no row repeated or skipped across pages; bad cursor / limit → 400.
 *   - Staff and admins only (customer 403, no login 401).
 *   - A ring reaches the callee's PHONES (Expo) on the loud `calls` channel,
 *     expiring with the ring, with the call in `data` — and never the caller's.
 *   - The history indexes are declared, so the index script builds them.
 */
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

const pushed = [];
jest.unstable_mockModule('../services/hr/notify/expoPush.js', () => ({
  EXPO_TOKEN_RE: /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$/,
  EXPO_PUSH_URL: 'https://exp.host/--/api/v2/push/send',
  ExpoTransportError: class extends Error {},
  getExpoReceipts: async () => ({}),
  sendExpoPush: async (messages) => {
    pushed.push(...messages);
    return messages.map(() => ({ ok: true, id: 't' }));
  },
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: ChatCall } = await import('../models/ChatCall.js');
const { historyOutcome, RING_MS } = await import('../services/chatCallService.js');
const { INDEXES } = await import('../scripts/create-chat-call-indexes.js');

const B = '/api/v1';
const PW = 'SecurePass123!';
const APP = { 'X-Client': 'rv-chats' };
const token = (k) => `ExponentPushToken[${k.padEnd(22, 'x')}]`;
const settle = async () => { for (let i = 0; i < 40 && !pushed.length; i += 1) await new Promise((r) => setTimeout(r, 25)); };

let n = 0;
async function person(name, role = 'staff', team = 'sales') {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({
    name, email, role, ...(role === 'customer' ? {} : { staff: { team, isHead: false, active: true } }),
    phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4),
  });
  const res = await request(app).post(`${B}/auth/login`).set(APP).send({ email, password: PW });
  const h = { ...APP, Authorization: `Bearer ${res.body.accessToken}` };
  return {
    user, id: String(user._id),
    get: (u) => request(app).get(`${B}${u}`).set(h),
    post: (u, body = {}) => request(app).post(`${B}${u}`).set(h).send(body),
    put: (u, body = {}) => request(app).put(`${B}${u}`).set(h).send(body),
  };
}
const dmBetween = async (a, b) => (await a.post('/chat/dm', { userId: b.id })).body.channel.id;

/** A finished call row written straight to the collection (history is read-only). */
let t0 = Date.parse('2026-12-01T09:00:00Z');
async function pastCall(channel, caller, callee, x = {}) {
  t0 += 60_000;
  const at = new Date(t0);
  return ChatCall.create({
    channel, caller: caller.user._id, callee: callee.user._id, media: 'audio', status: 'ended', live: false,
    ringUntil: new Date(t0 + RING_MS), createdAt: at, endedAt: new Date(t0 + 5000), endReason: 'missed', ...x,
  });
}

beforeAll(async () => { await dbHandler.connect(); await ChatCall.init(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});
afterEach(async () => { await dbHandler.clearDatabase(); pushed.length = 0; });

describe('historyOutcome — each call from my side', () => {
  const me = '64b000000000000000000001';
  const them = '64b000000000000000000002';
  const call = (x) => ({ caller: me, callee: them, live: false, status: 'ended', answeredAt: null, ...x });
  test.each([
    ['I called, they answered', call({ endReason: 'completed', answeredAt: new Date() }), me, 'outgoing', 'completed'],
    ['I called, they declined', call({ endReason: 'declined' }), me, 'outgoing', 'declined'],
    ['I called, nobody answered', call({ endReason: 'missed' }), me, 'outgoing', 'missed'],
    ['I hung up before they answered', call({ endReason: 'cancelled' }), me, 'outgoing', 'cancelled'],
    ['they called, I answered', call({ endReason: 'completed', answeredAt: new Date() }), them, 'incoming', 'completed'],
    ['they called, I did not answer', call({ endReason: 'missed' }), them, 'incoming', 'missed'],
    ['they gave up before I answered', call({ endReason: 'cancelled' }), them, 'incoming', 'missed'],
    ['they called, I declined', call({ endReason: 'declined' }), them, 'incoming', 'declined'],
    ['dropped mid-call', call({ endReason: 'failed', answeredAt: new Date() }), me, 'outgoing', 'failed'],
    ['dropped before an answer (callee side)', call({ endReason: 'failed' }), them, 'incoming', 'missed'],
    ['still ringing', call({ live: true, status: 'ringing', endReason: undefined }), them, 'incoming', 'ringing'],
  ])('%s', (_label, c, viewer, direction, outcome) => {
    expect(historyOutcome(c, viewer)).toEqual({ direction, outcome });
  });
});

describe('GET /chat/calls', () => {
  test('only my calls, newest first, from my side, with duration and the other person', async () => {
    const asha = await person('Asha');
    const bala = await person('Bala');
    const chen = await person('Chen');
    const ab = await dmBetween(asha, bala);
    const bc = await dmBetween(bala, chen);
    await pastCall(ab, asha, bala, { endReason: 'cancelled' });
    const answered = new Date(t0 + 60_000 + 2000);
    await pastCall(ab, bala, asha, { media: 'video', endReason: 'completed', answeredAt: answered, endedAt: new Date(answered.getTime() + 125_000) });
    await pastCall(bc, bala, chen); // not Asha's call

    const res = await asha.get('/chat/calls');
    expect(res.status).toBe(200);
    expect(res.body.nextBefore).toBeNull();
    expect(res.body.calls).toHaveLength(2);
    const [newest, older] = res.body.calls;
    expect(newest).toMatchObject({
      channelId: ab, media: 'video', direction: 'incoming', outcome: 'completed', durationSec: 125,
      peer: { id: bala.id, name: 'Bala' },
    });
    expect(older).toMatchObject({ direction: 'outgoing', outcome: 'cancelled', durationSec: 0, peer: { id: bala.id } });
    // Bala sees the same first call as a missed call (Asha gave up before he answered).
    const forBala = (await bala.get('/chat/calls')).body.calls;
    expect(forBala.find((c) => c.id === older.id)).toMatchObject({ direction: 'incoming', outcome: 'missed' });
    // No device ids or internals leak into history.
    expect(Object.keys(newest).sort()).toEqual(
      ['answeredAt', 'at', 'channelId', 'direction', 'durationSec', 'endedAt', 'id', 'media', 'outcome', 'peer'].sort(),
    );
  });

  test('keyset pages: every call exactly once, nextBefore null on the last page', async () => {
    const asha = await person('Asha');
    const bala = await person('Bala');
    const ab = await dmBetween(asha, bala);
    for (let i = 0; i < 7; i += 1) await pastCall(ab, i % 2 ? asha : bala, i % 2 ? bala : asha);

    const seen = [];
    let before = null;
    for (let page = 0; page < 5; page += 1) {
      const res = await asha.get(`/chat/calls?limit=3${before ? `&before=${before}` : ''}`);
      expect(res.status).toBe(200);
      seen.push(...res.body.calls.map((c) => c.id));
      before = res.body.nextBefore;
      if (!before) break;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    const all = (await ChatCall.find({}).sort({ _id: -1 }).lean()).map((c) => String(c._id));
    expect(seen).toEqual(all);
    // Exactly a page's worth left: the last page still says null (no empty extra page).
    const exact = await asha.get('/chat/calls?limit=7');
    expect(exact.body.calls).toHaveLength(7);
    expect(exact.body.nextBefore).toBeNull();
  });

  test('no calls yet → empty list', async () => {
    const asha = await person('Asha');
    expect((await asha.get('/chat/calls')).body).toMatchObject({ success: true, calls: [], nextBefore: null });
  });

  test('bad cursor or page size is a 400, never a crash or a full scan', async () => {
    const asha = await person('Asha');
    expect((await asha.get('/chat/calls?before=nope')).status).toBe(400);
    expect((await asha.get('/chat/calls?limit=0')).status).toBe(400);
    expect((await asha.get('/chat/calls?limit=500')).status).toBe(400);
  });

  test('customers and signed-out callers are refused', async () => {
    const cust = await person('Cust', 'customer');
    expect((await cust.get('/chat/calls')).status).toBe(403);
    expect((await request(app).get(`${B}/chat/calls`)).status).toBe(401);
  });

  test('the history query rides the declared indexes', () => {
    const names = INDEXES.map(([, o]) => o.name);
    expect(names).toEqual(expect.arrayContaining(['chat_call_history_caller', 'chat_call_history_callee']));
  });
});

describe('a ring reaches the phones', () => {
  test('callee phones get a loud, short-lived ring with the call in data; the caller gets nothing', async () => {
    const asha = await person('Asha');
    const bala = await person('Bala');
    expect((await asha.put('/chat/push-token', { token: token('asha'), platform: 'android' })).status).toBe(200);
    expect((await bala.put('/chat/push-token', { token: token('bala'), platform: 'ios' })).status).toBe(200);
    const ab = await dmBetween(asha, bala);

    const res = await asha.post(`/chat/channels/${ab}/calls`, { media: 'audio', deviceId: 'phone-asha-0001' });
    expect(res.status).toBe(200);
    await settle();
    const rings = pushed.filter((m) => m.data?.type === 'call');
    expect(rings).toHaveLength(1);
    expect(rings[0]).toMatchObject({
      to: token('bala'),
      title: 'Asha is calling you',
      body: 'Voice call — tap to answer',
      channelId: 'call_ring',
      categoryId: 'call',
      ttl: Math.ceil(RING_MS / 1000),
      data: { type: 'call', callId: res.body.call.id, channelId: ab, media: 'audio', callerId: asha.id, callerName: 'Asha' },
    });
  });

  test('an ordinary chat message still uses the chat channel with no ttl', async () => {
    const asha = await person('Asha');
    const bala = await person('Bala');
    await bala.put('/chat/push-token', { token: token('bala2'), platform: 'android' });
    const ab = await dmBetween(asha, bala);
    await asha.post(`/chat/channels/${ab}/messages`, { text: 'hi', clientId: 'hist-msg-000001' });
    await settle();
    const msg = pushed.find((m) => m.data?.type === 'chat');
    expect(msg).toMatchObject({ channelId: 'chat' });
    expect(msg).not.toHaveProperty('ttl');
  });
});
