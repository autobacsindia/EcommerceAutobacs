/**
 * HR announcements (services/hr/announcements.js, routes/hr/announcements.js).
 *
 * What must hold:
 *   - only HR/admin create, edit, archive and read the seen report (403 otherwise, never 200)
 *   - targeting is decided on the SERVER: a staff member only lists / opens /
 *     marks / downloads posts aimed at them (everyone, their team, or them by
 *     name); anything else is the same 404 as a missing post
 *   - publishing queues ONE fan-out job; running it (or a retry, or a duplicate)
 *     records ONE notification per person; an edit or archive/restore pushes nothing
 *   - seen: opening marks seen once (first time kept), unread count drops, HR
 *     sees seen count + who has not seen it
 *   - staff list: pinned first, then newest; keyset cursor walks every post once
 *   - attachments: private bucket only, bytes checked, presigned URL after the access check
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

const jobs = [];
const mockQueue = { add: (name, data, opts) => { jobs.push({ name, data, opts }); return Promise.resolve({}); } };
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

const bucket = new Map();
const putPrivateAsset = async ({ buffer, folder, basename }) => {
  const key = `${folder}/${basename}`;
  bucket.set(key, buffer);
  return { publicId: key, provider: 'r2', bytes: buffer.length, resourceType: 'raw', url: '' };
};
const deletePrivateAsset = async ({ publicId }) => bucket.delete(publicId);
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({
  putPrivateAsset, deletePrivateAsset, readPrivateAsset: async () => Buffer.alloc(0), resourceTypeFor: () => 'raw',
  default: { putPrivateAsset, deletePrivateAsset },
}));
const r2PrivateUrl = async (opts) => `https://private.example.test/${opts.key}?X-Amz-Expires=${opts.ttlSeconds}`;
jest.unstable_mockModule('../services/storage/privateAssetUrl.js', () => ({
  r2PrivateUrl, providerOf: () => 'r2', default: { r2PrivateUrl, providerOf: () => 'r2' },
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { default: HrNotification } = await import('../models/hr/HrNotification.js');
const { default: HrAnnouncement } = await import('../models/hr/HrAnnouncement.js');
const { default: HrAnnouncementSeen } = await import('../models/hr/HrAnnouncementSeen.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const ann = await import('../services/hr/announcements.js');

const PW = 'SecurePass123!';
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 0x20)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]);
const BASE = '/api/v1/hr';
let n = 0;

async function signIn(email) {
  const agent = request.agent(server);
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  expect(res.status).toBe(200);
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  const csrf = x ? x.split(';')[0].split('=')[1] : '';
  return {
    get: (u) => agent.get(u),
    post: (u) => agent.post(u).set('X-XSRF-TOKEN', csrf),
    patch: (u) => agent.patch(u).set('X-XSRF-TOKEN', csrf),
  };
}
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, agent: await signIn(email), id: String(user._id) };
};
const team = (t, x = {}) => ({ team: t, active: true, ...x });
const fanOutQueued = async () => {
  const mine = jobs.filter((j) => j.name === ann.ANNOUNCEMENT_FANOUT_JOB);
  for (const j of mine) await ann.fanOutAnnouncement(j.data.id); // eslint-disable-line no-await-in-loop
  return mine;
};

describe('HR announcements', () => {
  const prevProvider = process.env.STORAGE_PROVIDER;
  let hr; let alice; let bob; let carol; let outsider; let aliceP; let bobP; let carolP;

  beforeAll(async () => {
    await dbHandler.connect();
    await Promise.all((await loadHrModels()).map((M) => M.init()));
  });
  afterAll(async () => {
    if (prevProvider === undefined) delete process.env.STORAGE_PROVIDER; else process.env.STORAGE_PROVIDER = prevProvider;
    await new Promise((resolve) => { server.close(resolve); });
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  beforeEach(async () => {
    process.env.STORAGE_PROVIDER = 'r2';
    const cols = await mongoose.connection.db.collections();
    await Promise.all(cols.map((c) => c.deleteMany({})));
    jobs.length = 0;
    bucket.clear();
    hr = await makeUser('Hema HR', 'staff', team('hr'));
    alice = await makeUser('Alice', 'staff', team('sales'));
    bob = await makeUser('Bob', 'staff', team('sales'));
    carol = await makeUser('Carol', 'staff', team('accounts'));
    outsider = await makeUser('No Profile', 'staff', team('sales'));
    const mk = async (who, name) => {
      const r = await hr.agent.post(`${BASE}/employees`).send({ name, user: who.id });
      expect(r.status).toBe(201);
      return r.body.employee;
    };
    aliceP = await mk(alice, 'Alice');
    bobP = await mk(bob, 'Bob');
    carolP = await mk(carol, 'Carol');
  });

  const post = (body, who = hr) => who.agent.post(`${BASE}/announcements`).send(body);
  const titles = (res) => res.body.items.map((i) => i.title);

  test('only HR / admin may manage; staff get 403 (never 200), no login 401', async () => {
    const res = await post({ title: 'x', body: 'y', audience: { mode: 'all' } }, alice);
    expect(res.status).toBe(403);
    expect((await alice.agent.get(`${BASE}/announcements`)).status).toBe(403);
    expect((await request(server).get(`${BASE}/me/announcements`)).status).toBe(401);
    const a = (await post({ title: 'T', body: 'B', audience: { mode: 'all' } })).body.announcement;
    expect((await alice.agent.patch(`${BASE}/announcements/${a.id}`).send({ title: 'hacked' })).status).toBe(403);
    expect((await alice.agent.post(`${BASE}/announcements/${a.id}/archive`)).status).toBe(403);
    expect((await alice.agent.get(`${BASE}/announcements/${a.id}/seen`)).status).toBe(403);
    expect((await HrAnnouncement.findById(a.id).lean()).title).toBe('T');
  });

  test('input is validated', async () => {
    expect((await post({ title: '', body: 'b', audience: { mode: 'all' } })).status).toBe(400);
    expect((await post({ title: 't', body: '', audience: { mode: 'all' } })).status).toBe(400);
    expect((await post({ title: 't', body: 'b' })).status).toBe(400);
    expect((await post({ title: 't', body: 'b', audience: { mode: 'teams', teams: [] } })).status).toBe(400);
    expect((await post({ title: 't', body: 'b', audience: { mode: 'teams', teams: ['pirates'] } })).status).toBe(400);
    expect((await post({ title: 't', body: 'b', audience: { mode: 'people', employees: ['nope'] } })).status).toBe(400);
    const ghost = String(new mongoose.Types.ObjectId());
    expect((await post({ title: 't', body: 'b', audience: { mode: 'people', employees: [ghost] } })).status).toBe(400);
    expect(await HrAnnouncement.countDocuments()).toBe(0);
  });

  test('targeting: staff only see posts aimed at them — everyone, their team, or them by name', async () => {
    const all = (await post({ title: 'All', body: 'b', audience: { mode: 'all' } })).body.announcement;
    const sales = (await post({ title: 'Sales', body: 'b', audience: { mode: 'teams', teams: ['sales'] } })).body.announcement;
    const carolOnly = (await post({ title: 'Carol', body: 'b', audience: { mode: 'people', employees: [carolP.id] } })).body.announcement;

    expect(titles(await alice.agent.get(`${BASE}/me/announcements`)).sort()).toEqual(['All', 'Sales']);
    expect(titles(await carol.agent.get(`${BASE}/me/announcements`)).sort()).toEqual(['All', 'Carol']);
    // No HR profile → 404 like every /me route.
    expect((await outsider.agent.get(`${BASE}/me/announcements`)).status).toBe(404);

    // Not aimed at Alice: open, mark seen and file are all the SAME 404 as a missing id.
    const missing = String(new mongoose.Types.ObjectId());
    for (const id of [carolOnly.id, missing]) {
      expect((await alice.agent.get(`${BASE}/me/announcements/${id}`)).status).toBe(404);
      expect((await alice.agent.post(`${BASE}/me/announcements/${id}/seen`)).status).toBe(404);
      expect((await alice.agent.get(`${BASE}/me/announcements/${id}/attachment`)).status).toBe(404);
    }
    expect(await HrAnnouncementSeen.countDocuments()).toBe(0);
    expect((await alice.agent.get(`${BASE}/me/announcements/${sales.id}`)).status).toBe(200);
    expect((await carol.agent.get(`${BASE}/me/announcements/${sales.id}`)).status).toBe(404);

    // Archived = gone for staff, still listed for HR.
    await hr.agent.post(`${BASE}/announcements/${all.id}/archive`);
    expect(titles(await alice.agent.get(`${BASE}/me/announcements`))).toEqual(['Sales']);
    expect((await alice.agent.get(`${BASE}/me/announcements/${all.id}`)).status).toBe(404);
    expect(titles(await hr.agent.get(`${BASE}/announcements`))).toHaveLength(3);
    expect(titles(await hr.agent.get(`${BASE}/announcements?status=archived`))).toEqual(['All']);

    // Narrowing the audience on edit hides it at once.
    await hr.agent.patch(`${BASE}/announcements/${sales.id}`).send({ audience: { mode: 'people', employees: [bobP.id] } });
    expect(titles(await alice.agent.get(`${BASE}/me/announcements`))).toEqual([]);
    expect(titles(await bob.agent.get(`${BASE}/me/announcements`))).toEqual(['Sales']);
    // HR's edit form gets the chosen people by name.
    const hrView = await hr.agent.get(`${BASE}/announcements/${sales.id}`);
    expect(hrView.body.announcement.audience.people).toEqual([{ id: bobP.id, name: 'Bob', team: 'sales' }]);
  });

  test('pure visibility rule matches the query rule', () => {
    const emp = { _id: new mongoose.Types.ObjectId(), team: 'sales', status: 'active' };
    const a = (audience, status = 'published') => ({ status, audience: { teams: [], employees: [], ...audience } });
    expect(ann.isAimedAt(a({ mode: 'all' }), emp)).toBe(true);
    expect(ann.isAimedAt(a({ mode: 'all' }, 'archived'), emp)).toBe(false);
    expect(ann.isAimedAt(a({ mode: 'all' }), { ...emp, status: 'exited' })).toBe(false);
    expect(ann.isAimedAt(a({ mode: 'teams', teams: ['sales'] }), emp)).toBe(true);
    expect(ann.isAimedAt(a({ mode: 'teams', teams: ['hr'] }), emp)).toBe(false);
    expect(ann.isAimedAt(a({ mode: 'teams', teams: ['sales'] }), { ...emp, team: '' })).toBe(false);
    expect(ann.isAimedAt(a({ mode: 'people', employees: [emp._id] }), emp)).toBe(true);
    expect(ann.isAimedAt(a({ mode: 'people', employees: [new mongoose.Types.ObjectId()] }), emp)).toBe(false);
  });

  test('no double push: one job per post, one notification per person, retries and edits send nothing more', async () => {
    const a = (await post({ title: 'Sales meet', body: 'Friday 5 pm', audience: { mode: 'teams', teams: ['sales'] } })).body.announcement;
    expect(jobs.filter((j) => j.name === ann.ANNOUNCEMENT_FANOUT_JOB)).toEqual([
      expect.objectContaining({ data: { id: a.id }, opts: expect.objectContaining({ jobId: `hrannounce-${a.id}` }) }),
    ]);
    const first = await ann.fanOutAnnouncement(a.id);
    expect(first).toMatchObject({ status: 'done', queued: 2, duplicate: 0 });
    // Retry of the same job, and a duplicate job: nobody pushed twice.
    expect(await ann.fanOutAnnouncement(a.id)).toMatchObject({ queued: 0, duplicate: 2 });
    await ann.fanOutAnnouncement(a.id);
    const rows = await HrNotification.find({ type: 'announcement' }).lean();
    expect(rows.map((r) => String(r.employee)).sort()).toEqual([aliceP.id, bobP.id].sort());
    expect(rows[0]).toMatchObject({ title: '📢 Sales meet', path: `/announcements/${a.id}` });
    // Each notification queued exactly one delivery job.
    expect(jobs.filter((j) => j.name === 'hr-team-push')).toHaveLength(2);

    // Edit, pin, re-target, archive, restore: no new fan-out job, no new rows.
    jobs.length = 0;
    await hr.agent.patch(`${BASE}/announcements/${a.id}`).send({ title: 'Sales meet (moved)', pinned: true });
    await hr.agent.patch(`${BASE}/announcements/${a.id}`).send({ audience: { mode: 'all' } });
    await hr.agent.post(`${BASE}/announcements/${a.id}/archive`);
    await hr.agent.post(`${BASE}/announcements/${a.id}/restore`);
    expect(jobs).toEqual([]);
    expect(await HrNotification.countDocuments({ type: 'announcement' })).toBe(2);
  });

  test('fan-out skips archived posts and exited people; "all" reaches every current employee', async () => {
    const gone = (await post({ title: 'Gone', body: 'b', audience: { mode: 'all' } })).body.announcement;
    await hr.agent.post(`${BASE}/announcements/${gone.id}/archive`);
    expect(await ann.fanOutAnnouncement(gone.id)).toEqual({ status: 'archived' });
    expect(await ann.fanOutAnnouncement('nope')).toEqual({ status: 'missing' });

    await mongoose.connection.collection('employeeprofiles').updateOne({ _id: new mongoose.Types.ObjectId(carolP.id) }, { $set: { status: 'exited' } });
    jobs.length = 0;
    await post({ title: 'Everyone', body: 'b', audience: { mode: 'all' } });
    await fanOutQueued();
    const to = (await HrNotification.find({ type: 'announcement' }).lean()).map((r) => String(r.employee)).sort();
    expect(to).toEqual([aliceP.id, bobP.id].sort());
  });

  test('seen: opening marks once, unread drops, HR sees count and who has not seen it', async () => {
    const a = (await post({ title: 'Holiday', body: '25 Dec off', audience: { mode: 'all' } })).body.announcement;
    let list = await alice.agent.get(`${BASE}/me/announcements`);
    expect(list.body.unread).toBe(1);
    expect(list.body.items[0].seen).toBe(false);
    expect((await alice.agent.get(`${BASE}/me/announcements/unread-count`)).body.unread).toBe(1);

    const r1 = await alice.agent.post(`${BASE}/me/announcements/${a.id}/seen`);
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ seen: true, unread: 0 });
    const firstAt = (await HrAnnouncementSeen.findOne({}).lean()).seenAt;
    await new Promise((r) => { setTimeout(r, 5); });
    await alice.agent.post(`${BASE}/me/announcements/${a.id}/seen`);
    const seenRows = await HrAnnouncementSeen.find({}).lean();
    expect(seenRows).toHaveLength(1);
    expect(seenRows[0].seenAt.getTime()).toBe(firstAt.getTime());
    list = await alice.agent.get(`${BASE}/me/announcements`);
    expect(list.body.items[0].seen).toBe(true);
    // Bob's dot is untouched.
    expect((await bob.agent.get(`${BASE}/me/announcements/unread-count`)).body.unread).toBe(1);

    const report = await hr.agent.get(`${BASE}/announcements/${a.id}/seen`);
    expect(report.status).toBe(200);
    expect(report.body).toMatchObject({ audienceCount: 3, seenCount: 1, notSeenTotal: 2 });
    expect(report.body.notSeen.map((p) => p.name)).toEqual(['Bob', 'Carol']);
    expect(report.body.seen.map((p) => p.name)).toEqual(['Alice']);
    const hrList = await hr.agent.get(`${BASE}/announcements`);
    expect(hrList.body.items[0].seenCount).toBe(1);
  });

  test('pagination: pinned first, then newest; cursor walks every post exactly once', async () => {
    const t0 = Date.now() - 100000;
    const docs = [];
    for (let i = 0; i < 7; i += 1) {
      docs.push({
        title: `P${i}`, body: 'b', pinned: i === 1 || i === 4, status: 'published', audience: { mode: 'all' },
        publishedAt: new Date(t0 + (i % 3 === 0 ? 0 : i) * 1000), // ties on publishedAt exercise the _id tiebreak
        createdBy: hr.user._id,
      });
    }
    await HrAnnouncement.insertMany(docs);
    await HrAnnouncement.create({ ...docs[0], title: 'Hidden', audience: { mode: 'people', employees: [carolP.id] } });

    const seen = [];
    let cursor = null;
    let pages = 0;
    do {
      // eslint-disable-next-line no-await-in-loop
      const res = await alice.agent.get(`${BASE}/me/announcements?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeLessThanOrEqual(2);
      seen.push(...res.body.items);
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(seen.map((i) => i.title)).toEqual(['P4', 'P1', 'P5', 'P2', 'P6', 'P3', 'P0']);
    expect(new Set(seen.map((i) => i.id)).size).toBe(7);
    expect(seen.slice(0, 2).every((i) => i.pinned)).toBe(true);
    expect(seen.map((i) => i.title)).not.toContain('Hidden');
    expect((await alice.agent.get(`${BASE}/me/announcements?cursor=garbage`)).status).toBe(400);

    // HR list walks everything too (8 incl. the hidden one).
    const hrSeen = [];
    cursor = null;
    pages = 0;
    do {
      // eslint-disable-next-line no-await-in-loop
      const res = await hr.agent.get(`${BASE}/announcements?limit=3${cursor ? `&cursor=${cursor}` : ''}`);
      hrSeen.push(...res.body.items);
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(new Set(hrSeen.map((i) => i.id)).size).toBe(8);
  });

  test('attachment: PDF stored privately, presigned only after the access check; fake files refused', async () => {
    const res = await hr.agent.post(`${BASE}/announcements`)
      .field('title', 'Policy').field('body', 'See the PDF').field('pinned', 'true')
      .field('audience', JSON.stringify({ mode: 'teams', teams: ['sales'] }))
      .attach('file', PDF, { filename: 'leave-policy.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(201);
    const a = res.body.announcement;
    expect(a).toMatchObject({ pinned: true, attachment: { fileName: 'leave-policy.pdf', mimeType: 'application/pdf' } });
    expect(a.attachment.storageKey).toBeUndefined();
    expect([...bucket.keys()][0]).toMatch(new RegExp(`^hr/announcements/${a.id}/`));

    const url = await alice.agent.get(`${BASE}/me/announcements/${a.id}/attachment`);
    expect(url.status).toBe(200);
    expect(url.body.url).toContain('X-Amz-Expires=300');
    expect((await carol.agent.get(`${BASE}/me/announcements/${a.id}/attachment`)).status).toBe(404);

    const fake = await hr.agent.post(`${BASE}/announcements`)
      .field('title', 'x').field('body', 'y').field('audience', JSON.stringify({ mode: 'all' }))
      .attach('file', EXE, { filename: 'policy.pdf', contentType: 'application/pdf' });
    expect(fake.status).toBe(400);
    expect(bucket.size).toBe(1);

    // Removing the file deletes it from the bucket.
    const rm = await hr.agent.patch(`${BASE}/announcements/${a.id}`).send({ removeAttachment: true });
    expect(rm.body.announcement.attachment).toBeNull();
    expect(bucket.size).toBe(0);
  });

  test('no private storage → 503, nothing saved', async () => {
    process.env.STORAGE_PROVIDER = 'cloudinary';
    const res = await hr.agent.post(`${BASE}/announcements`)
      .field('title', 'x').field('body', 'y').field('audience', JSON.stringify({ mode: 'all' }))
      .attach('file', PDF, { filename: 'a.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(503);
    expect(await HrAnnouncement.countDocuments()).toBe(0);
  });
});
