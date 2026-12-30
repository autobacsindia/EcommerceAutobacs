/**
 * What a phone that draws its own incoming call needs from the server
 * (services/chatCallRing.js, stopRingOnPhones).
 *
 * What must hold:
 *   - "The ring is over" goes to the callee's NEW phones only (callRing), once per
 *     ring, with nothing to show — never to an older app, never to the caller.
 *   - It is sent on every way a ring ends (cancelled, declined, missed, answered),
 *     and not when an answered call is hung up.
 *   - The ring key: state and decline for that one call; a wrong key, another
 *     call's key, a login token and no key all get the same 404 and change nothing.
 *   - Declining twice, or after the answer, changes nothing.
 *   - An older app's ring is unchanged apart from two extra data fields.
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
const { default: ChatPushDevice } = await import('../models/ChatPushDevice.js');
const { sweepCalls } = await import('../services/chatCallService.js');
const { ringKeyFor } = await import('../services/chatCallRing.js');

const B = '/api/v1';
const PW = 'SecurePass123!';
const APP = { 'X-Client': 'rv-chats' };
const token = (k) => `ExponentPushToken[${k.padEnd(22, 'x')}]`;
const DEV = { asha: 'phone-asha-0001', bala: 'phone-bala-0001' };
const over = () => pushed.filter((m) => m.data?.type === 'call_over');
const rings = () => pushed.filter((m) => m.data?.type === 'call');
const until = async (fn) => { for (let i = 0; i < 80 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 25)); };
const quiet = () => new Promise((r) => setTimeout(r, 150));

let n = 0;
async function person(name) {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({
    name, email, role: 'staff', staff: { team: 'sales', isHead: false, active: true },
    phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4),
  });
  const res = await request(app).post(`${B}/auth/login`).set(APP).send({ email, password: PW });
  const jwt = res.body.accessToken;
  const h = { ...APP, Authorization: `Bearer ${jwt}` };
  return {
    user, id: String(user._id), jwt,
    post: (u, body = {}) => request(app).post(`${B}${u}`).set(h).send(body),
    put: (u, body = {}) => request(app).put(`${B}${u}`).set(h).send(body),
  };
}
const withKey = (path, key) => {
  const r = request(app).post(`${B}${path}`);
  return (key ? r.set('Authorization', `Bearer ${key}`) : r).send({});
};

/** Asha rings Bala, who has a new phone and an old one. */
async function ring() {
  const asha = await person('Asha');
  const bala = await person('Bala');
  await asha.put('/chat/push-token', { token: token('asha'), platform: 'android', callRing: true });
  await bala.put('/chat/push-token', { token: token('new'), platform: 'android', callRing: true });
  await bala.put('/chat/push-token', { token: token('old'), platform: 'android' });
  const channel = (await asha.post('/chat/dm', { userId: bala.id })).body.channel.id;
  const res = await asha.post(`/chat/channels/${channel}/calls`, { media: 'audio', deviceId: DEV.asha });
  expect(res.status).toBe(200);
  await until(() => rings().length === 2);
  return { asha, bala, channel, id: res.body.call.id, key: rings()[0].data.ringKey };
}

