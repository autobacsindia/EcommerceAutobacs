/**
 * WhatsApp chats update live in the panel (services/rexa/liveChats.js).
 *
 *   - A stored customer message pings the open panel streams of people who may
 *     see WhatsApp chats (GTM, admin) — not other staff.
 *   - Several writes to one chat in a burst send ONE event.
 *   - A webhook retry (duplicate message) sends nothing.
 *   - The event carries only the phone number.
 */
import http from 'http';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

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
const { default: conversations, VISIBLE_WRITES } = await import('../repositories/whatsappConversationRepository.js');
const live = await import('../services/rexa/liveChats.js');
const { onChatEvent } = await import('../services/chatEvents.js');

const PW = 'SecurePass123!';
const B = '/api/v1';
const PHONE = '919800000001';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = () => wait(live.DEBOUNCE_MS + 150);

let n = 0;
async function person(name, { role = 'staff', team = 'sales' } = {}) {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  await User.create({
    name, email, role, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4),
    ...(role === 'staff' ? { staff: { team, isHead: false, active: true } } : {}),
  });
  const res = await request(server).post(`${B}/auth/login`).set({ 'X-Client': 'rv-workspace' }).send({ email, password: PW });
  expect(res.status).toBe(200);
  return { auth: `Bearer ${res.body.accessToken}` };
}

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

function collect() {
  const got = [];
  const off = onChatEvent((e) => { if (e?.type === live.WHATSAPP_EVENT) got.push(e); });
  return { got, off };
}

beforeAll(async () => { await dbHandler.connect(); });
afterAll(async () => {
  await new Promise((resolve) => { server.close(resolve); });
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});
afterEach(async () => { live._resetLiveChats(); await dbHandler.clearDatabase(); });

describe('whatsappEventFor', () => {
  test('only people who may see chats get it, and only the phone', () => {
    const ev = { type: 'whatsapp', phone: PHONE, extra: 'secret' };
    expect(live.whatsappEventFor(ev, true)).toEqual({ type: 'whatsapp', phone: PHONE });
    expect(live.whatsappEventFor(ev, false)).toBeNull();
    expect(live.whatsappEventFor({ type: 'work', phone: PHONE }, true)).toBeNull();
    expect(live.whatsappEventFor({ type: 'whatsapp' }, true)).toBeNull();
    expect(live.whatsappEventFor(null, true)).toBeNull();
  });
});

describe('chatChanged', () => {
  test('a burst on one chat sends one event; two chats send two', async () => {
    const { got, off } = collect();
    try {
      live.chatChanged(PHONE); live.chatChanged(PHONE); live.chatChanged(PHONE);
      live.chatChanged('919800000002');
      await settle();
      expect(got.map((e) => e.phone).sort()).toEqual([PHONE, '919800000002']);
    } finally { off(); }
  });

  test('bad input is ignored and never throws', async () => {
    const { got, off } = collect();
    try {
      expect(() => { live.chatChanged(undefined); live.chatChanged(''); live.chatChanged({}); }).not.toThrow();
      await settle();
      expect(got).toHaveLength(0);
    } finally { off(); }
  });
});

describe('repository writes', () => {
  test('every visible write exists and is wrapped', () => {
    for (const name of VISIBLE_WRITES) expect(conversations[name].name).toBe('notifyingWrite');
    expect(conversations.acquireLease.name).not.toBe('notifyingWrite');
  });

  test('a new customer message pings once; a webhook retry does not', async () => {
    const { got, off } = collect();
    try {
      const msg = { waId: 'wamid.1', text: 'Do you have seat covers?' };
      expect(await conversations.recordInbound(PHONE, msg)).toBe('new');
      await conversations.markInbound(PHONE, ['wamid.1'], 'answered');
      await settle();
      expect(got).toEqual([{ type: 'whatsapp', phone: PHONE }]);

      expect(await conversations.recordInbound(PHONE, msg)).toBe('duplicate');
      await settle();
      expect(got).toHaveLength(1);
    } finally { off(); }
  });

  test('internal bookkeeping (the reply lease) stays quiet', async () => {
    await conversations.recordInbound(PHONE, { waId: 'wamid.2', text: 'hi' });
    await settle();
    const { got, off } = collect();
    try {
      await conversations.acquireLease(PHONE);
      await conversations.releaseLease(PHONE);
      await settle();
      expect(got).toHaveLength(0);
    } finally { off(); }
  });
});

describe('panel stream', () => {
  test('GTM and admin get the change; other staff do not', async () => {
    const [gtm, admin, ops] = await Promise.all([
      person('Gtm'), person('Boss', { role: 'admin' }), person('Ops', { team: 'operations' }),
    ]);
    const streams = { gtm: openStream(gtm), admin: openStream(admin), ops: openStream(ops) };
    try {
      await Promise.all(Object.values(streams).map((s) => s.ready));
      await conversations.recordInbound(PHONE, { waId: 'wamid.3', text: 'Price of the dashcam?' });
      const has = (s) => s.events.some((e) => e.type === 'whatsapp');
      for (let i = 0; i < 60 && !(has(streams.gtm) && has(streams.admin)); i += 1) await wait(25);
      await wait(100);

      const gtmEvents = streams.gtm.events.filter((e) => e.type === 'whatsapp');
      expect(gtmEvents).toHaveLength(1);
      expect(Object.keys(gtmEvents[0]).sort()).toEqual(['phone', 'timestamp', 'type']);
      expect(gtmEvents[0].phone).toBe(PHONE);
      expect(has(streams.admin)).toBe(true);
      expect(has(streams.ops)).toBe(false);
    } finally {
      Object.values(streams).forEach((s) => s.close());
    }
  });
});
