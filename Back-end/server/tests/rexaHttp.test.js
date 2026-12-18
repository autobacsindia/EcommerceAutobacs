/**
 * Rexa over HTTP, through the REAL app:
 *   - POST /api/v1/webhooks/waplify — a customer message is stored once however many
 *     times Waplify delivers it; a bad signature stores nothing; STOP stays an opt-out
 *     and never reaches the assistant; with AI_REPLY_MODE off it is still stored (the sales panel reads it) but never answered.
 *   - /api/v1/staff/whatsapp-chats — closed to the public, to customers and to staff
 *     outside the GTM team; cursor-paginated; Pause / Resume.
 * No Claude call and no WhatsApp send happens here (no queue in tests → no job runs).
 */
import crypto from 'crypto';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: WhatsAppOptOut } = await import('../models/WhatsAppOptOut.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');

jest.setTimeout(120000);

const HOOK = '/api/v1/webhooks/waplify';
const CHATS = '/api/v1/staff/whatsapp-chats';
const SECRET = 'test-waplify-secret';
const PASSWORD = 'SecurePass123!';
const RAVI = '+919876543210';
const ENV = { ...process.env };

const sign = (raw, secret = SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
const hook = (raw, signature = sign(raw)) => request(app).post(HOOK)
  .set('Content-Type', 'application/json').set('X-Webhook-Signature', signature).send(raw);
const received = (content, { id = 'wamid.A', phone = '919876543210', type = 'text' } = {}) => JSON.stringify({
  event: 'message.received',
  timestamp: '2026-12-07T06:00:00Z',
  message: { message_id: id, contact_phone: phone, contact_name: 'Ravi', content, message_type: type },
});

let n = 0;
async function tokenFor(role, staff) {
  n += 1;
  const email = `rexa${n}@autobacs.test`;
  await User.create({
    name: `${role} ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(PASSWORD, 4), role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return cookie ? cookie.split(';')[0].slice('accessToken='.length) : res.body.accessToken;
}
const as = (token) => ({
  get: (path = '') => request(app).get(`${CHATS}${path}`).set('Authorization', `Bearer ${token}`),
  post: (path) => request(app).post(`${CHATS}${path}`).set('Authorization', `Bearer ${token}`),
});

beforeEach(() => {
  process.env.WAPLIFY_WEBHOOK_SECRET = SECRET;
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  process.env.AI_REPLY_MODE = 'shadow';
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => { process.env = ENV; });

describe('Waplify webhook → the assistant', () => {
  it('stores a customer message once, however many times Waplify delivers it', async () => {
    const raw = received('Do you have Thar mats?');
    for (let i = 0; i < 3; i += 1) expect((await hook(raw)).status).toBe(200);
    const c = await WhatsAppConversation.findById(RAVI).lean();
    expect(c.messages).toHaveLength(1);
    expect(c.messages[0]).toMatchObject({ dir: 'in', by: 'customer', text: 'Do you have Thar mats?', waId: 'wamid.A', state: 'pending' });
    expect(c.contactName).toBe('Ravi');
  });

  it('a bad or missing signature stores nothing and is never a 200', async () => {
    const raw = received('hi');
    expect((await hook(raw, sign(raw, 'wrong-secret'))).status).toBe(401);
    expect((await request(app).post(HOOK).set('Content-Type', 'application/json').send(raw)).status).toBe(401);
    expect(await WhatsAppConversation.countDocuments()).toBe(0);
  });

  it('AI_REPLY_MODE off (the default): the message is still stored for the sales panel, just not answered', async () => {
    delete process.env.AI_REPLY_MODE;
    expect((await hook(received('hi'))).status).toBe(200);
    const c = await WhatsAppConversation.findById(RAVI).lean();
    expect(c.messages).toHaveLength(1);
    expect(c.messages[0]).toMatchObject({ dir: 'in', text: 'hi', state: 'pending' });
  });

  it('STOP is the opt-out; shown on the chat (owner 2026-12-17), never answered or "waiting"', async () => {
    expect((await hook(received('STOP'))).status).toBe(200);
    expect(await WhatsAppOptOut.countDocuments()).toBe(1);
    const c = await WhatsAppConversation.findById(RAVI).lean();
    expect(c.messages).toEqual([expect.objectContaining({ type: 'opt_out', state: 'skipped' })]);
    expect(c.needsHuman).not.toBe(true);
  });

  it('a photo with no text is stored as a non-text message', async () => {
    expect((await hook(received(null, { id: 'wamid.IMG', type: 'image' }))).status).toBe(200);
    const c = await WhatsAppConversation.findById(RAVI).lean();
    expect(c.messages[0]).toMatchObject({ type: 'image', text: '', waId: 'wamid.IMG' });
  });

  it('a message with no usable phone number or id is ignored, still 200', async () => {
    expect((await hook(received('hi', { phone: '12' }))).status).toBe(200);
    expect((await hook(received('hi', { id: '' }))).status).toBe(200);
    expect(await WhatsAppConversation.countDocuments()).toBe(0);
  });
});

describe('staff panel: WhatsApp chats', () => {
  const seed = async (count) => {
    for (let i = 0; i < count; i += 1) {
      const phone = `+9198765432${String(i).padStart(2, '0')}`;
      await conversations.recordInbound(phone, {
        waId: `wamid.s${i}`, text: `question ${i}`, type: 'text', name: `C${i}`, at: new Date(Date.UTC(2026, 11, 7, 6, i)),
      });
    }
  };

  it('is closed to the public, customers, and staff outside the GTM team', async () => {
    await seed(1);
    expect((await request(app).get(CHATS)).status).toBe(401);
    expect((await as(await tokenFor('customer')).get()).status).toBe(403);
    const accounts = as(await tokenFor('staff', { team: 'accounts' }));
    expect((await accounts.get()).status).toBe(403);
    expect((await accounts.get('/+919876543200')).status).toBe(403);
    expect((await accounts.post('/+919876543200/pause')).status).toBe(403);
    expect((await accounts.get('/summary')).status).toBe(403);
  });

  it('Hide chat: off every list until the customer writes again; admin and GTM head only', async () => {
    await seed(2);
    const head = as(await tokenFor('staff', { team: 'sales', isHead: true }));
    const member = as(await tokenFor('staff', { team: 'sales' }));
    const admin = as(await tokenFor('admin'));
    const hidden = '+919876543201';

    // A member may neither hide nor see the hidden list.
    expect((await member.post(`/${hidden}/hide`)).status).toBe(403);
    expect((await member.get('?filter=hidden')).status).toBe(403);
    expect((await head.post('/+919811111111/hide')).status).toBe(404);

    const res = await head.post(`/${hidden}/hide`);
    expect(res.status).toBe(200);
    expect(res.body.chat.hidden).toMatchObject({ byName: expect.stringMatching(/staff/) });
    await WhatsAppConversation.updateOne({ _id: hidden }, { $set: { needsHuman: true } });
    for (const who of [member, head, admin]) {
      expect((await who.get()).body.chats.map((c) => c.phone)).toEqual(['+919876543200']);
      expect((await who.get('?filter=needs_human')).body.chats).toEqual([]);
    }
    expect((await admin.get('/summary')).body.needsHuman).toBe(0);
    // Nothing is deleted: the chat still opens, and the hidden list has it.
    expect((await member.get(`/${hidden}`)).body.chat.messages).toHaveLength(1);
    expect((await admin.get('?filter=hidden')).body.chats.map((c) => c.phone)).toEqual([hidden]);

    // The customer writes again: it is back, at the top.
    await conversations.recordInbound(hidden, { waId: 'wamid.back', text: 'hello again', type: 'text', at: new Date(Date.UTC(2026, 11, 8, 6)) });
    expect((await member.get()).body.chats.map((c) => c.phone)).toEqual([hidden, '+919876543200']);
    expect((await admin.get('?filter=hidden')).body.chats).toEqual([]);

    // Unhide by hand too.
    await admin.post('/+919876543200/hide');
    expect((await admin.post('/+919876543200/unhide')).body.chat.hidden).toBeNull();
    expect((await member.get()).body.chats).toHaveLength(2);
  });

  it('the GTM team and the admin see the chats, never cached', async () => {
    await seed(2);
    for (const token of [await tokenFor('staff', { team: 'sales' }), await tokenFor('admin')]) {
      const res = await as(token).get();
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toMatch(/no-store/);
      expect(res.body.chats.map((c) => c.phone)).toEqual(['+919876543201', '+919876543200']);
    }
  });

  it('lists newest first with a cursor: no chat twice, none skipped', async () => {
    await seed(7);
    const sales = as(await tokenFor('staff', { team: 'sales' }));
    const seen = [];
    let cursor = '';
    for (let page = 0; page < 5; page += 1) {
      const res = await sales.get(`?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(res.status).toBe(200);
      expect(res.body.chats.length).toBeLessThanOrEqual(3);
      seen.push(...res.body.chats.map((c) => c.phone));
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    expect(seen[0]).toBe('+919876543206');
    // an absurd limit is bounded, a broken cursor is not a 500
    expect((await sales.get('?limit=100000')).body.chats.length).toBeLessThanOrEqual(50);
    expect((await sales.get('?cursor=%%%')).status).toBeLessThan(500);
  });

  it('Pause stops the assistant on that chat; Resume gives it back; "needs a person" filters', async () => {
    await seed(2);
    const sales = as(await tokenFor('staff', { team: 'sales' }));
    const phone = encodeURIComponent('+919876543200');

    const paused = await sales.post(`/${phone}/pause`);
    expect(paused.status).toBe(200);
    // "I'll handle this": a person has it, so it is NOT waiting for one.
    expect(paused.body.chat).toMatchObject({ paused: true, needsHuman: false, handoff: { reason: 'staff' } });
    expect((await sales.get('?filter=needs_human')).body.chats).toEqual([]);

    // An AI hand-over (the customer asked for a person) does land in "Needs a person".
    await conversations.pause('+919876543201', { reason: 'asked_for_human', summary: 'wants a person' });
    const needs = await sales.get('?filter=needs_human');
    expect(needs.body.chats.map((c) => c.phone)).toEqual(['+919876543201']);
    expect((await sales.get('/summary')).body).toMatchObject({ mode: 'shadow', needsHuman: 1 });

    const one = await sales.get(`/${phone}`);
    expect(one.body.chat.messages[0]).toMatchObject({ dir: 'in', text: 'question 0' });

    const resumed = await sales.post(`/${encodeURIComponent('+919876543201')}/resume`);
    expect(resumed.body.chat).toMatchObject({ paused: false, needsHuman: false });
    expect((await sales.get('?filter=needs_human')).body.chats).toEqual([]);
  });

  it("only the chat's owner, the GTM head or the admin can pause or resume an owned chat", async () => {
    await seed(1);
    const phone = encodeURIComponent('+919876543200');
    const ownerToken = await tokenFor('staff', { team: 'sales' });
    const owner = await User.findOne({ email: `rexa${n}@autobacs.test` }).lean();
    const colleague = as(await tokenFor('staff', { team: 'sales' }));
    await WhatsAppConversation.updateOne({ _id: '+919876543200' }, { $set: { owner: owner._id, ownerName: owner.name } });

    const blocked = await colleague.post(`/${phone}/pause`);
    expect(blocked.status).toBe(403);
    expect((await WhatsAppConversation.findById('+919876543200').lean()).paused).toBeFalsy();

    expect((await as(ownerToken).post(`/${phone}/pause`)).status).toBe(200);
    expect((await colleague.post(`/${phone}/resume`)).status).toBe(403);
    expect((await WhatsAppConversation.findById('+919876543200').lean()).paused).toBe(true);

    const admin = as(await tokenFor('admin'));
    expect((await admin.post(`/${phone}/resume`)).status).toBe(200);
    expect((await WhatsAppConversation.findById('+919876543200').lean()).paused).toBe(false);
  });

  it('a reaction is shown but never waits for a reply', async () => {
    const at = new Date(Date.UTC(2026, 11, 7, 6, 0));
    await conversations.recordInbound(RAVI, { waId: 'wamid.r1', text: '👍', type: 'reaction', at });
    const c = await WhatsAppConversation.findById(RAVI).lean();
    expect(c.messages[0]).toMatchObject({ type: 'reaction', text: '👍', state: 'skipped' });
  });

  it('an unknown chat is a 404', async () => {
    const sales = as(await tokenFor('staff', { team: 'sales' }));
    expect((await sales.get(`/${encodeURIComponent('+919000000000')}`)).status).toBe(404);
    expect((await sales.post(`/${encodeURIComponent('+919000000000')}/pause`)).status).toBe(404);
    expect((await sales.get('/not-a-phone')).status).toBe(404);
  });
});