beforeAll(async () => { await dbHandler.connect(); await ChatCall.init(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});
afterEach(async () => { await dbHandler.clearDatabase(); pushed.length = 0; });

describe('which phones draw their own call', () => {
  test('callRing is remembered for Android only, and off when the app does not say', async () => {
    const asha = await person('Asha');
    await asha.put('/chat/push-token', { token: token('a'), platform: 'android', callRing: true });
    await asha.put('/chat/push-token', { token: token('b'), platform: 'android' });
    await asha.put('/chat/push-token', { token: token('c'), platform: 'ios', callRing: true });
    await asha.put('/chat/push-token', { token: token('d'), platform: 'android', callRing: 'yes' });
    const rows = Object.fromEntries((await ChatPushDevice.find().lean()).map((d) => [d.token, d.callRing]));
    expect(rows).toEqual({ [token('a')]: true, [token('b')]: false, [token('c')]: false, [token('d')]: false });
  });
});

describe('"the ring is over" push', () => {
  const only = (id) => {
    expect(over()).toHaveLength(1);
    const [m] = over();
    expect(m).toMatchObject({ to: token('new'), data: { type: 'call_over', callId: id }, sound: null });
    expect(m).not.toHaveProperty('title');
    expect(m).not.toHaveProperty('body');
  };

  test('caller gives up', async () => {
    const { asha, id } = await ring();
    await asha.post(`/chat/calls/${id}/hangup`);
    await until(() => over().length);
    await quiet();
    only(id);
  });

  test('nobody answers', async () => {
    const { id } = await ring();
    await ChatCall.updateOne({ _id: id }, { $set: { ringUntil: new Date(Date.now() - 1000) } });
    await sweepCalls();
    await until(() => over().length);
    await quiet();
    only(id);
  });

  test('answered on another device — and not sent again when the call is hung up', async () => {
    const { asha, bala, id } = await ring();
    expect((await bala.post(`/chat/calls/${id}/answer`, { deviceId: DEV.bala })).status).toBe(200);
    await until(() => over().length);
    await asha.post(`/chat/calls/${id}/hangup`);
    await quiet();
    only(id);
  });
});

describe('the ring key', () => {
  test('state says ringing with the time left, then not once it is over', async () => {
    const { asha, id, key } = await ring();
    const live = await withKey(`/chat/calls/${id}/ring/state`, key);
    expect(live.status).toBe(200);
    expect(live.body.ringing).toBe(true);
    expect(live.body.ringMs).toBeGreaterThan(0);
    expect(live.body.ringMs).toBeLessThanOrEqual(30_000);
    expect(live.headers['cache-control']).toContain('no-store');
    await asha.post(`/chat/calls/${id}/hangup`);
    expect((await withKey(`/chat/calls/${id}/ring/state`, key)).body).toMatchObject({ ringing: false, ringMs: 0 });
  });

  test('decline ends the ring once, tells the phones, and a second press changes nothing', async () => {
    const { id, key } = await ring();
    expect((await withKey(`/chat/calls/${id}/ring/decline`, key)).body).toMatchObject({ success: true, ended: true });
    expect((await withKey(`/chat/calls/${id}/ring/decline`, key)).body).toMatchObject({ success: true, ended: false });
    await until(() => over().length);
    await quiet();
    expect(over()).toHaveLength(1);
    expect(await ChatCall.findById(id).lean()).toMatchObject({ live: false, endReason: 'declined' });
  });

  test('cannot end a call that was answered', async () => {
    const { bala, id, key } = await ring();
    await bala.post(`/chat/calls/${id}/answer`, { deviceId: DEV.bala });
    expect((await withKey(`/chat/calls/${id}/ring/decline`, key)).body.ended).toBe(false);
    expect((await withKey(`/chat/calls/${id}/ring/state`, key)).body.ringing).toBe(false);
    expect((await ChatCall.findById(id).lean()).status).toBe('active');
  });

  test('wrong key, another call\'s key, a login token, no key, unknown call: 404 and nothing changes', async () => {
    const { bala, id, key } = await ring();
    const other = 'a'.repeat(24);
    for (const [callId, k] of [
      [id, 'x'.repeat(43)], [id, ringKeyFor(other)], [id, bala.jwt], [id, null], [other, key], [other, ringKeyFor(other)],
    ]) {
      expect(k ? [404] : [403, 404]).toContain((await withKey(`/chat/calls/${callId}/ring/state`, k)).status);
    }
    // A write with no Authorization at all is stopped earlier, by the CSRF check.
    expect([403, 404]).toContain((await withKey(`/chat/calls/${id}/ring/decline`, null)).status);
    expect((await withKey(`/chat/calls/${id}/ring/decline`, 'x'.repeat(43))).status).toBe(404);
    expect((await withKey('/chat/calls/not-an-id/ring/state', key)).status).toBe(400);
    expect((await ChatCall.findById(id).lean()).status).toBe('ringing');
  });

  test('the key is not a login', async () => {
    const { key } = await ring();
    const res = await request(app).get(`${B}/chat/calls/live`).set({ ...APP, Authorization: `Bearer ${key}` });
    expect(res.status).toBe(401);
  });
});
