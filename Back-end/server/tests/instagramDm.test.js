/**
 * Instagram direct messages: receive and store (services/instagram/dmService.js).
 * Real app, real in-memory Mongo; Instagram's API is a double. Nothing is sent.
 */
import crypto from 'crypto';
import request from 'supertest';
import { jest } from '@jest/globals';
import * as dbHandler from './db-handler.js';

jest.setTimeout(60000);

const { app } = await import('../app.js');
const { default: InstagramConversation } = await import('../models/InstagramConversation.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: InstagramAutoDmRule } = await import('../models/InstagramAutoDmRule.js');
const { default: Lead } = await import('../models/Lead.js');
const { extractDms, messageKey, STORY_REPLY_MARK, SHARED_MARK } = await import('../services/instagram/dmEvents.js');
const { processNewDm } = await import('../services/instagram/dmFollowUp.js');
const { getInstagramAiMode, instagramAssistantConfig } = await import('../config/instagramAssistant.js');
const { getAiReplyMode } = await import('../config/whatsappAssistant.js');
const { NOT_AUTO_ASSIGNED_SOURCES } = await import('../config/leadConstants.js');

const URL = '/api/v1/webhooks/instagram';
const SECRET = 'ig-test-secret';
const OURS = '17840000000000001';
const FAN = '9000001';
const CHAT = `ig:${FAN}`;
const T0 = Date.parse('2026-12-07T06:00:00Z'); // Monday 11:30 IST
const KEYS = ['INSTAGRAM_AI_MODE', 'INSTAGRAM_AUTODM_ENABLED', 'INSTAGRAM_APP_SECRET', 'INSTAGRAM_ACCESS_TOKEN', 'INSTAGRAM_USER_ID', 'INSTAGRAM_GREETING_TEXT', 'INSTAGRAM_AI_MONTHLY_BUDGET_USD', 'AI_REPLY_MODE', 'ANTHROPIC_API_KEY', 'REDIS_URL', 'QUEUE_REDIS_URL'];
const saved = {};

const sign = (raw, secret = SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
const event = (...messaging) => JSON.stringify({ object: 'instagram', entry: [{ id: OURS, time: T0, messaging }] });
const from = (mid, text, extra = {}, at = T0) => ({
  sender: { id: FAN }, recipient: { id: OURS }, timestamp: at, message: { mid, ...(text ? { text } : {}), ...extra },
});
const echo = (mid, text, at = T0, extra = {}) => ({
  sender: { id: OURS }, recipient: { id: FAN }, timestamp: at, message: { mid, ...(text ? { text } : {}), is_echo: true, ...extra },
});
const post = (raw, signature = sign(raw)) => {
  const req = request(app).post(URL).set('Content-Type', 'application/json');
  if (signature) req.set('X-Hub-Signature-256', signature);
  return req.send(raw);
};
const send = (...items) => post(event(...items));
const chat = () => InstagramConversation.findById(CHAT).lean();
const profile = (body) => jest.fn(async () => ({ ok: true, status: 200, json: async () => body }));
const cfg = { accessToken: 'tok', igUserId: OURS, graphHost: 'graph.facebook.com', graphVersion: 'v27.0' };
/** The follow-up runs in the background without Redis; let it finish before the next test. */
const drain = () => new Promise((r) => { setTimeout(r, 60); });

beforeAll(async () => {
  for (const k of KEYS) saved[k] = process.env[k];
  await dbHandler.connect();
});
beforeEach(() => {
  for (const k of KEYS) delete process.env[k];
  process.env.INSTAGRAM_APP_SECRET = SECRET;
  process.env.INSTAGRAM_AI_MODE = 'shadow';
});
afterEach(async () => { await drain(); await dbHandler.clearDatabase(); });
afterAll(async () => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  await dbHandler.closeDatabase();
});

describe('the switch', () => {
  it('is off by default, off for a typo, and separate from WhatsApp', () => {
    delete process.env.INSTAGRAM_AI_MODE;
    expect(getInstagramAiMode()).toBe('off');
    process.env.INSTAGRAM_AI_MODE = 'lve';
    expect(getInstagramAiMode()).toBe('off');
    process.env.INSTAGRAM_AI_MODE = 'live';
    expect(getInstagramAiMode()).toBe('live');
    expect(getAiReplyMode()).toBe('off'); // WhatsApp did not move
    process.env.INSTAGRAM_AI_MODE = 'off';
    process.env.AI_REPLY_MODE = 'live';
    process.env.ANTHROPIC_API_KEY = 'test-key';
    expect(instagramAssistantConfig()).toMatchObject({ mode: 'off', style: 'salesman', budgetScope: 'rexa-instagram', monthlyBudgetUsd: 15 });
  });

  it('off: a signed message is answered 200 and nothing is stored', async () => {
    process.env.INSTAGRAM_AI_MODE = 'off';
    expect((await send(from('m1', 'Hi'))).status).toBe(200);
    process.env.INSTAGRAM_AUTODM_ENABLED = 'on'; // the comment feature alone does not read DMs
    expect((await send(from('m1', 'Hi'))).status).toBe(200);
    expect(await InstagramConversation.countDocuments()).toBe(0);
  });
});

describe('receiving a message', () => {
  it('refuses a missing or wrong signature and stores nothing', async () => {
    const raw = event(from('m1', 'Hi'));
    expect((await post(raw, null)).status).toBe(401);
    expect((await post(raw, sign(raw, 'other'))).status).toBe(401);
    delete process.env.INSTAGRAM_APP_SECRET;
    expect((await post(raw)).status).toBe(503);
    expect(await InstagramConversation.countDocuments()).toBe(0);
  });

  it('stores it once however often Meta delivers it, apart from WhatsApp', async () => {
    const raw = event(from('m1', 'Do you have a bodykit for BMW F10?'));
    const all = await Promise.all([post(raw), post(raw), post(raw)]);
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    await post(raw);
    const c = await chat();
    expect(c.messages).toHaveLength(1);
    expect(c.messages[0]).toMatchObject({ dir: 'in', by: 'customer', state: 'pending', waId: 'm1' });
    expect(c.needsHuman).toBe(true);
    expect(c.lastInboundAt.getTime()).toBe(T0); // Instagram's time, not ours: the 24-hour clock
    expect(await WhatsAppConversation.countDocuments()).toBe(0);
  });

  it('keeps two different messages whose long ids start the same', async () => {
    const long = 'a'.repeat(230);
    await send(from(`${long}1`, 'one'), from(`${long}2`, 'two'));
    expect((await chat()).messages.map((m) => m.text)).toEqual(['one', 'two']);
    expect(messageKey(`${long}1`).length).toBeLessThan(200);
  });

  it('removes the text when the customer unsends a message, and leaves nothing to answer', async () => {
    await send(from('m1', 'my number is private'), from('m2', 'price?'));
    await send(from('m1', '', { is_deleted: true }));
    const [a, b] = (await chat()).messages;
    expect(a).toMatchObject({ text: '', type: 'deleted', state: 'skipped' });
    expect(b).toMatchObject({ text: 'price?', state: 'pending' });
  });

  it('asks Meta to send it again when the database fails', async () => {
    const spy = jest.spyOn(InstagramConversation, 'updateOne').mockRejectedValue(new Error('db down'));
    expect((await send(from('m1', 'Hi'))).status).toBe(500);
    spy.mockRestore();
    expect((await send(from('m1', 'Hi'))).status).toBe(200);
    expect((await chat()).messages).toHaveLength(1);
  });
});

describe('what counts as a message', () => {
  const read = (...items) => extractDms(JSON.parse(event(...items)), new Date(T0 + 1000));

  it('ignores read receipts, tests to ourselves, other objects and broken items', () => {
    expect(read({ sender: { id: FAN }, recipient: { id: OURS }, read: { mid: 'x' } }, null, {}, from('', 'no id'))).toEqual([]);
    expect(read(from('m', 'x', { is_self: true }))).toEqual([]);
    expect(read({ sender: { id: { $gt: '' } }, recipient: { id: OURS }, message: { mid: 'm', text: 'x' } })).toEqual([]);
    expect(extractDms({ object: 'page', entry: [{ messaging: [from('m', 'x')] }] })).toEqual([]);
    expect(extractDms(null)).toEqual([]);
  });

  it('reads photos, shared reels, story replies and story mentions', () => {
    const [photo, both, story, fire, mention, unknown] = read(
      from('1', '', { attachments: [{ type: 'image', payload: { url: 'https://x' } }] }),
      from('2', 'price?', { attachments: [{ type: 'ig_reel' }] }),
      from('3', 'price?', { reply_to: { story: { id: 's' } } }),
      from('4', '🔥🔥', { reply_to: { story: { id: 's' } } }),
      from('5', '', { attachments: [{ type: 'story_mention' }] }),
      from('6', '', { is_unsupported: true }),
    );
    expect(photo).toMatchObject({ type: 'image', text: '' });
    expect(JSON.stringify(photo)).not.toContain('https://x'); // the customer's photo is not kept
    expect(both.text).toBe(`price?\n${SHARED_MARK}`);
    expect(story).toMatchObject({ type: 'text', text: `${STORY_REPLY_MARK}\nprice?` });
    expect(fire.type).toBe('reaction');
    expect(mention.type).toBe('story_mention');
    expect(unknown.type).toBe('unsupported');
  });
});

describe('messages our own account sent', () => {
  it('a reply typed in the Instagram app is a person on the chat, once', async () => {
    await send(from('m1', 'price of the grill?'));
    await send(echo('e1', 'Which car do you have?', T0 + 60_000));
    await send(echo('e1', 'Which car do you have?', T0 + 60_000));
    const c = await chat();
    expect(c.messages).toHaveLength(2);
    expect(c.messages[1]).toMatchObject({ dir: 'out', by: 'staff', state: 'sent', note: 'Sent from the Instagram app' });
    expect(c.needsHuman).toBe(false);
  });

  it("Instagram's own greeting is not a person, even when it arrives first or late", async () => {
    await send(echo('g1', 'Thanks for contacting Autobacs! We will reply soon.', T0 + 90_000));
    await send(from('m1', 'price of the grill?'));
    const c = await chat();
    expect(c.messages.map((m) => m.by)).toEqual(['system', 'customer']);
    expect(c.messages[0].note).toBe('Instagram automatic greeting');
    expect(c.needsHuman).toBe(true); // still waiting for the team
  });

  it('a reworded greeting is recognised by its speed, or by the setting', async () => {
    await send(from('m1', 'Hello'), echo('g1', 'Welcome! Our team will be with you.', T0 + 2000));
    expect((await chat()).messages[1]).toMatchObject({ by: 'system', note: 'Instagram automatic reply' });
    process.env.INSTAGRAM_GREETING_TEXT = 'Season greetings|Namaste from Autobacs';
    await send(echo('g2', 'Namaste from Autobacs, how can we help?', T0 + 500_000));
    expect((await chat()).messages[2].by).toBe('system');
  });

  it('a quick answer in the middle of a chat is still a person', async () => {
    await send(from('m1', 'Hello'), from('m2', 'price?', {}, T0 + 60_000), echo('e1', 'Rs 5000', T0 + 65_000));
    expect((await chat()).messages[2].by).toBe('staff');
  });

  it('the automatic reply to a comment is not a person and opens no chat', async () => {
    await InstagramAutoDmRule.create({ name: 'Price', keywords: ['price'], normalizedKeywords: ['price'], matchMode: 'contains', mediaIds: [], message: 'Here is the list', link: 'https://autobacsindia.com/offers', active: true });
    const text = 'Here is the list\n\nhttps://autobacsindia.com/offers';
    await send(echo('a1', text));
    expect(await chat()).toBeNull();
    await send(from('m1', 'thanks', {}, T0 + 60_000), echo('a2', text, T0 + 120_000));
    expect((await chat()).messages[1].by).toBe('system');
  });
});

describe('the sales lead', () => {
  const seed = async () => { await send(from('m1', 'price?')); await drain(); await InstagramConversation.updateOne({ _id: CHAT }, { $set: { leadSyncedAt: null, profileCheckedAt: null } }); await Lead.deleteMany({}); };

  it('is made with the username and source Instagram, for nobody in particular', async () => {
    await seed();
    const fetchImpl = profile({ name: 'Car Fan', username: 'car_fan' });
    expect(await processNewDm({ chatId: CHAT }, { fetchImpl, config: cfg })).toEqual({ status: 'created' });
    expect(fetchImpl.mock.calls[0][0]).not.toContain('tok'); // never the token in a web address
    const lead = await Lead.findOne().lean();
    expect(lead).toMatchObject({ identityKey: CHAT, name: '@car_fan', primarySource: 'instagram_dm', status: 'new', assignedRep: null });
    expect(await chat()).toMatchObject({ username: 'car_fan', contactName: 'Car Fan' });
    expect(NOT_AUTO_ASSIGNED_SOURCES).toContain('instagram_dm');
    // The same person again inside six hours: no second write.
    expect(await processNewDm({ chatId: CHAT }, { fetchImpl, config: cfg })).toEqual({ status: 'fresh' });
    expect(await Lead.countDocuments()).toBe(1);
  });

  it('is still made when Instagram will not give the name', async () => {
    await seed();
    const fetchImpl = jest.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 10, message: 'no' } }) }));
    expect(await processNewDm({ chatId: CHAT }, { fetchImpl, config: cfg })).toEqual({ status: 'created' });
  });

  it('gives the turn back when the lead cannot be saved, so the job can repeat', async () => {
    await seed();
    const spy = jest.spyOn(Lead, 'findOne').mockImplementation(() => { throw new Error('db down'); });
    await expect(processNewDm({ chatId: CHAT }, { fetchImpl: profile({}), config: cfg })).rejects.toThrow();
    spy.mockRestore();
    expect(await processNewDm({ chatId: CHAT }, { fetchImpl: profile({}), config: cfg })).toEqual({ status: 'created' });
  });
});

describe('sending a direct message', () => {
  it('without our account id nothing is sent (Meta\'s "me" is not our Instagram account)', async () => {
    const { sendDirectMessage } = await import('../services/instagram/instagramGraphClient.js');
    const fetchImpl = jest.fn();
    await expect(sendDirectMessage({ igUserId: '9000001', text: 'Hi' }, { fetchImpl, config: { ...cfg, igUserId: '' } }))
      .rejects.toMatchObject({ kind: 'config', reason: expect.stringContaining('INSTAGRAM_USER_ID') });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
