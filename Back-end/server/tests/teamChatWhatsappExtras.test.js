/**
 * The WhatsApp-style extras:
 *   - mute a chat until a time (it un-mutes by itself; the old setting returns);
 *   - "delete for me": hidden from one person everywhere, kept for everyone else;
 *   - last seen;
 *   - a custom group's name, description, photo, and leaving it.
 */
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

const stored = new Map();
const storageMock = {
  resourceTypeFor: (t) => (String(t).startsWith('image/') ? 'image' : 'raw'),
  putPrivateAsset: async ({ buffer, folder, basename }) => {
    const publicId = `${folder}/${basename}`;
    stored.set(publicId, buffer);
    return { publicId, provider: 'r2', bytes: buffer.length, resourceType: 'image', url: '' };
  },
  deletePrivateAsset: async ({ publicId }) => { stored.delete(publicId); return true; },
  readPrivateAsset: async (ref) => {
    if (!stored.has(ref.publicId)) throw new Error('NoSuchKey');
    return stored.get(ref.publicId);
  },
};
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({ ...storageMock, default: storageMock }));
jest.unstable_mockModule('../utils/cloudinaryHelpers.js', () => {
  const boom = () => Promise.reject(new Error('not used here'));
  return {
    uploadToCloudinary: boom, uploadRawToCloudinary: boom, uploadVideoToCloudinary: boom, uploadManyToCloudinary: boom,
    deleteFromCloudinary: () => Promise.resolve(), deleteManyFromCloudinary: () => Promise.resolve(),
    buildOptimizedUrl: (id) => id,
    generateUploadSignature: () => ({}),
  };
});

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const ChatMessage = (await import('../models/ChatMessage.js')).default;
const ChatReadState = (await import('../models/ChatReadState.js')).default;
const { default: chatRepository } = await import('../repositories/chatRepository.js');
const { markOnline, markOffline } = await import('../services/chatPresence.js');
const { onChatEvent } = await import('../services/chatEvents.js');
const User = (await import('../models/User.js')).default;

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex');

