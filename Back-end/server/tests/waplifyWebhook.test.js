/**
 * /api/v1/webhooks/waplify — through the REAL app, so the mount order is proved too
 * (raw body before the JSON parser, and before CSRF, which would 403 every event).
 *
 *   missing/bad signature → 401, secret unset → 503 — never 200;
 *   message.received "STOP" → the number is opted out; "START" → back in;
 *   any other reply → nothing stored;
 *   message.delivered / failed → the log row moves forward, never backwards.
 * Plus: a STOP sent through the Meta webhook opts out too, and the staff status route
 * is closed to anonymous callers.
 */

import crypto from 'crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: NotificationLog } = await import('../models/NotificationLog.js');
const { default: WhatsAppOptOut } = await import('../models/WhatsAppOptOut.js');

const URL = '/api/v1/webhooks/waplify';
const SECRET = 'test-waplify-secret';
const ENV_KEYS = ['WAPLIFY_WEBHOOK_SECRET', 'WHATSAPP_APP_SECRET'];
const savedEnv = {};

const sign = (raw, secret = SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
const post = (raw, signature) => {
  const req = request(app).post(URL).set('Content-Type', 'application/json');
  if (signature) req.set('X-Webhook-Signature', signature);
  return req.send(raw);
};
const inbound = (content, phone = '919876543210') => JSON.stringify({
  event: 'message.received',
  timestamp: '2026-12-04T10:00:00Z',
  message: { message_id: 'wamid.in', contact_phone: phone, content, message_type: 'text' },
});
const statusEvent = (id, event, extra = {}) => JSON.stringify({
  event, timestamp: '2026-12-04T10:00:00Z',
  message: { message_id: id, contact_phone: '919876543210', status: event.split('.')[1], status_timestamp: '2026-12-04T10:00:00Z', ...extra },
});
const seedLog = (wamid, deliveryStatus = 'accepted') => NotificationLog.create({
  notificationId: `wa:test:${wamid}`,
  orderId: new mongoose.Types.ObjectId(),
  type: 'whatsapp', event: 'order_shipped', recipient: '+919876543210',
  provider: 'waplify', status: 'success', providerId: wamid, deliveryStatus,
});

beforeAll(() => { for (const k of ENV_KEYS) savedEnv[k] = process.env[k]; });
beforeEach(() => {
  process.env.WAPLIFY_WEBHOOK_SECRET = SECRET;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(async () => {
  await Promise.all([NotificationLog.deleteMany({}), WhatsAppOptOut.deleteMany({})]);
  jest.restoreAllMocks();
});
afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('signature', () => {
  it('no signature → 401 and nothing stored', async () => {
    const res = await post(inbound('STOP'));
    expect(res.status).toBe(401);
    expect(await WhatsAppOptOut.countDocuments()).toBe(0);
  });

  it('wrong secret → 401', async () => {
    const raw = inbound('STOP');
    expect((await post(raw, sign(raw, 'other'))).status).toBe(401);
  });

  it('secret unset → 503, never 200', async () => {
    delete process.env.WAPLIFY_WEBHOOK_SECRET;
    const raw = inbound('STOP');
    expect((await post(raw, sign(raw))).status).toBe(503);
  });

  it('GET is not allowed', async () => {
    expect((await request(app).get(URL)).status).toBe(405);
  });
});

describe('replies', () => {
  it('STOP opts the number out; START opts it back in', async () => {
    let raw = inbound('STOP');
    expect((await post(raw, sign(raw))).status).toBe(200);
    const row = await WhatsAppOptOut.findById('+919876543210').lean();
    expect(row).toMatchObject({ source: 'reply', provider: 'waplify', keyword: 'STOP' });

    raw = inbound('start');
    expect((await post(raw, sign(raw))).status).toBe(200);
    expect(await WhatsAppOptOut.countDocuments()).toBe(0);
  });

  it('an ordinary reply changes nothing', async () => {
    const raw = inbound('When will my order arrive?');
    expect((await post(raw, sign(raw))).status).toBe(200);
    expect(await WhatsAppOptOut.countDocuments()).toBe(0);
  });

  it('a STOP through the Meta webhook opts out too', async () => {
    process.env.WHATSAPP_APP_SECRET = 'meta-secret';
    const raw = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: 'W', changes: [{ field: 'messages', value: { messages: [{ from: '919876543210', type: 'text', text: { body: 'Stop' } }] } }] }],
    });
    const res = await request(app).post('/api/v1/webhooks/whatsapp')
      .set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(raw, 'meta-secret')).send(raw);
    expect(res.status).toBe(200);
    expect((await WhatsAppOptOut.findById('+919876543210').lean()).provider).toBe('meta');
  });
});

describe('delivery statuses', () => {
  it('delivered moves the row forward; a late "sent" does not move it back', async () => {
    await seedLog('wamid.A');
    let raw = statusEvent('wamid.A', 'message.delivered');
    expect((await post(raw, sign(raw))).status).toBe(200);
    raw = statusEvent('wamid.A', 'message.sent');
    await post(raw, sign(raw));
    expect((await NotificationLog.findOne({ providerId: 'wamid.A' }).lean()).deliveryStatus).toBe('delivered');
  });

  it('failed records the reason', async () => {
    await seedLog('wamid.B');
    const raw = statusEvent('wamid.B', 'message.failed', { error_code: 131026, error_message: 'Message undeliverable' });
    await post(raw, sign(raw));
    const row = await NotificationLog.findOne({ providerId: 'wamid.B' }).lean();
    expect(row).toMatchObject({ status: 'failed', deliveryStatus: 'failed' });
    expect(row.errorMessage).toMatch(/131026 Message undeliverable/);
  });

  it('a failure reason sent as an object is stored readably, never [object Object]', async () => {
    await seedLog('wamid.C');
    const raw = statusEvent('wamid.C', 'message.failed', { error_code: 131049, error_message: { title: 'x', message: 'Ecosystem limit' } });
    await post(raw, sign(raw));
    const row = await NotificationLog.findOne({ providerId: 'wamid.C' }).lean();
    expect(row.errorMessage).toBe('131049 Ecosystem limit');
  });

  it('an unknown message id is a harmless 200', async () => {
    const raw = statusEvent('wamid.unknown', 'message.read');
    expect((await post(raw, sign(raw))).status).toBe(200);
  });
});

describe('staff status route', () => {
  it('is closed to anonymous callers', async () => {
    const res = await request(app).get(`/api/v1/whatsapp/orders/${new mongoose.Types.ObjectId()}/messages`);
    expect([401, 403]).toContain(res.status);
  });
});
