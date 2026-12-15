/**
 * The staff panel's chat translator (services/rexa/translateService.js) through the
 * REAL app, with the Claude call mocked:
 *   - "Translate" on a message: English back, kept on the message, never paid twice;
 *     plainly English text never reaches the model.
 *   - "Translate to <language>" in the reply box: text back, NOTHING sent or stored.
 *   - which language the customer writes in, from their recent messages.
 *   - the same gate as the chats (401 / 403), and a clear message when the model fails.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

class FakeTranslateError extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}
const callTranslate = jest.fn();
jest.unstable_mockModule('../services/rexa/translateClient.js', () => ({
  callTranslate, TranslateError: FakeTranslateError, default: { callTranslate, TranslateError: FakeTranslateError },
}));

const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');
const { detectLanguage, customerLanguage } = await import('../services/rexa/translateService.js');
const { _resetMemoryCounters } = await import('../services/sprocket/limits.js');

jest.setTimeout(120000);

const CHATS = '/api/v1/staff/whatsapp-chats';
const PASSWORD = 'SecurePass123!';
const RAVI = '+919876543210';
const ENV = { ...process.env };

let n = 0;
async function tokenFor(role, staff) {
  n += 1;
  const email = `translate${n}@autobacs.test`;
  await User.create({
    name: `${role} ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(PASSWORD, 4), role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return cookie ? cookie.split(';')[0].slice('accessToken='.length) : res.body.accessToken;
}
const post = (token, path, body = {}) => request(app).post(`${CHATS}${path}`).set('Authorization', `Bearer ${token}`).send(body);
const get = (token, path) => request(app).get(`${CHATS}${path}`).set('Authorization', `Bearer ${token}`);

const ok = (language, translation) => ({ language, translation, usage: { input_tokens: 50, output_tokens: 20 }, costUsd: 0.00002 });

async function seed(texts) {
  for (const [i, text] of texts.entries()) {
    await conversations.recordInbound(RAVI, { waId: `wamid.t${i}`, text, name: 'Ravi', at: new Date(Date.UTC(2026, 11, 15, 6, i)) });
  }
  const c = await WhatsAppConversation.findById(RAVI).lean();
  return c.messages.map((m) => String(m._id));
}

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  callTranslate.mockReset();
  _resetMemoryCounters();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => { process.env = ENV; });

describe('detectLanguage / customerLanguage', () => {
  it('knows a language by its script, plain English by its words, and leaves the rest to the model', () => {
    expect(detectLanguage('எனக்கு தார் மேட் வேண்டும்')).toBe('ta');
    expect(detectLanguage('मुझे थार के लिए मैट चाहिए')).toBe('hi');
    expect(detectLanguage('എനിക്ക് വില അറിയണം')).toBe('ml');
    expect(detectLanguage('Do you have Thar mats? What is the price')).toBe('en');
    expect(detectLanguage('👍 9876')).toBe('en');
    expect(detectLanguage('bhai iska rate kya hai')).toBeNull();
  });

  it('an Indian language wins over a stray English "ok thanks"; Hinglish is known from an earlier translation', () => {
    expect(customerLanguage([
      { dir: 'in', text: 'எனக்கு தார் மேட் வேண்டும்' },
      { dir: 'in', text: 'ok thanks' },
      { dir: 'in', text: 'ok' },
      { dir: 'out', text: 'नमस्ते' }, // our own message says nothing about the customer
    ])).toEqual({ code: 'ta', name: 'Tamil' });
    expect(customerLanguage([{ dir: 'in', text: 'bhai rate kya hai', translation: { lang: 'hinglish' } }]).code).toBe('hinglish');
    expect(customerLanguage([{ dir: 'in', text: 'bhai rate kya hai' }])).toBeNull();
    expect(customerLanguage([])).toBeNull();
  });
});

describe('POST /:phone/messages/:id/translate', () => {
  it('is closed to the public and to staff outside the GTM team', async () => {
    const [id] = await seed(['எனக்கு தார் மேட் வேண்டும்']);
    // No session: refused (CSRF answers before the login check on a POST), never a 200.
    expect([401, 403]).toContain((await request(app).post(`${CHATS}/${RAVI}/messages/${id}/translate`)).status);
    expect((await post(await tokenFor('staff', { team: 'accounts' }), `/${RAVI}/messages/${id}/translate`)).status).toBe(403);
    expect(callTranslate).not.toHaveBeenCalled();
  });

  it('translates once, keeps it on the message, and a second press costs nothing', async () => {
    const [id] = await seed(['எனக்கு தார் மேட் வேண்டும்']);
    callTranslate.mockResolvedValue(ok('ta', 'I want Thar mats'));
    const token = await tokenFor('staff', { team: 'sales' });
    const first = await post(token, `/${RAVI}/messages/${id}/translate`);
    expect(first.status).toBe(200);
    expect(first.body.translation).toEqual({ text: 'I want Thar mats', lang: 'ta', language: 'Tamil' });
    expect(callTranslate).toHaveBeenCalledWith({ text: 'எனக்கு தார் மேட் வேண்டும்', target: 'English' });

    const again = await post(token, `/${RAVI}/messages/${id}/translate`);
    expect(again.body.translation.text).toBe('I want Thar mats');
    expect(callTranslate).toHaveBeenCalledTimes(1);

    // The chat shows it under the message, and knows the customer writes Tamil.
    const chat = (await get(token, `/${RAVI}`)).body.chat;
    expect(chat.messages[0].translation).toEqual({ text: 'I want Thar mats', lang: 'ta', language: 'Tamil' });
    expect(chat.customerLanguage).toEqual({ code: 'ta', name: 'Tamil' });
  });

  it('plainly English text never reaches the model', async () => {
    const [id] = await seed(['Do you have Thar mats? What is the price']);
    const res = await post(await tokenFor('admin'), `/${RAVI}/messages/${id}/translate`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ alreadyEnglish: true });
    expect(callTranslate).not.toHaveBeenCalled();
  });

  it('a message the model says is English is not stored as a translation', async () => {
    const [id] = await seed(['pls send mats pics bro']);
    callTranslate.mockResolvedValue(ok('en', 'pls send mats pics bro'));
    const res = await post(await tokenFor('admin'), `/${RAVI}/messages/${id}/translate`);
    expect(res.body).toMatchObject({ alreadyEnglish: true });
    expect((await WhatsAppConversation.findById(RAVI).lean()).messages[0].translation).toBeUndefined();
  });

  it('an unknown message or chat is a 404; a photo with no text is a 400', async () => {
    const token = await tokenFor('admin');
    await seed(['hi']);
    expect((await post(token, `/${RAVI}/messages/${new mongoose.Types.ObjectId()}/translate`)).status).toBe(404);
    expect((await post(token, `/${RAVI}/messages/not-an-id/translate`)).status).toBe(404);
    expect((await post(token, `/+919999999999/messages/${new mongoose.Types.ObjectId()}/translate`)).status).toBe(404);
    await conversations.recordInbound(RAVI, { waId: 'wamid.photo', text: '', type: 'image' });
    const photo = (await WhatsAppConversation.findById(RAVI).lean()).messages.at(-1);
    const res = await post(token, `/${RAVI}/messages/${photo._id}/translate`);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/no text/);
  });

  it('a model failure answers a clear message, not a 200, and stores nothing', async () => {
    const [id] = await seed(['எனக்கு தார் மேட் வேண்டும்']);
    const token = await tokenFor('admin');
    callTranslate.mockRejectedValueOnce(new FakeTranslateError('timeout'));
    const slow = await post(token, `/${RAVI}/messages/${id}/translate`);
    expect(slow.status).toBe(504);
    expect(slow.body.message).toMatch(/took too long/);
    callTranslate.mockRejectedValueOnce(new FakeTranslateError('config'));
    expect((await post(token, `/${RAVI}/messages/${id}/translate`)).status).toBe(503);
    expect((await WhatsAppConversation.findById(RAVI).lean()).messages[0].translation).toBeUndefined();
  });
});

describe('POST /:phone/translate-reply', () => {
  it('gives the reply in the chosen language and sends nothing', async () => {
    await seed(['எனக்கு தார் மேட் வேண்டும்']);
    callTranslate.mockResolvedValue(ok('en', 'உங்களுக்கு எந்த நிறம் வேண்டும்?'));
    const res = await post(await tokenFor('staff', { team: 'sales' }), `/${RAVI}/translate-reply`, { text: 'Which colour do you want?', language: 'ta' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ text: 'உங்களுக்கு எந்த நிறம் வேண்டும்?', lang: 'ta', language: 'Tamil' });
    expect(callTranslate).toHaveBeenCalledWith({ text: 'Which colour do you want?', target: 'Tamil' });
    const c = await WhatsAppConversation.findById(RAVI).lean();
    expect(c.messages).toHaveLength(1); // nothing sent, nothing drafted
    expect(c.paused).toBe(false);
  });

  it('refuses a missing language or empty text without a model call', async () => {
    await seed(['hi']);
    const token = await tokenFor('admin');
    expect((await post(token, `/${RAVI}/translate-reply`, { text: 'hello', language: 'klingon' })).status).toBe(400);
    expect((await post(token, `/${RAVI}/translate-reply`, { text: 'hello', language: 'en' })).status).toBe(400);
    expect((await post(token, `/${RAVI}/translate-reply`, { text: '   ', language: 'hi' })).status).toBe(400);
    expect(callTranslate).not.toHaveBeenCalled();
  });

  it('only someone who may reply on the chat can use it', async () => {
    await seed(['hi']);
    await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { owner: new mongoose.Types.ObjectId(), ownerName: 'Asha' } });
    const res = await post(await tokenFor('staff', { team: 'sales' }), `/${RAVI}/translate-reply`, { text: 'hello', language: 'hi' });
    expect(res.status).toBe(403);
    expect((await post(await tokenFor('admin'), '/+919999999999/translate-reply', { text: 'hello', language: 'hi' })).status).toBe(404);
    expect(callTranslate).not.toHaveBeenCalled();
  });
});
