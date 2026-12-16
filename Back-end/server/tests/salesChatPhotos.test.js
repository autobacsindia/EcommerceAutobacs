/**
 * Photos in the WhatsApp chats panel (2026-12-16), through the REAL app. Waplify and
 * storage are doubles: nothing leaves the test.
 *
 *   - a salesperson sends a photo (JPEG/PNG ≤ 5 MB) with a caption: stored privately,
 *     sent to Waplify as message_type image with a signed https link, once per key
 *   - refused: not a JPEG/PNG, too large, past 24 hours, STOP; practice mode drafts it
 *   - a customer's photo from the webhook is shown through our route, and a copy is
 *     kept; an unsafe link is never fetched; an expired one answers 410
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

// Private storage double: keeps the bytes in memory.
const stored = new Map();
jest.unstable_mockModule('../services/storage/privateUploads.js', () => {
  const api = {
    resourceTypeFor: (t) => (String(t).startsWith('image/') ? 'image' : 'raw'),
    putPrivateAsset: async ({ buffer, folder, basename }) => {
      const publicId = `${folder}/${basename}`;
      stored.set(publicId, buffer);
      return { publicId, provider: 'r2', bytes: buffer.length, resourceType: 'image', url: '' };
    },
    deletePrivateAsset: async () => true,
    readPrivateAsset: async (ref) => {
      if (!stored.has(ref.publicId)) throw new Error('gone');
      return stored.get(ref.publicId);
    },
  };
  return { ...api, default: api };
});
jest.unstable_mockModule('../services/storage/privateAssetUrl.js', () => {
  const api = {
    providerOf: (ref) => (ref?.provider === 'r2' ? 'r2' : 'cloudinary'),
    r2PrivateUrl: async ({ key }) => `https://files.example-r2.test/${key}?X-Amz-Signature=abc`,
  };
  return { ...api, default: api };
});

const request = (await import('supertest')).default;
const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');
const { default: optOuts } = await import('../repositories/whatsappOptOutRepository.js');
const { acceptInbound } = await import('../services/rexa/replyService.js');
const { isSafeMediaUrl } = await import('../services/rexa/chatMediaService.js');
const { _resetTemplateCache } = await import('../services/rexa/staffReplyService.js');

jest.setTimeout(120000);

const CHATS = '/api/v1/staff/whatsapp-chats';
const RAVI = '+919876543210';
const PASSWORD = 'SecurePass123!';
const ENV = { ...process.env };
const HOUR = 60 * 60 * 1000;
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), crypto.randomBytes(200)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), crypto.randomBytes(200)]);
const GIF = Buffer.concat([Buffer.from('GIF89a'), crypto.randomBytes(200)]);

let n = 0;
async function tokenFor(role, staff) {
  n += 1;
  const email = `photo${n}@autobacs.test`;
  await User.create({
    name: `${role} ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(PASSWORD, 4), role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return cookie ? cookie.split(';')[0].slice('accessToken='.length) : res.body.accessToken;
}
const key = () => crypto.randomBytes(8).toString('hex');
const sendPhoto = (token, buf, fields = {}, name = 'p.jpg') => {
  const req = request(app).post(`${CHATS}/${encodeURIComponent(RAVI)}/reply-photo`).set('Authorization', `Bearer ${token}`);
  for (const [k, v] of Object.entries({ clientKey: key(), ...fields })) req.field(k, v);
  return buf ? req.attach('photo', buf, name) : req;
};
const say = (at = new Date(), extra = {}) => conversations.recordInbound(RAVI, { waId: `wamid.in${key()}`, text: 'Do you have Thar mats?', name: 'Ravi', at, ...extra });

let calls;
let mediaReply; // response for a GET of a customer's media link
const respond = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json });
const binary = (status, buf, type) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (h) => ({ 'content-type': type, 'content-length': String(buf.length) })[h.toLowerCase()] },
  arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
});
const sends = () => calls.filter((c) => c.method === 'POST');

let sales;
beforeEach(async () => {
  process.env.WHATSAPP_MODE = 'live';
  process.env.WHATSAPP_PROVIDER = 'waplify';
  process.env.WAPLIFY_API_KEY = 'wk-test-not-real';
  delete process.env.WHATSAPP_TEST_RECIPIENTS;
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  _resetTemplateCache();
  stored.clear();
  calls = [];
  mediaReply = () => binary(200, JPEG, 'image/jpeg');
  jest.spyOn(global, 'fetch').mockImplementation(async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    if (!init.method || init.method === 'GET') return mediaReply(String(url));
    return respond(200, { status: 'success', message_id: `wamid.out${calls.length}` });
  });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  sales = await tokenFor('staff', { team: 'sales' });
});
afterEach(() => { jest.restoreAllMocks(); });
afterAll(() => { process.env = ENV; });

describe('sending a photo', () => {
  it('stores it privately, sends it as an image with a signed https link and the caption, and the panel shows it', async () => {
    await say();
    const res = await sendPhoto(sales, JPEG, { caption: 'This is the 7D mat for your Thar' });
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('sent');
    expect(sends()).toHaveLength(1);
    expect(sends()[0].url).toBe('https://server.waplify.io/api/v1/messages/send-message');
    expect(sends()[0].body).toMatchObject({
      contact_phone: '919876543210', message_type: 'image', caption: 'This is the 7D mat for your Thar',
      media_url: expect.stringMatching(/^https:\/\/files\.example-r2\.test\/whatsapp-chat\/.+\.jpg\?/),
    });
    const out = res.body.chat.messages.at(-1);
    expect(out).toMatchObject({ by: 'staff', state: 'sent', type: 'image', text: 'This is the 7D mat for your Thar', media: { mime: 'image/jpeg' } });
    // The storage key never reaches the browser.
    expect(JSON.stringify(res.body)).not.toMatch(/whatsapp-chat\//);

    const view = await request(app).get(`${CHATS}/${encodeURIComponent(RAVI)}/messages/${out.id}/media`).set('Authorization', `Bearer ${sales}`).buffer(true);
    expect(view.status).toBe(200);
    expect(view.headers['content-type']).toBe('image/jpeg');
    expect(view.headers['cache-control']).toBe('private, max-age=3600');
    expect(Buffer.compare(view.body, JPEG)).toBe(0);
  });

  it('a PNG with no caption is fine', async () => {
    await say();
    const res = await sendPhoto(sales, PNG, {}, 'shot.png');
    expect(res.status).toBe(200);
    expect(sends()[0].body.caption).toBeUndefined();
    expect(sends()[0].body.media_url).toMatch(/\.png\?/);
  });

  it('the same send key twice sends ONE photo', async () => {
    await say();
    const k = key();
    const [a, b] = await Promise.all([sendPhoto(sales, JPEG, { clientKey: k }), sendPhoto(sales, JPEG, { clientKey: k })]);
    expect([a.body.outcome, b.body.outcome].sort()).toEqual(['duplicate', 'sent']);
    expect(sends()).toHaveLength(1);
  });

  it('refuses a GIF, a file over 5 MB, and no file — nothing sent', async () => {
    await say();
    expect((await sendPhoto(sales, GIF, {}, 'x.gif')).status).toBe(400);
    const big = Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]);
    const tooBig = await sendPhoto(sales, big);
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.message).toMatch(/5 MB/);
    expect((await sendPhoto(sales, null)).status).toBe(400);
    expect(sends()).toHaveLength(0);
  });

  it('past 24 hours: refused before anything is stored or sent', async () => {
    await say(new Date(Date.now() - 25 * HOUR));
    const res = await sendPhoto(sales, JPEG);
    expect(res.status).toBe(422);
    expect(sends()).toHaveLength(0);
    expect(stored.size).toBe(0);
  });

  it('a customer who replied STOP gets nothing', async () => {
    await say();
    await optOuts.optOut(RAVI, { source: 'reply', provider: 'waplify', keyword: 'STOP' });
    expect((await sendPhoto(sales, JPEG)).status).toBe(409);
    expect(sends()).toHaveLength(0);
  });

  it('practice mode: drafted (with the photo visible to staff), nothing sent', async () => {
    process.env.WHATSAPP_MODE = 'shadow';
    await say();
    const res = await sendPhoto(sales, JPEG);
    expect(res.body.outcome).toBe('shadow');
    expect(sends()).toHaveLength(0);
    expect(res.body.chat.messages.at(-1)).toMatchObject({ state: 'shadow', media: { mime: 'image/jpeg' } });
  });

  it('closed to staff outside GTM', async () => {
    await say();
    const ops = await tokenFor('staff', { team: 'operations' });
    expect((await sendPhoto(ops, JPEG)).status).toBe(403);
    expect(sends()).toHaveLength(0);
  });
});

describe("a customer's photo", () => {
  const customerPhoto = async (url = 'https://cdn.waplify.io/media/abc.jpg') => {
    await acceptInbound({ message_id: `wamid.${key()}`, contact_phone: '919876543210', content: 'my car', message_type: 'image', media_url: url });
    const c = await WhatsAppConversation.findById(RAVI).lean();
    return c.messages.at(-1);
  };
  const view = (id) => request(app).get(`${CHATS}/${encodeURIComponent(RAVI)}/messages/${id}/media`).set('Authorization', `Bearer ${sales}`).buffer(true);

  it('is shown through our route, without our Waplify key going to a CDN, and a copy is kept', async () => {
    const m = await customerPhoto();
    const chat = await request(app).get(`${CHATS}/${encodeURIComponent(RAVI)}`).set('Authorization', `Bearer ${sales}`);
    const row = chat.body.chat.messages.at(-1);
    expect(row.media).toEqual({ mime: null });
    expect(JSON.stringify(chat.body)).not.toMatch(/cdn\.waplify\.io/);

    const res = await view(m._id);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(calls[0].headers.Authorization).toBeUndefined();
    await new Promise((r) => { setTimeout(r, 50); });
    const kept = (await WhatsAppConversation.findById(RAVI).lean()).messages.at(-1).media;
    expect(kept.publicId).toMatch(/^whatsapp-chat\/in-/);

    // Second view: from our copy, Waplify's link not fetched again.
    mediaReply = () => binary(404, Buffer.from('x'), 'text/plain');
    expect((await view(m._id)).status).toBe(200);
    expect(calls.filter((c) => c.url.includes('cdn.waplify.io'))).toHaveLength(1);
  });

  it('a link on Waplify\'s own API host gets the key', async () => {
    const m = await customerPhoto('https://server.waplify.io/api/v1/media/xyz');
    expect((await view(m._id)).status).toBe(200);
    expect(calls[0].headers.Authorization).toBe('Bearer wk-test-not-real');
  });

  it('an expired link answers 410 with "open it in Waplify"', async () => {
    const m = await customerPhoto();
    mediaReply = () => binary(403, Buffer.from('expired'), 'text/plain');
    const res = await view(m._id);
    expect(res.status).toBe(410);
    expect(res.body.message).toMatch(/Waplify/);
  });

  it('a file type a browser should not render is sent as a download', async () => {
    const m = await customerPhoto();
    mediaReply = () => binary(200, Buffer.from('<html>x</html>'), 'text/html');
    const res = await view(m._id);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toMatch(/^attachment/);
  });

  it('no media → 404; a bad message id → 404', async () => {
    await say();
    const c = await WhatsAppConversation.findById(RAVI).lean();
    expect((await view(c.messages.at(-1)._id)).status).toBe(404);
    expect((await view('not-an-id')).status).toBe(404);
  });

  it('an http, IP, localhost or private-network link is never stored or fetched', async () => {
    for (const bad of ['http://cdn.waplify.io/a.jpg', 'https://127.0.0.1/a', 'https://localhost/a', 'https://10.0.0.1/a',
      'https://redis.railway.internal/a', 'https://[::1]/a', 'https://user:pw@cdn.waplify.io/a', 'https://intranet/a']) {
      expect(isSafeMediaUrl(bad)).toBe(false);
    }
    expect(isSafeMediaUrl('https://cdn.waplify.io/media/abc.jpg')).toBe(true);
    const m = await customerPhoto('http://cdn.waplify.io/a.jpg');
    expect(m.media).toBeUndefined();
  });
});
