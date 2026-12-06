/**
 * Project updates (services/staffProjectUpdateService.js) and videos on tasks,
 * over HTTP.
 *
 * What must hold:
 *   - anyone who sees the project posts and reads updates; an outsider gets 404
 *     for the feed, the post and every file — the media is as private as the job
 *   - long text (up to 20,000 characters) is kept; over it is refused clearly
 *   - a file's type and BYTES are checked; a video over 40 MB is refused
 *   - a photo is served from private storage, a video is handed off to a
 *     short-lived private link (so phones can seek), never cached
 *   - a double-tapped post saves once; delete is for the poster, the owner or
 *     the admin, removes the files from storage, and is safe to repeat
 *   - an archived project takes no new updates
 *   - tasks now take videos on comments and on the task itself
 */
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const pushMock = {
  pushConfigured: () => false, publicKey: () => null, cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}), sendToUsers: async () => 0, sendTest: async () => ({ sent: 0 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const stored = new Map();
const storageMock = {
  resourceTypeFor: (t) => (String(t).startsWith('image/') ? 'image' : 'raw'),
  putPrivateAsset: async ({ buffer, folder, basename }) => {
    const publicId = `${folder}/${basename}`;
    stored.set(publicId, buffer);
    return { publicId, provider: 'r2', bytes: buffer.length, resourceType: 'raw', url: '' };
  },
  deletePrivateAsset: async ({ publicId }) => { stored.delete(publicId); return true; },
  readPrivateAsset: async (ref) => {
    if (!stored.has(ref.publicId)) throw new Error('NoSuchKey');
    return stored.get(ref.publicId);
  },
};
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({ ...storageMock, default: storageMock }));
const signed = [];
const urlMock = {
  providerOf: () => 'r2',
  r2PrivateUrl: async (opts) => { signed.push(opts); return `https://bucket.r2.test/${opts.key}?X-Amz-Signature=sig`; },
};
jest.unstable_mockModule('../services/storage/privateAssetUrl.js', () => ({ ...urlMock, default: urlMock }));
// Direct uploads (services/directFileUpload.js): the browser PUTs into the same
// private store the API writes to, so HEAD/first-bytes read from `stored`.
const fakeSize = new Map(); // key → a size to report without holding the bytes
const presigned = [];
const r2 = {
  presignPut: async (opts) => { presigned.push(opts); return { url: `https://r2.test/put/${opts.key}`, expiresIn: 900 }; },
  headObject: async ({ key }) => (stored.has(key) ? { key, bytes: fakeSize.get(key) ?? stored.get(key).length } : null),
  getObjectHead: async ({ key, bytes = 512 }) => (stored.get(key) || Buffer.alloc(0)).subarray(0, bytes),
};
const r2Rest = Object.fromEntries(['resetClient', 'putObject', 'objectExists', 'getObjectBuffer', 'deleteObject', 'deleteObjects', 'listKeys', 'presignGet', 'getObjectRange', 'downloadToFile', 'putFile']
  .map((name) => [name, async () => null]));
jest.unstable_mockModule('../services/storage/r2Provider.js', () => ({ ...r2Rest, ...r2, default: { ...r2Rest, ...r2 } }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: StaffTask } = await import('../models/StaffTask.js');
const { default: StaffTaskComment } = await import('../models/StaffTaskComment.js');
const { default: StaffProject } = await import('../models/StaffProject.js');
const { default: StaffProjectUpdate } = await import('../models/StaffProjectUpdate.js');
const DUE = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const MB = 1024 * 1024;
const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex');
const MP4 = Buffer.concat([Buffer.from('000000186674797069736f6d0000020069736f6d', 'hex'), Buffer.alloc(64)]);
const padTo = (head, size) => Buffer.concat([head, Buffer.alloc(size - head.length)]);
const png = (name = 'photo.png') => ({ buffer: PNG, name, type: 'image/png' });
const mp4 = (name = 'clip.mp4', buffer = MP4) => ({ buffer, name, type: 'video/mp4' });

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
    raw: (url) => agent.get(url).redirects(0),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    patch: (url, body = {}) => agent.patch(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    del: (url) => agent.delete(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf),
    upload: (url, { fields = {}, files = [] }) => {
      let r = agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
      for (const f of files) r = r.attach('files', f.buffer, { filename: f.name, contentType: f.type });
      return r;
    },
  };
}
let n = 0;
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, id: String(user._id), session: await signIn(email) };
};

