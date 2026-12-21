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
const { default: ChatMessage } = await import('../models/ChatMessage.js');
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

/**
 * Browser → storage uploads for task comments, task files and team chat
 * (services/directFileUpload.js). The website reaches the API through a proxy
 * that refuses request bodies over ~4.5 MB, so files are uploaded straight to
 * the private bucket and only their keys are posted.
 *
 * What must hold:
 *   - a big video (well over 4.5 MB) posts on a comment, the task and a chat message
 *   - the link is signed for the exact size; over the cap is refused with a clear message
 *   - bytes that lie, a missing upload, a key outside this task's / chat's folder,
 *     an old key, or a file already on another comment/message are refused
 *     (and someone else's file is never deleted)
 *   - only people who can see the task / conversation get upload links
 *   - a retried send (same clientId, same keys) saves once and keeps the files
 */
describe('Direct uploads: task comments, task files, team chat', () => {
  const savedProvider = process.env.STORAGE_PROVIDER;
  beforeAll(async () => {
    process.env.STORAGE_PROVIDER = 'r2';
    await dbHandler.connect();
    await StaffTask.init(); await StaffTaskComment.init();
    await ChatMessage.init();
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

  /** What the browser does with a target: PUT the bytes. */
  const put = (target, buffer, reportSize) => {
    stored.set(target.key, buffer);
    if (reportSize) fakeSize.set(target.key, reportSize);
  };

  let owner, member, outsider;
  beforeEach(async () => {
    owner = await makeUser('Nevin', 'staff', { team: 'operations', isHead: true, active: true });
    member = await makeUser('Ravi', 'staff', { team: 'operations', isHead: false, active: true });
    outsider = await makeUser('Bala', 'staff', { team: 'sales', isHead: false, active: true });
  });

  describe('task comments and task files', () => {
    let taskId;
    const targets = (who, files) => who.session.post(`/staff/tasks/${taskId}/uploads`, { files });
    beforeEach(async () => {
      const res = await owner.session.post('/staff/tasks', { dueOn: DUE, title: 'Fit headlights', assigneeId: member.id });
      expect(res.status).toBe(201);
      taskId = res.body.task.id;
    });

    it('a 30 MB video posts on a comment as JSON keys; members play it, outsiders cannot', async () => {
      const t = await targets(member, [{ name: 'walkround.mp4', type: 'video/mp4', size: 30 * MB }]);
      expect(t.status).toBe(200);
      const [u] = t.body.uploads;
      expect(u.key).toMatch(new RegExp(`^tasks/${taskId}/\\d{13}-[a-f0-9]{8}-walkround\\.mp4$`));
      expect(presigned[0]).toMatchObject({ contentLength: 30 * MB, contentType: 'video/mp4', scope: 'private' });
      put(u, MP4, 30 * MB);
      const c = await member.session.post(`/staff/tasks/${taskId}/comments`, { text: 'Done, see video', clientId: 'cmt-direct-0001', uploads: [u.key] });
      expect(c.status).toBe(201);
      expect(c.body.comment.files[0]).toMatchObject({ kind: 'video', name: 'walkround.mp4', size: 30 * MB });
      expect((await owner.session.raw(c.body.comment.files[0].url)).status).toBe(302);
      expect((await outsider.session.raw(c.body.comment.files[0].url)).status).toBe(404);
      // The same send again: one comment, file kept.
      const again = await member.session.post(`/staff/tasks/${taskId}/comments`, { text: 'Done, see video', clientId: 'cmt-direct-0001', uploads: [u.key] });
      expect(again.status).toBe(200);
      expect(await StaffTaskComment.countDocuments()).toBe(1);
      expect(stored.has(u.key)).toBe(true);
    });

    it('task files take uploaded keys too', async () => {
      const [u] = (await targets(member, [{ name: 'bill.png', type: 'image/png', size: PNG.length }])).body.uploads;
      put(u, PNG);
      const res = await member.session.post(`/staff/tasks/${taskId}/files`, { uploads: [u.key] });
      expect(res.status).toBe(200);
      expect(res.body.task.files.map((f) => f.name)).toContain('bill.png');
      expect((await member.session.post(`/staff/tasks/${taskId}/files`, {})).status).toBe(400);
    });

    it('over the cap is refused up front with a clear message, and again if storage holds more', async () => {
      const over = await targets(member, [{ name: 'long.mp4', type: 'video/mp4', size: 40 * MB + 1 }]);
      expect(over.status).toBe(400);
      expect(over.body.message).toMatch(/"long\.mp4" is 40 MB — videos can be up to 40 MB/);
      const [u] = (await targets(member, [{ name: 'ok.mp4', type: 'video/mp4', size: 10 * MB }])).body.uploads;
      put(u, MP4, 40 * MB + 1);
      const res = await member.session.post(`/staff/tasks/${taskId}/comments`, { uploads: [u.key] });
      expect(res.status).toBe(400);
      expect(stored.has(u.key)).toBe(false);
      expect(await StaffTaskComment.countDocuments()).toBe(0);
    });

    it('refuses lying bytes, a missing upload, foreign or old keys, and someone else’s file', async () => {
      const [fake] = (await targets(member, [{ name: 'clip.mp4', type: 'video/mp4', size: 20 }])).body.uploads;
      expect((await member.session.post(`/staff/tasks/${taskId}/comments`, { uploads: [fake.key] })).status).toBe(400); // never uploaded
      put(fake, Buffer.from('not a video at all!!'));
      const lie = await member.session.post(`/staff/tasks/${taskId}/comments`, { uploads: [fake.key] });
      expect(lie.status).toBe(400);
      expect(lie.body.message).toMatch(/does not look like a real MP4/);
      for (const key of [`projects/${taskId}/${Date.now()}-abcdef12-x.png`, `tasks/${taskId}/1700000000000-abcdef12-x.png`]) {
        expect((await member.session.post(`/staff/tasks/${taskId}/comments`, { uploads: [key] })).status).toBe(400);
      }
      // The owner's photo on a comment cannot be re-used (and so never deleted) through another post.
      const [photo] = (await targets(owner, [{ name: 'p.png', type: 'image/png', size: PNG.length }])).body.uploads;
      put(photo, PNG);
      expect((await owner.session.post(`/staff/tasks/${taskId}/comments`, { uploads: [photo.key] })).status).toBe(201);
      expect((await member.session.post(`/staff/tasks/${taskId}/files`, { uploads: [photo.key] })).status).toBe(400);
      expect(stored.has(photo.key)).toBe(true);
    });

    it('an outsider gets no upload links', async () => {
      expect((await targets(outsider, [{ name: 'a.png', type: 'image/png', size: 10 }])).status).toBe(404);
      expect(presigned).toHaveLength(0);
    });
  });

  describe('team chat', () => {
    let dm;
    const targets = (who, files) => who.session.post(`/chat/channels/${dm}/uploads`, { files });
    beforeEach(async () => {
      const res = await owner.session.post('/chat/dm', { userId: member.id });
      expect([200, 201]).toContain(res.status);
      dm = res.body.channel.id;
    });

    it('two phone videos (2.3 MB + 3.2 MB) send as one small JSON message; the other person plays them', async () => {
      const t = await targets(member, [
        { name: 'Left.mp4', type: 'video/mp4', size: Math.round(2.3 * MB) },
        { name: 'Right.mp4', type: 'video/mp4', size: Math.round(3.2 * MB) },
      ]);
      expect(t.status).toBe(200);
      t.body.uploads.forEach((u, i) => {
        expect(u.key).toMatch(new RegExp(`^chat/${dm}/\\d{13}-[a-f0-9]{8}-(Left|Right)\\.mp4$`));
        put(u, MP4, [Math.round(2.3 * MB), Math.round(3.2 * MB)][i]);
      });
      const body = { text: 'Delivered', clientId: 'chat-direct-0001', uploads: t.body.uploads.map((u) => u.key) };
      const res = await member.session.post(`/chat/channels/${dm}/messages`, body);
      expect(res.status).toBe(201);
      const files = res.body.message.attachments;
      expect(files.map((f) => [f.kind, f.name, f.size])).toEqual([
        ['video', 'Left.mp4', Math.round(2.3 * MB)], ['video', 'Right.mp4', Math.round(3.2 * MB)],
      ]);
      expect(files[0].url).toMatch(new RegExp(`^/api/v1/chat/channels/${dm}/files/`));
      expect((await owner.session.raw(files[0].url)).status).toBe(302);
      // A retry: one message, files kept.
      expect((await member.session.post(`/chat/channels/${dm}/messages`, body)).status).toBe(200);
      expect(await ChatMessage.countDocuments({ channel: dm, kind: 'user' })).toBe(1);
      expect(stored.size).toBe(2);
    });

    it('refuses over the cap, foreign keys and a file already in a message', async () => {
      const over = await targets(member, [{ name: 'long.mp4', type: 'video/mp4', size: 40 * MB + 1 }]);
      expect(over.status).toBe(400);
      expect(over.body.message).toMatch(/videos can be up to 40 MB/);
      expect((await member.session.post(`/chat/channels/${dm}/messages`, { uploads: [`chat/other/${Date.now()}-abcdef12-x.png`] })).status).toBe(400);
      const [p] = (await targets(owner, [{ name: 'p.png', type: 'image/png', size: PNG.length }])).body.uploads;
      put(p, PNG);
      expect((await owner.session.post(`/chat/channels/${dm}/messages`, { uploads: [p.key] })).status).toBe(201);
      expect((await member.session.post(`/chat/channels/${dm}/messages`, { uploads: [p.key] })).status).toBe(400);
      expect(stored.has(p.key)).toBe(true);
    });

    describe('any type of file', () => {
      const HTML = Buffer.from('<!doctype html><script>alert(document.cookie)</script>');
      const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
      /** Share one file the way the website does; returns its attachment. */
      const share = async (name, type, buffer) => {
        const t = await targets(member, [{ name, type, size: buffer.length }]);
        expect(t.status).toBe(200);
        put(t.body.uploads[0], buffer);
        const res = await member.session.post(`/chat/channels/${dm}/messages`, { uploads: [t.body.uploads[0].key] });
        expect(res.status).toBe(201);
        return res.body.message.attachments[0];
      };
      const expectDownloadOnly = async (a) => {
        for (const url of [a.url, `${a.url}?download=1`]) {
          const res = await owner.session.raw(url);
          expect(res.status).toBe(200);
          expect(res.headers['content-type']).toBe('application/octet-stream');
          expect(res.headers['content-disposition']).toMatch(/^attachment; /);
          expect(res.headers['x-content-type-options']).toBe('nosniff');
          expect(res.headers['content-security-policy']).toMatch(/default-src 'none'; sandbox/);
        }
      };

      it.each([
        ['gift-card-gmail.html', 'text/html', HTML, 'gift-card-gmail.html'],
        ['logo.svg', 'image/svg+xml', SVG, 'logo.svg'],
        ['page.html', 'text/plain', HTML, 'page.html'], // the label hides what it is
        ['page.html', '', HTML, 'page.html'],
        ['app.js', 'text/javascript', Buffer.from('alert(1)'), 'app.js'],
        ['site.zip', 'application/zip', Buffer.from('504b0304', 'hex'), 'site.zip'],
        ['RVChats.apk', 'application/vnd.android.package-archive', Buffer.from('504b0304', 'hex'), 'RVChats.apk'],
        ['README', '', Buffer.from('hello'), 'README'],
        ['.env', '', Buffer.from('A=1'), 'file.env'],
        ['invoice.pdf.exe', 'application/pdf', Buffer.from('MZ'), 'invoice.pdf.exe'],
        ['../../\u202Egnp.<b>x</b>.h!t?ml', 'text/html', HTML, 'b.html'],
      ])('%s (%s) is a download, never shown', async (name, type, buffer, saved) => {
        const a = await share(name, type, buffer);
        expect(a).toMatchObject({ kind: 'file', name: saved, mime: 'application/octet-stream' });
        await expectDownloadOnly(a);
      });

      it('a web page labelled or named as a photo or PDF is not shown as one', async () => {
        for (const [name, type] of [['photo.png', 'image/png'], ['bill.pdf', 'application/pdf'], ['x.html', 'image/png']]) {
          const a = await share(name, type, HTML);
          expect(a).toMatchObject({ kind: 'file', mime: 'application/octet-stream' });
          await expectDownloadOnly(a);
        }
      });

      it('photos, PDFs, videos and CSVs keep their type and preview', async () => {
        const photo = await share('IMG.JPEG', 'image/jpeg', Buffer.from('ffd8ffe000104a46', 'hex'));
        expect(photo).toMatchObject({ kind: 'image', mime: 'image/jpeg', name: 'IMG.jpg' });
        const pdf = await share('bill.pdf', '', Buffer.from('%PDF-1.7 x')); // no label: the name says it, the bytes prove it
        expect(pdf).toMatchObject({ kind: 'file', mime: 'application/pdf' });
        for (const [a, mime] of [[photo, 'image/jpeg'], [pdf, 'application/pdf']]) {
          const res = await owner.session.raw(a.url);
          expect(res.headers['content-type']).toBe(mime);
          expect(res.headers['content-disposition']).toMatch(/^inline; /);
        }
        expect(await share('clip.mp4', 'video/mp4', MP4)).toMatchObject({ kind: 'video' });
        expect(await share('list.csv', 'application/vnd.ms-excel', Buffer.from('a,b'))).toMatchObject({ mime: 'text/csv', name: 'list.csv' });
      });

      it('a very long name is shortened but keeps its extension', async () => {
        const a = await share(`${'n'.repeat(240)}.sketchplugin`, '', Buffer.from('x'));
        expect(a.name).toMatch(/^n{70,80}\.sketchplugin$/);
        await expectDownloadOnly(a);
      });

      it('too big is refused with the limit; a fake video does not get the video limit', async () => {
        const over = await targets(member, [{ name: 'backup.zip', type: 'application/zip', size: 10 * MB + 1 }]);
        expect(over.status).toBe(400);
        expect(over.body.message).toMatch(/"backup.zip" is 10 MB — .*up to 10 MB/);
        const [u] = (await targets(member, [{ name: 'clip.mp4', type: 'video/mp4', size: 20 * MB }])).body.uploads;
        put(u, HTML, 20 * MB);
        expect((await member.session.post(`/chat/channels/${dm}/messages`, { uploads: [u.key] })).status).toBe(400);
        expect(stored.has(u.key)).toBe(false);
      });

      it('only people in the conversation can download it, and tasks still take the known types only', async () => {
        const a = await share('site.zip', 'application/zip', Buffer.from('504b0304', 'hex'));
        expect((await outsider.session.raw(a.url)).status).toBe(404);
        const task = await owner.session.post('/staff/tasks', { dueOn: DUE, title: 'Fit headlights', assigneeId: member.id });
        const res = await member.session.post(`/staff/tasks/${task.body.task.id}/uploads`, { files: [{ name: 'a.html', type: 'text/html', size: 9 }] });
        expect(res.status).toBe(400);
      });
    });

    it('someone outside the conversation gets no upload links', async () => {
      expect([403, 404]).toContain((await targets(outsider, [{ name: 'a.png', type: 'image/png', size: 10 }])).status);
      expect(presigned).toHaveLength(0);
    });
  });
});
