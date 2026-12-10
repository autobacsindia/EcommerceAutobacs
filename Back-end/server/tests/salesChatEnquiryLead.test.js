/**
 * A customer's WhatsApp message becomes a sales lead, through the REAL webhook:
 *   - unknown number → one new lead, however often Waplify retries the message
 *   - a number already on a lead (even one keyed by e-mail) → that lead, no duplicate
 *   - a burst of messages → one lead write; a won lead is not reopened by a bare message
 *   - a lead failure never fails the webhook, and the next message tries again
 */
import crypto from 'crypto';
import request from 'supertest';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: leadSyncService } = await import('../services/leadSyncService.js');
const { syncEnquiryLead, LEAD_SYNC_EVERY_MS } = await import('../services/rexa/enquiryLeadService.js');

jest.setTimeout(120000);

const HOOK = '/api/v1/webhooks/waplify';
const SECRET = 'test-waplify-secret';
const RAVI = '+919876543210';
const ENV = { ...process.env };

const sign = (raw) => `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
const received = (id, content = 'Do you have Thar mats?', phone = '919876543210') => JSON.stringify({
  event: 'message.received',
  message: { message_id: id, contact_phone: phone, contact_name: 'Ravi', content, message_type: 'text' },
});
const hook = (raw) => request(app).post(HOOK).set('Content-Type', 'application/json').set('X-Webhook-Signature', sign(raw)).send(raw);

beforeEach(() => {
  process.env.WAPLIFY_WEBHOOK_SECRET = SECRET;
  delete process.env.AI_REPLY_MODE;
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => { process.env = ENV; });

it('an unknown number gets ONE new lead, however often Waplify delivers the message', async () => {
  const raw = received('wamid.A');
  for (let i = 0; i < 3; i += 1) expect((await hook(raw)).status).toBe(200);
  const leads = await Lead.find({ phone: '9876543210' }).lean();
  expect(leads).toHaveLength(1);
  expect(leads[0]).toMatchObject({ identityKey: 'phone:9876543210', name: 'Ravi', status: 'new', primarySource: 'whatsapp_chat' });
  expect(leads[0].sources.filter((s) => s.type === 'whatsapp_chat')).toHaveLength(1);
  expect(leads[0].activities.filter((a) => a.notes === 'New WhatsApp enquiry')).toHaveLength(1);
  const c = await WhatsAppConversation.findById(RAVI).lean();
  expect(String(c.lead)).toBe(String(leads[0]._id));
});

it('a number already on a lead keyed by e-mail updates THAT lead — no duplicate person', async () => {
  const existing = await Lead.create({ identityKey: 'email:ravi@x.test', email: 'ravi@x.test', name: 'Ravi K', phone: '9876543210', status: 'contacted' });
  expect((await hook(received('wamid.B'))).status).toBe(200);
  expect(await Lead.countDocuments()).toBe(1);
  const lead = await Lead.findById(existing._id).lean();
  expect(lead.sources.map((s) => s.type)).toContain('whatsapp_chat');
  expect(lead.status).toBe('contacted');
  expect(lead.activities.filter((a) => a.notes === 'New WhatsApp enquiry')).toHaveLength(0);
});

it('a burst of messages writes the lead once; a later message after the quiet time refreshes it', async () => {
  const spy = jest.spyOn(leadSyncService, 'upsertFromWhatsAppEnquiry');
  for (const id of ['wamid.1', 'wamid.2', 'wamid.3']) await hook(received(id));
  expect(spy).toHaveBeenCalledTimes(1);
  await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { leadSyncedAt: new Date(Date.now() - LEAD_SYNC_EVERY_MS - 1000) } });
  await hook(received('wamid.4'));
  expect(spy).toHaveBeenCalledTimes(2);
  expect(await Lead.countDocuments()).toBe(1);
});

it('a bare message does not reopen a won lead', async () => {
  const won = await Lead.create({ identityKey: 'phone:9876543210', name: 'Ravi', phone: '9876543210', status: 'won' });
  await hook(received('wamid.C', 'Where is my parcel?'));
  expect(await Lead.countDocuments()).toBe(1);
  expect((await Lead.findById(won._id).lean()).status).toBe('won');
});

it('a lead failure never fails the webhook, and the next message tries again', async () => {
  jest.spyOn(leadSyncService, 'upsertFromWhatsAppEnquiry').mockRejectedValueOnce(new Error('db blip'));
  expect((await hook(received('wamid.D'))).status).toBe(200);
  expect(await Lead.countDocuments()).toBe(0);
  expect((await WhatsAppConversation.findById(RAVI).lean()).messages).toHaveLength(1); // the message is kept
  expect((await hook(received('wamid.E'))).status).toBe(200);
  expect(await Lead.countDocuments()).toBe(1);
});

it('two copies of a message at the same time still make one lead', async () => {
  const raw = received('wamid.F');
  await Promise.all([hook(raw), hook(raw), hook(raw)]);
  expect(await Lead.countDocuments({ phone: '9876543210' })).toBe(1);
});

it('a number that is not an Indian mobile is skipped', async () => {
  expect(await syncEnquiryLead({ contact_phone: '12345' })).toBe('skipped');
});