describe('Project updates and task videos', () => {
  const savedProvider = process.env.STORAGE_PROVIDER;
  beforeAll(async () => {
    process.env.STORAGE_PROVIDER = 'r2';
    await dbHandler.connect();
    await StaffTask.init(); await StaffTaskComment.init(); await StaffProject.init(); await StaffProjectUpdate.init();
  });
  afterAll(async () => {
    if (savedProvider === undefined) delete process.env.STORAGE_PROVIDER; else process.env.STORAGE_PROVIDER = savedProvider;
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => {
    await dbHandler.clearDatabase(); stored.clear(); signed.length = 0; fakeSize.clear(); presigned.length = 0;
  });

  let admin, owner, member, outsider, head, projectId;
  const path = () => `/staff/tasks/projects/${projectId}/updates`;
  beforeEach(async () => {
    admin = await makeUser('Vyshnav', 'admin', undefined);
    owner = await makeUser('Nevin', 'staff', { team: 'operations', isHead: true, active: true });
    member = await makeUser('Ravi', 'staff', { team: 'operations', isHead: false, active: true });
    outsider = await makeUser('Bala', 'staff', { team: 'sales', isHead: false, active: true });
    // A head of the project's team who is not on it: runs it, so may edit and delete.
    head = await makeUser('Anu', 'staff', { team: 'operations', isHead: true, active: true });
    const res = await owner.session.post('/staff/tasks/projects', { name: 'Hilux fitting', memberIds: [member.id] });
    expect(res.status).toBe(201);
    projectId = res.body.project.id;
  });

  describe('text', () => {
    it('a long update (20,000 characters) is kept whole; over it is refused with a clear message', async () => {
      const long = 'a'.repeat(20000);
      const ok = await member.session.post(path(), { text: `<p>${long}</p>`, clientId: 'long-update-01' });
      expect(ok.status).toBe(201);
      expect(ok.body.update.text).toBe(`<p>${long}</p>`);
      const over = await member.session.post(path(), { text: `<p>${long}b</p>` });
      expect(over.status).toBe(400);
      expect(over.body.message).toMatch(/This update is too long \(over 20,000 characters\) — please split it into two/);
      // A huge payload of empty markup is refused before it is parsed.
      expect((await member.session.post(path(), { text: `<p>${'<b></b>'.repeat(20000)}x</p>` })).status).toBe(400);
    });

    it('formatting is cleaned; an empty update is refused', async () => {
      const res = await member.session.post(path(), { text: '<p>Bumper <strong>fitted</strong><script>x()</script></p>' });
      expect(res.status).toBe(201);
      expect(res.body.update).toMatchObject({ text: '<p>Bumper <strong>fitted</strong></p>', by: 'Ravi', mine: true, canDelete: true, files: [] });
      const empty = await member.session.post(path(), { text: '<p> </p>' });
      expect(empty.status).toBe(400);
      expect(empty.body.message).toMatch(/Write an update or add a photo or video/);
    });

    it('a double-tapped post (same clientId) saves once', async () => {
      const body = { text: 'Done', clientId: 'double-tap-0001' };
      // At the same moment: whichever saves first wins, the other finds it.
      const [a, b] = await Promise.all([member.session.post(path(), body), member.session.post(path(), body)]);
      expect([a.status, b.status]).toEqual(expect.arrayContaining([201]));
      expect([200, 201]).toContain(a.status);
      expect([200, 201]).toContain(b.status);
      expect(a.body.update.id).toBe(b.body.update.id);
      // A retry later: the same update, nothing new stored.
      const again = await member.session.post(path(), body);
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ duplicate: true, update: { id: a.body.update.id } });
      expect(await StaffProjectUpdate.countDocuments()).toBe(1);
    });

    it('lists newest first, 20 a page, with a cursor to the older ones', async () => {
      for (let i = 0; i < 22; i += 1) {
        expect((await member.session.post(path(), { text: `u${i}` })).status).toBe(201);
      }
      const first = await owner.session.get(path());
      expect(first.status).toBe(200);
      expect(first.headers['cache-control']).toMatch(/no-store/);
      expect(first.body.updates).toHaveLength(20);
      expect(first.body.updates[0].text).toBe('u21');
      expect(first.body.updates[0]).toMatchObject({ mine: false, canDelete: true, canEdit: true }); // the owner may change it
      const second = await owner.session.get(`${path()}?before=${first.body.nextBefore}`);
      expect(second.body.updates.map((u) => u.text)).toEqual(['u1', 'u0']);
      expect(second.body.nextBefore).toBeNull();
      expect((await owner.session.get(`${path()}?before=nope`)).status).toBe(400);
    });
  });

  describe('photos and videos', () => {
    it('a photo and a video attach to an update and show on it', async () => {
      const res = await member.session.upload(path(), { fields: { text: 'Before and after', clientId: 'media-0000001' }, files: [png(), mp4()] });
      expect(res.status).toBe(201);
      const { files } = res.body.update;
      expect(files.map((f) => [f.kind, f.name, f.mime])).toEqual([['image', 'photo.png', 'image/png'], ['video', 'clip.mp4', 'video/mp4']]);
      expect(files[0].url).toMatch(new RegExp(`^/api/v1/staff/tasks/projects/${projectId}/files/\\d{13}-[a-f0-9]{8}-photo\\.png$`));
      expect([...stored.keys()].every((k) => k.startsWith(`projects/${projectId}/`))).toBe(true);
      const listed = (await owner.session.get(path())).body.updates[0];
      expect(listed.files).toEqual(files);
    });

    it('a photo is served privately to members; a video redirects to a short-lived private link, never cached', async () => {
      const { files } = (await member.session.upload(path(), { files: [png(), mp4()] })).body.update;
      const photo = await owner.session.raw(files[0].url);
      expect(photo.status).toBe(200);
      expect(photo.headers['content-type']).toBe('image/png');
      expect(photo.headers['cache-control']).toBe('private, max-age=86400');
      expect(Buffer.compare(photo.body, PNG)).toBe(0);

      const video = await owner.session.raw(files[1].url);
      expect(video.status).toBe(302);
      expect(video.headers.location).toMatch(/^https:\/\/bucket\.r2\.test\/projects\/.+\.mp4\?X-Amz-Signature=sig$/);
      expect(video.headers['cache-control']).toBe('private, no-store');
      expect(signed[0]).toMatchObject({ contentType: 'video/mp4', ttlSeconds: 3600 });
      expect(signed[0].downloadAs).toBeUndefined();
      await owner.session.raw(`${files[1].url}?download=1`);
      expect(signed[1].downloadAs).toBe('clip.mp4');
    });

    it('an outsider cannot read the feed, post, or open any file — not even with the link', async () => {
      const { files } = (await member.session.upload(path(), { files: [png(), mp4()] })).body.update;
      expect((await outsider.session.get(path())).status).toBe(404);
      expect((await outsider.session.post(path(), { text: 'hi' })).status).toBe(404);
      expect((await outsider.session.upload(path(), { files: [png()] })).status).toBe(404);
      for (const f of files) expect((await outsider.session.raw(f.url)).status).toBe(404);
      expect(signed).toHaveLength(0);
      // A name outside the project's folder never resolves.
      expect((await owner.session.raw(`${BASE}/staff/tasks/projects/${projectId}/files/..%2F..%2Ftasks%2Fx.png`)).status).toBe(404);
    });

    it('refuses a wrong type, bytes that lie about their type, and a video over 25 MB', async () => {
      const exe = await member.session.upload(path(), { files: [{ buffer: Buffer.from('MZ\x90\x00'), name: 'x.exe', type: 'application/x-msdownload' }] });
      expect(exe.status).toBe(400);
      const fake = await member.session.upload(path(), { files: [{ buffer: Buffer.from('not a video at all'), name: 'clip.mp4', type: 'video/mp4' }] });
      expect(fake.status).toBe(400);
      const big = await member.session.upload(path(), { files: [mp4('long.mp4', padTo(MP4, 25 * MB + 1))] });
      expect(big.status).toBe(400);
      expect(big.body.message).toMatch(/"long\.mp4" is 25 MB — videos can be up to 25 MB/);
      expect(await StaffProjectUpdate.countDocuments()).toBe(0);
      expect(stored.size).toBe(0);
    });
  });

  describe('delete', () => {
    it('the poster, the owner or the admin deletes; another member cannot; files leave storage; repeat is fine', async () => {
      const mine = (await member.session.upload(path(), { fields: { text: 'mine' }, files: [png()] })).body.update;
      const byOwner = (await owner.session.post(path(), { text: 'owner’s' })).body.update;
      expect(stored.size).toBe(1);
      expect((await member.session.del(`${path()}/${byOwner.id}`)).status).toBe(403);
      const gone = await member.session.del(`${path()}/${mine.id}`);
      expect(gone.status).toBe(200);
      expect(gone.body.update).toMatchObject({ deleted: true, text: '', files: [], canDelete: false });
      expect(stored.size).toBe(0);
      expect((await owner.session.raw(mine.files[0].url)).status).toBe(404);
      // The words stay in the record.
      expect((await StaffProjectUpdate.findById(mine.id).lean()).text).toBe('mine');
      expect((await member.session.del(`${path()}/${mine.id}`)).status).toBe(200);
      expect((await admin.session.del(`${path()}/${byOwner.id}`)).status).toBe(200);
      expect((await outsider.session.del(`${path()}/${byOwner.id}`)).status).toBe(404);
    });

    it('an archived project takes no new updates', async () => {
      await StaffProject.updateOne({ _id: projectId }, { archivedAt: new Date() });
      // Archived projects are hidden from members, so the post finds nothing.
      expect([404, 409]).toContain((await owner.session.post(path(), { text: 'late' })).status);
      expect(await StaffProjectUpdate.countDocuments()).toBe(0);
    });
  });

  describe('direct uploads (browser → storage, keys posted)', () => {
    const targets = (who, files) => who.session.post(`${path()}/uploads`, { files });
    /** What the browser does with a target: PUT the bytes. */
    const put = (target, buffer, reportSize) => {
      stored.set(target.key, buffer);
      if (reportSize) fakeSize.set(target.key, reportSize);
    };

    it('two phone videos (2.3 MB + 3.2 MB) post as one small JSON request', async () => {
      const t = await targets(member, [
        { name: 'Left Headlight.mp4', type: 'video/mp4', size: Math.round(2.3 * MB) },
        { name: 'Right Headlight.mp4', type: 'video/mp4', size: Math.round(3.2 * MB) },
      ]);
      expect(t.status).toBe(200);
      expect(t.headers['cache-control']).toMatch(/no-store/);
      expect(t.body.uploads).toHaveLength(2);
      for (const u of t.body.uploads) {
        expect(u.key).toMatch(new RegExp(`^projects/${projectId}/\\d{13}-[a-f0-9]{8}-[\\w\\- .]+\\.mp4$`));
        expect(u.uploadUrl).toBe(`https://r2.test/put/${u.key}`);
      }
      // Signed for the exact size: storage refuses any bigger body.
      expect(presigned.map((x) => [x.contentLength, x.contentType, x.scope])).toEqual([
        [Math.round(2.3 * MB), 'video/mp4', 'private'], [Math.round(3.2 * MB), 'video/mp4', 'private'],
      ]);
      t.body.uploads.forEach((u, i) => put(u, MP4, [Math.round(2.3 * MB), Math.round(3.2 * MB)][i]));

      const res = await member.session.post(path(), {
        text: 'Delivered to SS Detailing Studio', clientId: 'direct-00000001', uploads: t.body.uploads.map((u) => u.key),
      });
      expect(res.status).toBe(201);
      expect(res.body.update.files.map((f) => [f.kind, f.name, f.size])).toEqual([
        ['video', 'Left Headlight.mp4', Math.round(2.3 * MB)], ['video', 'Right Headlight.mp4', Math.round(3.2 * MB)],
      ]);
      // Served by the same access-checked route as before.
      const play = await owner.session.raw(res.body.update.files[0].url);
      expect(play.status).toBe(302);
      expect((await outsider.session.raw(res.body.update.files[0].url)).status).toBe(404);
      // A retry of the same post saves nothing new and keeps the files.
      const again = await member.session.post(path(), {
        text: 'Delivered to SS Detailing Studio', clientId: 'direct-00000001', uploads: t.body.uploads.map((u) => u.key),
      });
      expect(again.status).toBe(200);
      expect(await StaffProjectUpdate.countDocuments()).toBe(1);
      expect(stored.size).toBe(2);
    });

    it('a video over 25 MB is refused up front with a clear message, and again if storage holds a bigger one', async () => {
      const over = await targets(member, [{ name: 'walkround.mp4', type: 'video/mp4', size: 25 * MB + 1 }]);
      expect(over.status).toBe(400);
      expect(over.body.message).toBe('"walkround.mp4" is 25 MB — videos can be up to 25 MB. Send a shorter clip.');
      const exact = await targets(member, [{ name: 'ok.mp4', type: 'video/mp4', size: 25 * MB }]);
      expect(exact.status).toBe(200);
      const photo = await targets(member, [{ name: 'big.png', type: 'image/png', size: 10 * MB + 1 }]);
      expect(photo.status).toBe(400);
      expect(photo.body.message).toMatch(/photos and documents can be up to 10 MB/);

      // Storage says the object is bigger than asked for: refused and removed.
      const [u] = exact.body.uploads;
      put(u, MP4, 25 * MB + 1);
      const res = await member.session.post(path(), { uploads: [u.key] });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/videos can be up to 25 MB/);
      expect(stored.has(u.key)).toBe(false);
      expect(await StaffProjectUpdate.countDocuments()).toBe(0);
    });

    it('refuses a wrong type, bytes that lie, a missing upload, and keys it did not mint', async () => {
      expect((await targets(member, [{ name: 'x.exe', type: 'application/x-msdownload', size: 10 }])).status).toBe(400);
      const [u] = (await targets(member, [{ name: 'clip.mp4', type: 'video/mp4', size: 18 }])).body.uploads;
      // Never uploaded.
      expect((await member.session.post(path(), { uploads: [u.key] })).status).toBe(400);
      // Uploaded, but not a video.
      put(u, Buffer.from('not a video at all'));
      const fake = await member.session.post(path(), { uploads: [u.key] });
      expect(fake.status).toBe(400);
      expect(fake.body.message).toMatch(/does not look like a real MP4/);
      expect(stored.has(u.key)).toBe(false);
      // Outside this project's folder, or a path trick.
      for (const key of ['tasks/abc/1700000000000-abcdef12-x.png', `projects/${projectId}/../x/1700000000000-abcdef12-x.png`, `projects/${projectId}/x.png`]) {
        expect((await member.session.post(path(), { uploads: [key] })).status).toBe(400);
      }
      expect(await StaffProjectUpdate.countDocuments()).toBe(0);
    });

    it('a file already on someone else’s update cannot be claimed (or deleted) through a new post', async () => {
      const [u] = (await targets(owner, [{ name: 'photo.png', type: 'image/png', size: PNG.length }])).body.uploads;
      put(u, PNG);
      expect((await owner.session.post(path(), { uploads: [u.key] })).status).toBe(201);
      const steal = await member.session.post(path(), { text: 'mine now', uploads: [u.key] });
      expect(steal.status).toBe(400);
      expect(stored.has(u.key)).toBe(true);
      expect(await StaffProjectUpdate.countDocuments()).toBe(1);
    });

    it('an outsider cannot get upload links; an archived project gives none', async () => {
      expect((await targets(outsider, [{ name: 'a.png', type: 'image/png', size: 10 }])).status).toBe(404);
      await StaffProject.updateOne({ _id: projectId }, { archivedAt: new Date() });
      expect([404, 409]).toContain((await targets(owner, [{ name: 'a.png', type: 'image/png', size: 10 }])).status);
      expect(presigned).toHaveLength(0);
    });
  });

  describe('edit', () => {
    const postWithPhotos = async (who, text) => {
      const t = await who.session.post(`${path()}/uploads`, { files: [
        { name: 'a.png', type: 'image/png', size: PNG.length }, { name: 'b.png', type: 'image/png', size: PNG.length },
      ] });
      t.body.uploads.forEach((u) => stored.set(u.key, PNG));
      const res = await who.session.post(path(), { text, uploads: t.body.uploads.map((u) => u.key) });
      expect(res.status).toBe(201);
      return res.body.update;
    };

    it('the poster changes the words and the files; it shows as edited and keeps the earlier version', async () => {
      const u = await postWithPhotos(member, 'Left headlight broken');
      expect(u).toMatchObject({ rev: 0, edited: false, canEdit: true });
      const [keep, drop] = u.files;
      const [added] = (await member.session.post(`${path()}/uploads`, { files: [{ name: 'clip.mp4', type: 'video/mp4', size: MP4.length }] })).body.uploads;
      stored.set(added.key, MP4);

      const res = await member.session.patch(`${path()}/${u.id}`, {
        rev: 0, text: '<p>Left headlight broken — <strong>return started</strong></p>', keep: [keep.fileName], uploads: [added.key],
      });
      expect(res.status).toBe(200);
      expect(res.body.update).toMatchObject({
        rev: 1, edited: true, editedBy: 'Ravi', text: '<p>Left headlight broken — <strong>return started</strong></p>',
      });
      expect(res.body.update.files.map((f) => f.name)).toEqual(['a.png', 'clip.mp4']);
      // The file taken off is gone from storage; the others stay.
      expect(stored.has(`projects/${projectId}/${drop.fileName}`)).toBe(false);
      expect(stored.has(`projects/${projectId}/${keep.fileName}`)).toBe(true);
      expect((await owner.session.raw(drop.url)).status).toBe(404);

      const h = await member.session.get(`${path()}/${u.id}/history`);
      expect(h.status).toBe(200);
      expect(h.body.history).toEqual([expect.objectContaining({ by: 'Ravi', text: 'Left headlight broken', files: ['a.png', 'b.png'] })]);
      // Search sees the new words, not the formatting.
      expect((await owner.session.get(`${path()}?q=return started`)).body.updates).toHaveLength(1);
      expect((await owner.session.get(`${path()}?q=strong`)).body.updates).toHaveLength(0);
    });

    it('authors edit their own; the owner, a head of the team and the admin edit anyone’s; others cannot', async () => {
      // A plain member cannot change the owner's update…
      const owners = (await owner.session.post(path(), { text: 'owner’s' })).body.update;
      const denied = await member.session.patch(`${path()}/${owners.id}`, { rev: 0, text: 'hijack' });
      expect(denied.status).toBe(403);
      expect((await member.session.del(`${path()}/${owners.id}`)).status).toBe(403);
      expect((await member.session.get(path())).body.updates[0]).toMatchObject({ canEdit: false, canDelete: false });
      // …but changes their own.
      const u = (await member.session.post(path(), { text: 'v0' })).body.update;
      expect((await outsider.session.patch(`${path()}/${u.id}`, { rev: 0, text: 'hijack' })).status).toBe(404);
      let rev = 0;
      for (const who of [owner, head, admin]) {
        const res = await who.session.patch(`${path()}/${u.id}`, { rev, text: `by ${who.user.name}` });
        expect(res.status).toBe(200);
        rev = res.body.update.rev;
      }
      expect(rev).toBe(3);
      // What each sees on the feed.
      expect((await head.session.get(path())).body.updates[0]).toMatchObject({ canEdit: true, canDelete: true, mine: false });
      expect((await member.session.get(path())).body.updates[0]).toMatchObject({ canEdit: true, mine: true });
      // A head may also delete it.
      expect((await head.session.del(`${path()}/${u.id}`)).status).toBe(200);
    });

    it('a stale edit is refused (409), not silently overwritten; empty and deleted are refused', async () => {
      const u = (await member.session.post(path(), { text: 'v0' })).body.update;
      expect((await member.session.patch(`${path()}/${u.id}`, { rev: 0, text: 'v1' })).status).toBe(200);
      const stale = await owner.session.patch(`${path()}/${u.id}`, { rev: 0, text: 'from an old screen' });
      expect(stale.status).toBe(409);
      expect((await StaffProjectUpdate.findById(u.id).lean()).text).toBe('v1');
      expect((await member.session.patch(`${path()}/${u.id}`, { rev: 1, text: '<p> </p>' })).status).toBe(400);
      expect((await member.session.patch(`${path()}/${u.id}`, { text: 'no rev' })).status).toBe(400);
      await member.session.del(`${path()}/${u.id}`);
      expect((await member.session.patch(`${path()}/${u.id}`, { rev: 1, text: 'back' })).status).toBe(409);
    });

    it('another member cannot see an update’s history', async () => {
      const u = (await owner.session.post(path(), { text: 'v0' })).body.update;
      expect((await member.session.get(`${path()}/${u.id}/history`)).status).toBe(403);
      expect((await outsider.session.get(`${path()}/${u.id}/history`)).status).toBe(404);
    });
  });

  describe('toolbar: search, filters, sort', () => {
    beforeEach(async () => {
      await member.session.post(path(), { text: '<p>GR <em>headlights</em> for Toyota Hilux × 1</p>' });
      const [u] = (await owner.session.post(`${path()}/uploads`, { files: [{ name: 'box.png', type: 'image/png', size: PNG.length }] })).body.uploads;
      stored.set(u.key, PNG);
      await owner.session.post(path(), { text: 'BMC CDA delivered', uploads: [u.key] });
      await member.session.post(path(), { text: 'Towing mirrors (1+1) packed' });
    });
    const texts = (res) => res.body.updates.map((u) => u.text);

    it('searches the words, case-insensitive, with regex characters taken literally', async () => {
      expect(texts(await owner.session.get(`${path()}?q=HILUX`))).toEqual(['<p>GR <em>headlights</em> for Toyota Hilux × 1</p>']);
      expect(texts(await owner.session.get(`${path()}?q=${encodeURIComponent('(1+1)')}`))).toEqual(['Towing mirrors (1+1) packed']);
      expect(texts(await owner.session.get(`${path()}?q=${encodeURIComponent('.*')}`))).toEqual([]);
      expect((await owner.session.get(`${path()}?q=${'x'.repeat(101)}`)).status).toBe(400);
    });

    it('filters by author, by having photos or videos, and by date (IST days)', async () => {
      expect(texts(await member.session.get(`${path()}?author=me`))).toEqual(['Towing mirrors (1+1) packed', '<p>GR <em>headlights</em> for Toyota Hilux × 1</p>']);
      expect(texts(await member.session.get(`${path()}?author=${owner.id}`))).toEqual(['BMC CDA delivered']);
      expect(texts(await member.session.get(`${path()}?media=1`))).toEqual(['BMC CDA delivered']);
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      expect((await member.session.get(`${path()}?from=${today}&to=${today}`)).body.updates).toHaveLength(3);
      expect((await member.session.get(`${path()}?to=2020-01-01`)).body.updates).toHaveLength(0);
      expect((await member.session.get(`${path()}?from=2026-02-30`)).status).toBe(400);
      expect((await member.session.get(`${path()}?author=nope`)).status).toBe(400);
      const authors = await member.session.get(`${path()}/authors`);
      expect(authors.body.authors.map((a) => [a.name, a.count, a.me])).toEqual([['Ravi', 2, true], ['Nevin', 1, false]]);
      expect((await outsider.session.get(`${path()}/authors`)).status).toBe(404);
    });

    it('a deleted update stays as a placeholder in the timeline but drops out of filtered views', async () => {
      const first = (await member.session.get(path())).body.updates[0];
      await member.session.del(`${path()}/${first.id}`);
      expect((await member.session.get(path())).body.updates[0]).toMatchObject({ id: first.id, deleted: true });
      expect((await member.session.get(`${path()}?author=me`)).body.updates).toHaveLength(1);
    });

    it('sorts oldest first with its own cursor, never skip', async () => {
      for (let i = 0; i < 20; i += 1) await member.session.post(path(), { text: `n${i}` });
      const a = await member.session.get(`${path()}?sort=oldest`);
      expect(texts(a)[0]).toBe('<p>GR <em>headlights</em> for Toyota Hilux × 1</p>');
      expect(a.body.updates).toHaveLength(20);
      expect(a.body.nextBefore).toBeNull();
      const b = await member.session.get(`${path()}?sort=oldest&cursor=${a.body.nextCursor}`);
      expect(texts(b)).toEqual(['n17', 'n18', 'n19']);
      expect(b.body.nextCursor).toBeNull();
      // Newest first is the default, and its cursor pages the other way.
      const n = await member.session.get(path());
      expect(texts(n)[0]).toBe('n19');
      const n2 = await member.session.get(`${path()}?cursor=${n.body.nextCursor}`);
      expect(texts(n2)[2]).toBe('<p>GR <em>headlights</em> for Toyota Hilux × 1</p>');
      expect((await member.session.get(`${path()}?sort=sideways`)).status).toBe(400);
    });
  });

  describe('videos on tasks', () => {
    let taskId;
    beforeEach(async () => {
      const res = await owner.session.post('/staff/tasks', { dueOn: DUE, title: 'Fit roof rack', assigneeId: member.id });
      expect(res.status).toBe(201);
      taskId = res.body.task.id;
    });

    it('a comment and the task itself take a video; members get a private link, outsiders 404', async () => {
      const c = await member.session.upload(`/staff/tasks/${taskId}/comments`, { fields: { text: 'Done, see video' }, files: [mp4()] });
      expect(c.status).toBe(201);
      expect(c.body.comment.files[0]).toMatchObject({ kind: 'video', mime: 'video/mp4', name: 'clip.mp4' });
      const t = await member.session.upload(`/staff/tasks/${taskId}/files`, { files: [mp4('walkround.mp4')] });
      expect(t.status).toBe(200);
      const file = t.body.task.files.find((f) => f.name === 'walkround.mp4');
      expect(file.kind).toBe('video');
      const play = await owner.session.raw(c.body.comment.files[0].url);
      expect(play.status).toBe(302);
      expect(play.headers.location).toMatch(new RegExp(`tasks/${taskId}/.+\\.mp4`));
      expect((await outsider.session.raw(file.url)).status).toBe(404);
    });

    it('a long comment (20,000 characters) is kept', async () => {
      const long = 'b'.repeat(20000);
      const res = await member.session.post(`/staff/tasks/${taskId}/comments`, { text: long });
      expect(res.status).toBe(201);
      expect(res.body.comment.text.length).toBeGreaterThanOrEqual(20000);
    });
  });
});