const csrfFrom = (res) => {
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return x ? x.split(';')[0].split('=')[1] : '';
};
async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    raw: (url) => agent.get(url),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    put: (url, body = {}) => agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    patch: (url, body = {}) => agent.patch(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    del: (url) => agent.delete(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf),
    upload: (url, fields, files) => {
      let r = agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(fields)) r = r.field(k, String(v));
      for (const f of files) r = r.attach('files', f.buffer, { filename: f.name, contentType: f.type });
      return r;
    },
  };
}
let n = 0;
const person = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase()}${n}@example.com`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, s: await signIn(email) };
};
const staff = (team, isHead = false) => ({ team, isHead, active: true });
const channelsOf = async (s) => (await s.get('/chat/channels')).body.channels;

describe('Team chat — mute for a while, delete for me, last seen, running a group', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    delete process.env.STORAGE_PROVIDER;
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  let admin, head, anu, ravi, group;
  beforeEach(async () => {
    process.env.STORAGE_PROVIDER = 'r2';
    stored.clear();
    admin = await person('Asha', 'admin');
    head = await person('Hari', 'staff', staff('sales', true));
    anu = await person('Anu', 'staff', staff('sales'));
    ravi = await person('Ravi', 'staff', staff('accounts'));
    const res = await head.s.post('/chat/channels', { name: 'dispatch', memberIds: [anu.user._id, ravi.user._id].map(String) });
    expect(res.status).toBe(201);
    group = res.body.channel.id;
  });
  afterEach(async () => { await dbHandler.clearDatabase(); });

  const say = async (who, text, extra = {}) =>
    (await who.s.post(`/chat/channels/${group}/messages`, { text, clientId: `cid-${Math.random().toString(36).slice(2, 12)}`, ...extra })).body.message;
  const textsFor = async (who) => (await who.s.get(`/chat/channels/${group}/messages`)).body.messages.map((m) => m.text);
  const rowFor = async (who) => (await channelsOf(who.s)).find((c) => c.id === group);
  const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();

  describe('mute until a time', () => {
    it('counts as off until then, for this person only, and their old choice comes back', async () => {
      await anu.s.put(`/chat/channels/${group}/notify`, { notify: 'mentions' });
      const until = inHours(8);
      expect((await anu.s.put(`/chat/channels/${group}/mute`, { until })).body.mutedUntil).toBe(until);
      expect(await rowFor(anu)).toMatchObject({ notify: 'off', mutedUntil: until });
      expect(await rowFor(ravi)).toMatchObject({ notify: 'all', mutedUntil: null });

      const quiet = async (now) => (await chatRepository.findQuietened(group, [anu.user._id, ravi.user._id], now)).map((r) => [String(r.user), r.notify]);
      expect(await quiet()).toEqual([[String(anu.user._id), 'off']]);
      expect(await quiet(new Date(Date.now() + 9 * 3600e3))).toEqual([[String(anu.user._id), 'mentions']]);

      await ChatReadState.updateOne({ user: anu.user._id }, { $set: { mutedUntil: new Date(Date.now() - 1000) } });
      expect(await rowFor(anu)).toMatchObject({ notify: 'mentions', mutedUntil: null });
    });
    it('un-mutes with null, and choosing a setting ends the mute', async () => {
      await anu.s.put(`/chat/channels/${group}/mute`, { until: inHours(1) });
      await anu.s.put(`/chat/channels/${group}/mute`, { until: null });
      expect(await rowFor(anu)).toMatchObject({ notify: 'all', mutedUntil: null });
      await anu.s.put(`/chat/channels/${group}/mute`, { until: inHours(1) });
      await anu.s.put(`/chat/channels/${group}/notify`, { notify: 'all' });
      expect(await rowFor(anu)).toMatchObject({ notify: 'all', mutedUntil: null });
    });
    it('refuses the past, nonsense, over a year, and a chat that is not yours', async () => {
      for (const until of [inHours(-1), 'soon', 8, undefined, inHours(24 * 400)]) {
        expect((await anu.s.put(`/chat/channels/${group}/mute`, { until })).status).toBe(400);
      }
      const other = await person('Olu', 'staff', staff('procurement'));
      expect((await other.s.put(`/chat/channels/${group}/mute`, { until: inHours(1) })).status).toBe(404);
    });
  });

  describe('delete for me', () => {
    it('goes from my chat, search, files, pins and stars — and from nobody else’s', async () => {
      const m = await say(anu, 'secretword one');
      await say(anu, 'two');
      await ravi.s.put(`/chat/messages/${m.id}/pin`, { on: true });
      await ravi.s.put(`/chat/messages/${m.id}/star`, { on: true });
      await ChatMessage.updateOne({ _id: m.id }, { $set: { attachments: [{ url: '/x.pdf', kind: 'file', name: 'x.pdf', mime: 'application/pdf', size: 1, publicId: 'x' }] } });

      const events = [];
      const stop = onChatEvent((e) => events.push(e));
      const res = await ravi.s.put(`/chat/messages/${m.id}/hide`);
      stop();
      expect(res.body).toMatchObject({ hidden: true, messageId: m.id });
      expect(events).toEqual([]); // nobody is told

      const views = async (who) => ({
        chat: (await textsFor(who)).length,
        after: (await who.s.get(`/chat/channels/${group}/messages?after=0`)).body.messages.length,
        files: (await who.s.get(`/chat/channels/${group}/files`)).body.files.length,
        pins: (await who.s.get(`/chat/channels/${group}/pins`)).body.messages.length,
      });
      expect(await views(ravi)).toEqual({ chat: 1, after: 1, files: 0, pins: 0 });
      expect((await ravi.s.get('/chat/starred')).body.messages).toEqual([]);
      expect(await views(anu)).toEqual({ chat: 2, after: 2, files: 1, pins: 1 });
      expect(await views(admin)).toEqual({ chat: 2, after: 2, files: 1, pins: 1 });
      // The list of who hid it never reaches anyone.
      expect(JSON.stringify((await anu.s.get(`/chat/channels/${group}/messages`)).body)).not.toContain('hiddenFor');
    });
    it('twice is once, it can be undone, and an unread one stops counting', async () => {
      const m = await say(anu, 'hello');
      expect((await rowFor(ravi)).unread).toBe(1);
      await ravi.s.put(`/chat/messages/${m.id}/hide`);
      await ravi.s.put(`/chat/messages/${m.id}/hide`);
      expect((await ChatMessage.findById(m.id).lean()).hiddenFor).toHaveLength(1);
      expect((await rowFor(ravi)).unread).toBe(0);
      await ravi.s.put(`/chat/messages/${m.id}/hide`, { on: false });
      expect(await textsFor(ravi)).toEqual(['hello']);
    });
    it('the chats list shows the newest message I still see', async () => {
      const a = await say(anu, 'first');
      const b = await say(anu, 'second');
      await ravi.s.put(`/chat/messages/${b.id}/hide`);
      expect((await rowFor(ravi)).lastPreview).toMatchObject({ text: 'first', by: 'Anu', mine: false });
      expect((await rowFor(anu)).lastPreview.text).toBe('second');
      await ravi.s.put(`/chat/messages/${a.id}/hide`);
      expect((await rowFor(ravi)).lastPreview).toBeNull();
      await say(anu, 'third');
      expect((await rowFor(ravi)).lastPreview.text).toBe('third');
    });
    it('a hidden reply leaves the thread, a hidden first message leaves my Threads list', async () => {
      const root = await say(ravi, 'root');
      const reply = await say(anu, 'reply', { threadRoot: root.id });
      await ravi.s.put(`/chat/messages/${reply.id}/hide`);
      expect((await ravi.s.get(`/chat/messages/${root.id}/thread`)).body.replies).toEqual([]);
      expect((await anu.s.get(`/chat/messages/${root.id}/thread`)).body.replies).toHaveLength(1);
      await ravi.s.put(`/chat/messages/${root.id}/hide`);
      expect((await ravi.s.get('/chat/threads')).body.threads).toEqual([]);
    });
    it('needs to be a message I can read', async () => {
      const m = await say(anu, 'x');
      const other = await person('Olu', 'staff', staff('procurement'));
      expect((await other.s.put(`/chat/messages/${m.id}/hide`)).status).toBe(404);
    });
  });

  it('last seen: given for people who are not online now', async () => {
    const id = String(ravi.user._id);
    const before = Date.now();
    await markOnline(id);
    expect((await anu.s.get('/chat/presence')).body).toMatchObject({ online: [id], lastSeen: {} });
    await markOffline(id);
    const { online, lastSeen } = (await anu.s.get('/chat/presence')).body;
    expect(online).toEqual([]);
    expect(Object.keys(lastSeen)).toEqual([id]);
    expect(new Date(lastSeen[id]).getTime()).toBeGreaterThanOrEqual(before);
  });

  describe('running a group', () => {
    it('the head changes its name and description; a member cannot', async () => {
      const res = await head.s.patch(`/chat/channels/${group}`, { name: 'Dispatch Team', description: 'Who packs what' });
      expect(res.body.channel).toMatchObject({ name: 'Dispatch Team', description: 'Who packs what' });
      expect(await rowFor(anu)).toMatchObject({ name: 'Dispatch Team', description: 'Who packs what', canManageMembers: false });
      expect((await anu.s.patch(`/chat/channels/${group}`, { name: 'mine' })).status).toBe(403);
      // Saving the same name again is not a clash with itself.
      expect((await head.s.patch(`/chat/channels/${group}`, { name: 'dispatch-team', description: '' })).status).toBe(200);
    });
    it('refuses a taken, built-in, empty or missing name; a team space is the admin\'s alone to rename', async () => {
      await head.s.post('/chat/channels', { name: 'other' });
      for (const [body, status] of [[{ name: 'Other' }, 409], [{ name: 'Sales' }, 409], [{ name: ' # ' }, 400], [{}, 400]]) {
        expect((await head.s.patch(`/chat/channels/${group}`, body)).status).toBe(status);
      }
      const team = (await channelsOf(admin.s)).find((c) => c.key === 'team:sales').id;
      expect((await admin.s.patch(`/chat/channels/${team}`, { name: 'zzz' })).status).toBe(200);
      expect((await channelsOf(admin.s)).find((c) => c.id === team)).toMatchObject({ key: 'team:sales', name: 'zzz' });
      const own = (await channelsOf(head.s)).find((c) => c.key?.startsWith('team:'));
      expect((await head.s.patch(`/chat/channels/${own.id}`, { name: 'mine' })).status).toBe(403);
    });
    it('a photo: members can load it, outsiders cannot; a new one replaces the old file; it can be removed', async () => {
      const png = { buffer: PNG, name: 'g.png', type: 'image/png' };
      const first = await head.s.upload(`/chat/channels/${group}/photo`, {}, [png]);
      expect(first.status).toBe(200);
      expect((await rowFor(anu)).photoUrl).toBe(first.body.photoUrl);
      expect((await anu.s.raw(first.body.photoUrl)).status).toBe(200);
      const other = await person('Olu', 'staff', staff('procurement'));
      expect((await other.s.raw(first.body.photoUrl)).status).toBe(404);

      await head.s.upload(`/chat/channels/${group}/photo`, {}, [png]);
      expect(stored.size).toBe(1);
      expect((await anu.s.upload(`/chat/channels/${group}/photo`, {}, [png])).status).toBe(403);
      expect((await head.s.upload(`/chat/channels/${group}/photo`, {}, [{ buffer: Buffer.from('%PDF-1.4'), name: 'a.pdf', type: 'application/pdf' }])).status).toBe(400);
      expect((await head.s.upload(`/chat/channels/${group}/photo`, {}, [{ ...png, buffer: Buffer.from('not a photo') }])).status).toBe(400);
      expect((await head.s.upload(`/chat/channels/${group}/photo`, {}, [png, png])).status).toBe(400);
      expect(stored.size).toBe(1);

      await head.s.del(`/chat/channels/${group}/photo`);
      expect((await rowFor(anu)).photoUrl).toBeNull();
      expect(stored.size).toBe(0);
    });
    it('leaving: gone from my list, I can no longer read it; the rest carry on', async () => {
      await say(anu, 'kept');
      expect(await rowFor(ravi)).toMatchObject({ canLeave: true });
      expect((await ravi.s.post(`/chat/channels/${group}/leave`)).body).toMatchObject({ left: true });
      expect(await rowFor(ravi)).toBeUndefined();
      expect((await ravi.s.get(`/chat/channels/${group}/messages`)).status).toBe(404);
      expect((await ravi.s.post(`/chat/channels/${group}/leave`)).status).toBe(404);
      expect(await textsFor(anu)).toEqual(['kept']);
      // Who made it is its only group admin: they hand over first, then may leave too.
      expect((await head.s.post(`/chat/channels/${group}/leave`)).status).toBe(409);
      expect((await head.s.post(`/chat/channels/${group}/handover`, { userId: String(anu.user._id) })).status).toBe(200);
      expect((await head.s.post(`/chat/channels/${group}/leave`)).status).toBe(200);
    });
    it('an admin cannot leave a group, and nobody can leave a team space', async () => {
      expect((await rowFor(admin)).canLeave).toBe(false);
      expect((await admin.s.post(`/chat/channels/${group}/leave`)).status).toBe(400);
      const team = (await channelsOf(anu.s)).find((c) => c.key === 'team:sales').id;
      expect((await anu.s.post(`/chat/channels/${team}/leave`)).status).toBe(400);
    });
  });
});
