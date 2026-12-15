/**
 * Regression: a chat message WhatsApp did not deliver kept showing "sent" in the sales
 * panel. Waplify's `message.failed` only moved the NotificationLog row (order updates),
 * never the chat message with that id, so the panel, Waplify and WhatsApp disagreed.
 */
import crypto from 'crypto';
import request from 'supertest';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');

const HOOK = '/api/v1/webhooks/waplify';
const SECRET = 'test-waplify-secret';
const RAVI = '+919876543210';
const ENV = { ...process.env };
const sign = (raw) => `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
const failed = (id, extra = {}) => JSON.stringify({
  event: 'message.failed',
  timestamp: '2026-12-15T06:05:00Z',
  message: { message_id: id, contact_phone: '919876543210', status: 'failed', error_code: 131047, error_message: 'Re-engagement message', ...extra },
});
const hook = (raw) => request(app).post(HOOK).set('Content-Type', 'application/json').set('X-Webhook-Signature', sign(raw)).send(raw);

beforeEach(async () => {
  process.env.WAPLIFY_WEBHOOK_SECRET = SECRET;
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  await conversations.recordInbound(RAVI, { waId: 'wamid.in', text: 'Thar mats?', at: new Date('2026-12-15T06:00:00Z') });
  await conversations.appendOutbound(RAVI, { by: 'assistant', text: 'Yes, ₹2,499', state: 'sent', waId: 'wamid.out' }, new Date('2026-12-15T06:01:00Z'));
});
afterAll(() => { process.env = ENV; });

const outMsg = async () => (await WhatsAppConversation.findById(RAVI).lean()).messages.find((m) => m.waId === 'wamid.out');

it('marks our sent chat message "not delivered" with the reason, and flags the chat', async () => {
  expect((await hook(failed('wamid.out'))).status).toBe(200);
  const m = await outMsg();
  expect(m.state).toBe('failed');
  expect(m.note).toBe('WhatsApp did not deliver it: Re-engagement message');
  expect((await WhatsAppConversation.findById(RAVI).lean()).needsHuman).toBe(true);
});

it('a retried event changes nothing more; an unknown id or another chat is left alone', async () => {
  await hook(failed('wamid.out'));
  await hook(failed('wamid.out', { error_message: 'different' }));
  expect((await outMsg()).note).toBe('WhatsApp did not deliver it: Re-engagement message');

  await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { needsHuman: false } });
  expect((await hook(failed('wamid.unknown'))).status).toBe(200);
  expect((await hook(failed('wamid.out', { contact_phone: '919999999999' }))).status).toBe(200);
  expect((await WhatsAppConversation.findById(RAVI).lean()).needsHuman).toBe(false);
});

it('never touches a customer message or a draft that was not sent', async () => {
  await conversations.appendOutbound(RAVI, { by: 'assistant', text: 'draft', state: 'shadow', waId: 'wamid.draft' });
  await hook(failed('wamid.in'));
  await hook(failed('wamid.draft'));
  const c = await WhatsAppConversation.findById(RAVI).lean();
  expect(c.messages.find((m) => m.waId === 'wamid.in').state).toBe('pending');
  expect(c.messages.find((m) => m.waId === 'wamid.draft').state).toBe('shadow');
  expect(c.needsHuman).toBe(false);
});
