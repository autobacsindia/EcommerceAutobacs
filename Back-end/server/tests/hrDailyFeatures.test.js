/**
 * Autobacs Team "daily" features: notices, birthdays/anniversaries, directory.
 *
 * What must hold:
 *   - auth failure is never 200 (no token → 401); staff can't use the HR routes (403);
 *     a login with no HR profile gets 404 on the /me routes
 *   - audience: a team-only notice is invisible (feed AND direct id → 404) to other teams
 *   - create is idempotent on clientRequestId (same id twice → one notice, one fan-out)
 *   - read tick: first open records it, a repeat is a no-op; HR sees read X / Y and who hasn't
 *   - push: one per notice per person with a login; a second fan-out sends nobody another
 *   - attachments: real bytes only, private bucket, link only for the audience
 *   - feed: pinned first, keyset pages with no duplicates or gaps
 *   - celebrations: day + month only (no birth year), opt-out respected, 29 Feb handled
 *   - directory: whitelisted fields only — never personal phone/email, PAN, bank, DOB, salary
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
const r2 = {
  headObject: jest.fn(), getObjectHead: jest.fn(), deleteObject: jest.fn(async () => true),
  presignPut: jest.fn(async ({ key }) => ({ url: `https://r2.test/put/${key}`, expiresIn: 900 })),
  presignGet: jest.fn(async ({ key }) => `https://r2.test/get/${key}`),
  putObject: jest.fn(async () => ({})),
};
const r2Rest = Object.fromEntries(['resetClient', 'objectExists', 'getObjectBuffer', 'deleteObjects', 'listKeys'].map((n) => [n, jest.fn()]));
jest.unstable_mockModule('../services/storage/r2Provider.js', () => ({ ...r2Rest, ...r2, default: { ...r2Rest, ...r2 } }));
const realConfig = await import('../config/storage.js');
jest.unstable_mockModule('../config/storage.js', () => ({ ...realConfig, storageProvider: () => 'r2' }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: HrNotification } = await import('../models/hr/HrNotification.js');
const { default: HrAnnouncement } = await import('../models/hr/HrAnnouncement.js');
const { default: HrAnnouncementRead } = await import('../models/hr/HrAnnouncementRead.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const announcements = await import('../services/hr/announcements.js');
const people = await import('../services/hr/people.js');
const { encryptField } = await import('../utils/fieldEncryption.js');

const PW = 'SecurePass123!';
const APP = { 'X-Client': 'autobacs-team' };
const CREATOR = new mongoose.Types.ObjectId();
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 0x20)]);
let n = 0;

async function person(name, team, profile = {}, { login = true, staff = {} } = {}) {
  n += 1;
  let user = null;
  let token = null;
  if (login) {
    const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
    user = await User.create({
      name, email, role: 'staff', staff: { team, active: true, ...staff }, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4),
      avatar: { url: `https://img.test/${n}.jpg`, public_id: '' },
    });
    const res = await request(server).post('/api/v1/auth/login').set(APP).send({ email, password: PW });
    expect(res.status).toBe(200);
    token = res.body.accessToken;
  }
  const emp = await EmployeeProfile.create({
    name, team, user: user?._id || null, employeeCode: `EMP-${String(n).padStart(4, '0')}`, status: 'active', createdBy: CREATOR,
    designation: `${name} role`, ...profile,
  });
  return { user, emp, id: String(emp._id), auth: token ? { ...APP, Authorization: `Bearer ${token}` } : null };
}
async function admin() {
  n += 1;
  const email = `admin${n}@autobacs.test`;
  await User.create({ name: 'Boss', email, role: 'admin', phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const res = await request(server).post('/api/v1/auth/login').set(APP).send({ email, password: PW });
  return { ...APP, Authorization: `Bearer ${res.body.accessToken}` };
}
const cid = () => `req-${new mongoose.Types.ObjectId()}`;
const post = (auth, body) => request(server).post('/api/v1/hr/announcements').set(auth).send({ clientRequestId: cid(), ...body });

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all((await loadHrModels()).map((M) => M.init()));
});
afterAll(async () => {
  await new Promise((resolve) => { server.close(resolve); });
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});
beforeEach(async () => {
  const cols = await mongoose.connection.db.collections();
  await Promise.all(cols.map((c) => c.deleteMany({})));
  jobs.length = 0;
  // jest.config resets mock implementations between tests: set them again.
  r2.putObject.mockReset().mockResolvedValue({});
  r2.presignGet.mockReset().mockImplementation(async ({ key }) => `https://r2.test/get/${key}`);
});

// ── access ───────────────────────────────────────────────────────────────────
describe('access', () => {
  test('no token → 401 on every route, never 200', async () => {
    for (const [m, url] of [
      ['get', '/api/v1/hr/announcements'], ['post', '/api/v1/hr/announcements'],
      ['get', '/api/v1/hr/me/announcements'], ['get', '/api/v1/hr/me/directory'], ['get', '/api/v1/hr/me/celebrations'],
      ['post', `/api/v1/hr/me/announcements/${new mongoose.Types.ObjectId()}/read`],
    ]) {
      const res = await request(server)[m](url).set(APP);
      expect([401, 403]).toContain(res.status);
      expect(res.status).not.toBe(200);
    }
  });

  test('a non-HR staff member cannot post, list, or see reads (403)', async () => {
    const s = await person('Sales Sam', 'sales');
    expect((await post(s.auth, { title: 'x', body: 'y' })).status).toBe(403);
    expect((await request(server).get('/api/v1/hr/announcements').set(s.auth)).status).toBe(403);
    expect((await request(server).get(`/api/v1/hr/announcements/${new mongoose.Types.ObjectId()}/reads`).set(s.auth)).status).toBe(403);
  });

  test('a team head is not HR either (403)', async () => {
    const h = await person('Head Hari', 'sales', {}, { staff: { isHead: true } });
    expect((await post(h.auth, { title: 'x', body: 'y' })).status).toBe(403);
  });

  test('a login with no HR profile gets 404 on /me routes', async () => {
    n += 1;
    const email = `noprofile${n}@autobacs.test`;
    await User.create({ name: 'No Profile', email, role: 'staff', staff: { team: 'sales', active: true }, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
    const login = await request(server).post('/api/v1/auth/login').set(APP).send({ email, password: PW });
    const auth = { ...APP, Authorization: `Bearer ${login.body.accessToken}` };
    expect((await request(server).get('/api/v1/hr/me/announcements').set(auth)).status).toBe(404);
    expect((await request(server).get('/api/v1/hr/me/directory').set(auth)).status).toBe(404);
  });

  test('an exited employee sees no notices, directory or celebrations', async () => {
    const hr = await person('Hr Hema', 'hr');
    const x = await person('Gone Gopal', 'sales', { status: 'exited' });
    await post(hr.auth, { title: 'Hello', body: 'All' });
    expect((await request(server).get('/api/v1/hr/me/announcements').set(x.auth)).status).toBe(404);
    expect((await request(server).get('/api/v1/hr/me/directory').set(x.auth)).status).toBe(404);
    expect((await request(server).get('/api/v1/hr/me/celebrations').set(x.auth)).status).toBe(404);
  });
});

// ── notices ──────────────────────────────────────────────────────────────────
describe('notices', () => {
  test('HR posts; validation errors are 400s', async () => {
    const hr = await person('Hr Hema', 'hr');
    expect((await post(hr.auth, { title: '', body: 'x' })).status).toBe(400);
    expect((await post(hr.auth, { title: 'x', body: '' })).status).toBe(400);
    expect((await post(hr.auth, { title: 'x', body: 'y', audience: 'teams', teams: [] })).status).toBe(400);
    expect((await post(hr.auth, { title: 'x', body: 'y', audience: 'teams', teams: ['nope'] })).status).toBe(400);
    expect((await request(server).post('/api/v1/hr/announcements').set(hr.auth).send({ title: 'x', body: 'y' })).status).toBe(400); // no clientRequestId
    const ok = await post(hr.auth, { title: 'Office closed Friday', body: 'Diwali.', audience: 'teams', teams: ['sales', 'hr'] });
    expect(ok.status).toBe(201);
    expect(ok.body.announcement).toMatchObject({ title: 'Office closed Friday', audience: { all: false, teams: ['sales', 'hr'], label: 'GTM, HR' } });
  });

  test('admin may post too', async () => {
    expect((await post(await admin(), { title: 'From admin', body: 'Hi' })).status).toBe(201);
  });

  test('same clientRequestId twice → one notice, one fan-out job', async () => {
    const hr = await person('Hr Hema', 'hr');
    const id = cid();
    const a = await post(hr.auth, { clientRequestId: id, title: 'Once', body: 'Only once' });
    const b = await post(hr.auth, { clientRequestId: id, title: 'Once', body: 'Only once' });
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.replay).toBe(true);
    expect(b.body.announcement.id).toBe(a.body.announcement.id);
    expect(await HrAnnouncement.countDocuments()).toBe(1);
    expect(jobs.filter((j) => j.name === announcements.HR_ANNOUNCE_JOB)).toHaveLength(1);
    expect(jobs[0].opts.jobId).toBe(`hrannounce-${a.body.announcement.id}`);
  });

  test('audience: a team-only notice is hidden from other teams (feed and by id)', async () => {
    const hr = await person('Hr Hema', 'hr');
    const sales = await person('Sales Sam', 'sales');
    const acc = await person('Acc Anu', 'accounts');
    const p = (await post(hr.auth, { title: 'GTM only', body: 'Targets', audience: 'teams', teams: ['sales'] })).body.announcement;
    await post(hr.auth, { title: 'Everyone', body: 'Hi all' });

    const sFeed = (await request(server).get('/api/v1/hr/me/announcements').set(sales.auth)).body;
    expect(sFeed.items.map((i) => i.title).sort()).toEqual(['Everyone', 'GTM only']);
    const aFeed = (await request(server).get('/api/v1/hr/me/announcements').set(acc.auth)).body;
    expect(aFeed.items.map((i) => i.title)).toEqual(['Everyone']);

    expect((await request(server).post(`/api/v1/hr/me/announcements/${p.id}/read`).set(acc.auth)).status).toBe(404);
    expect((await request(server).post(`/api/v1/hr/me/announcements/${p.id}/read`).set(sales.auth)).status).toBe(200);
  });

  test('read tick: first open records, repeats are no-ops; HR sees read X / Y and who has not read', async () => {
    const hr = await person('Hr Hema', 'hr');
    const a = await person('Amit', 'sales');
    const b = await person('Bina', 'sales');
    await person('Chetan', 'accounts');
    const p = (await post(hr.auth, { title: 'Read me', body: 'Please' })).body.announcement;

    const r1 = await request(server).post(`/api/v1/hr/me/announcements/${p.id}/read`).set(a.auth);
    const r2x = await request(server).post(`/api/v1/hr/me/announcements/${p.id}/read`).set(a.auth);
    expect(r1.body).toMatchObject({ read: true, first: true });
    expect(r2x.body).toMatchObject({ read: true, first: false });
    expect(r2x.body.readAt).toBe(r1.body.readAt);
    await Promise.all([1, 2, 3].map(() => request(server).post(`/api/v1/hr/me/announcements/${p.id}/read`).set(b.auth)));
    expect(await HrAnnouncementRead.countDocuments()).toBe(2);

    const feed = (await request(server).get('/api/v1/hr/me/announcements').set(a.auth)).body;
    expect(feed.items[0].read).toBe(true);

    const list = (await request(server).get('/api/v1/hr/announcements').set(hr.auth)).body;
    expect(list.items[0]).toMatchObject({ readCount: 2, audienceCount: 4 }); // hema, amit, bina, chetan
    const reads = (await request(server).get(`/api/v1/hr/announcements/${p.id}/reads`).set(hr.auth)).body;
    expect(reads.readCount).toBe(2);
    expect(reads.notRead.map((x) => x.name).sort()).toEqual(['Chetan', 'Hr Hema']);
    expect(JSON.stringify(reads)).not.toMatch(/phone|dob|pan/i);
  });

  test('push: one per notice per person with a login; a second fan-out sends nobody another', async () => {
    const hr = await person('Hr Hema', 'hr');
    await person('Amit', 'sales');
    await person('No Login', 'sales', {}, { login: false });
    await person('Acc Anu', 'accounts');
    await person('Left', 'sales', { status: 'exited' });
    const p = (await post(hr.auth, { title: 'Team lunch', body: 'Friday 1pm', audience: 'teams', teams: ['sales', 'hr'] })).body.announcement;

    const first = await announcements.fanOutAnnouncement(p.id);
    expect(first).toMatchObject({ status: 'done', people: 2, queued: 2, duplicate: 0 }); // hema + amit
    const second = await announcements.fanOutAnnouncement(p.id);
    expect(second).toMatchObject({ queued: 0, duplicate: 2 });
    const rows = await HrNotification.find({ type: 'announcement' }).lean();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.path === '/announcements' && r.key.startsWith(`announce:${p.id}:`))).toBe(true);
    expect(jobs.filter((j) => j.name === 'hr-team-push')).toHaveLength(2);
  });

  test('a deleted notice fans out to nobody and disappears from the feed', async () => {
    const hr = await person('Hr Hema', 'hr');
    const a = await person('Amit', 'sales');
    const p = (await post(hr.auth, { title: 'Oops', body: 'Wrong' })).body.announcement;
    expect((await request(server).delete(`/api/v1/hr/announcements/${p.id}`).set(hr.auth)).status).toBe(200);
    expect((await request(server).delete(`/api/v1/hr/announcements/${p.id}`).set(hr.auth)).status).toBe(404);
    expect((await announcements.fanOutAnnouncement(p.id)).status).toBe('gone');
    expect((await request(server).get('/api/v1/hr/me/announcements').set(a.auth)).body.items).toHaveLength(0);
  });

  test('pinned first; at most 5 pinned; keyset pages have no gaps or repeats', async () => {
    const hr = await person('Hr Hema', 'hr');
    const a = await person('Amit', 'sales');
    const base = Date.now();
    await HrAnnouncement.insertMany(Array.from({ length: 7 }, (_, i) => ({
      title: `N${i}`, body: 'b', publishedAt: new Date(base - i * 1000), createdBy: CREATOR, clientRequestId: `seed-000${i}`,
    })));
    const pin = (await post(hr.auth, { title: 'Pinned rules', body: 'Read', pinned: true })).body.announcement;
    for (let i = 0; i < 4; i += 1) await post(hr.auth, { title: `P${i}`, body: 'x', pinned: true });
    expect((await post(hr.auth, { title: 'Sixth pin', body: 'x', pinned: true })).status).toBe(409);
    const one = await HrAnnouncement.findOne({ title: 'N0' });
    expect((await request(server).patch(`/api/v1/hr/announcements/${one._id}`).set(hr.auth).send({ pinned: true })).status).toBe(409);
    expect((await request(server).patch(`/api/v1/hr/announcements/${pin.id}`).set(hr.auth).send({ pinned: false })).status).toBe(200);

    const seen = [];
    let cursor = null;
    let page = 0;
    do {
      const res = await request(server).get(`/api/v1/hr/me/announcements?limit=3${cursor ? `&cursor=${cursor}` : ''}`).set(a.auth);
      expect(res.status).toBe(200);
      if (page === 0) expect(res.body.pinned.map((x) => x.title).sort()).toEqual(['P0', 'P1', 'P2', 'P3']);
      else expect(res.body.pinned).toEqual([]);
      seen.push(...res.body.items.map((x) => x.title));
      cursor = res.body.nextCursor;
      page += 1;
    } while (cursor && page < 10);
    expect(seen).toHaveLength(8);
    expect(new Set(seen).size).toBe(8);
    expect(seen).toContain('Pinned rules');
  });

  test('summary counts unread notices for the home card', async () => {
    const hr = await person('Hr Hema', 'hr');
    const a = await person('Amit', 'sales');
    const p = (await post(hr.auth, { title: 'One', body: 'x' })).body.announcement;
    await post(hr.auth, { title: 'Two', body: 'x' });
    expect((await request(server).get('/api/v1/hr/me/announcements/summary').set(a.auth)).body.unread).toBe(2);
    await request(server).post(`/api/v1/hr/me/announcements/${p.id}/read`).set(a.auth);
    const s = (await request(server).get('/api/v1/hr/me/announcements/summary').set(a.auth)).body;
    expect(s.unread).toBe(1);
    expect(s.latest.title).toBe('Two');
  });

  test('attachment: real PDF stored privately; link only for the audience; fake bytes refused', async () => {
    const hr = await person('Hr Hema', 'hr');
    const sales = await person('Sales Sam', 'sales');
    const acc = await person('Acc Anu', 'accounts');
    const fake = await request(server).post('/api/v1/hr/announcements').set(hr.auth)
      .field('clientRequestId', cid()).field('title', 'Policy').field('body', 'See PDF')
      .attach('file', Buffer.from('MZ not a pdf at all'), { filename: 'policy.pdf', contentType: 'application/pdf' });
    expect(fake.status).toBe(400);
    expect(r2.putObject).not.toHaveBeenCalled();

    const res = await request(server).post('/api/v1/hr/announcements').set(hr.auth)
      .field('clientRequestId', cid()).field('title', 'Policy').field('body', 'See PDF')
      .field('audience', 'teams').field('teams', 'sales')
      .attach('file', PDF, { filename: 'leave policy.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(201);
    expect(res.body.announcement.attachment).toMatchObject({ kind: 'pdf', mimeType: 'application/pdf' });
    expect(JSON.stringify(res.body)).not.toMatch(/storageKey|hr\/announcements/);
    expect(r2.putObject).toHaveBeenCalledWith(expect.objectContaining({ scope: 'private' }));
    const { id } = res.body.announcement;

    const link = await request(server).get(`/api/v1/hr/me/announcements/${id}/attachment`).set(sales.auth);
    expect(link.status).toBe(200);
    expect(link.body).toMatchObject({ url: expect.stringContaining('https://r2.test/get/'), expiresInSeconds: 300 });
    expect((await request(server).get(`/api/v1/hr/me/announcements/${id}/attachment`).set(acc.auth)).status).toBe(404);
    expect((await request(server).get(`/api/v1/hr/announcements/${id}/attachment`).set(hr.auth)).status).toBe(200);
  });
});

// ── celebrations ─────────────────────────────────────────────────────────────
describe('celebrations', () => {
  test('pure: day + month window, anniversaries need ≥ 1 year, 29 Feb → 28 Feb, opt-out skipped', () => {
    const list = [
      { _id: 'a', name: 'Asha', dob: '1990-12-01', joinDate: '2026-12-01' },
      { _id: 'b', name: 'Bala', dob: '1992-02-29', joinDate: '2020-12-03' },
      { _id: 'c', name: 'Chitra', dob: '1985-12-02', celebrationsOptOut: true },
      { _id: 'd', name: 'Dev', dob: '1985-12-09' },
    ];
    const out = people.celebrationsFrom(list, '2026-12-01', 7);
    expect(out.today).toEqual([expect.objectContaining({ name: 'Asha', kind: 'birthday', date: '2026-12-01' })]);
    expect(out.upcoming).toEqual([expect.objectContaining({ name: 'Bala', kind: 'anniversary', years: 6, date: '2026-12-03' })]);
    const feb = people.celebrationsFrom(list, '2027-02-28', 1);
    expect(feb.today).toEqual([expect.objectContaining({ name: 'Bala', kind: 'birthday', date: '2027-02-28' })]);
    expect(people.dayInYear('2000-02-29', 2028)).toBe('02-29');
  });

  test('API: no birth year, no personal data; opt-out hides me', async () => {
    const today = people.istYmd();
    const md = today.slice(5);
    const a = await person('Asha', 'sales', {
      dob: md === '02-29' ? '1992-02-29' : `1990-${md}`, phone: '9000000001', personalEmail: 'asha@home.test', address: 'Secret street',
    });
    await person('Bala', 'accounts', { joinDate: `${Number(today.slice(0, 4)) - 3}-${md}` });
    const res = await request(server).get('/api/v1/hr/me/celebrations').set(a.auth);
    expect(res.status).toBe(200);
    expect(res.body.today.map((c) => `${c.name}:${c.kind}`).sort()).toEqual(['Asha:birthday', 'Bala:anniversary']);
    const body = JSON.stringify(res.body);
    expect(body).not.toMatch(/1990|dob|9000000001|asha@home|Secret street/);
    expect(res.body.today.find((c) => c.name === 'Bala').years).toBe(3);
    expect(res.body.today.find((c) => c.name === 'Asha').photoUrl).toMatch(/^https:\/\/img\.test\//);

    expect((await request(server).put('/api/v1/hr/me/celebrations').set(a.auth).send({ optOut: 'yes' })).status).toBe(400);
    const off = await request(server).put('/api/v1/hr/me/celebrations').set(a.auth).send({ optOut: true });
    expect(off.body.optOut).toBe(true);
    const after = (await request(server).get('/api/v1/hr/me/celebrations').set(a.auth)).body;
    expect(after.optOut).toBe(true);
    expect(after.today.map((c) => c.name)).toEqual(['Bala']);
    // The switch does not bump rev: an HR editor with the profile open is not 409'd.
    expect((await EmployeeProfile.findById(a.id).lean()).rev).toBe(0);
  });
});

// ── directory ────────────────────────────────────────────────────────────────
describe('directory', () => {
  test('whitelisted fields only — never personal phone/email, PAN, bank, DOB, address', async () => {
    const me = await person('Me Myself', 'sales');
    await person('Priya Nair', 'accounts', {
      workPhone: '9123456780', phone: '9000000002', personalEmail: 'priya@home.test', dob: '1991-05-05', address: '12 Home Road',
      panEnc: encryptField('ABCDE1234F'), panLast4: '234F', aadhaarLast4: '1111', uan: '100200300400',
      bank: { holderName: 'Priya N', accountEnc: encryptField('123456789012'), accountLast4: '9012', ifsc: 'HDFC0001234' },
      emergencyContact: { name: 'Mom', relation: 'mother', phone: '9000000003' },
    });
    const res = await request(server).get('/api/v1/hr/me/directory?q=priya').set(me.auth);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    const [row] = res.body.items;
    expect(Object.keys(row).sort()).toEqual(['designation', 'id', 'name', 'photoUrl', 'team', 'teamLabel', 'workPhone']);
    expect(row).toMatchObject({ name: 'Priya Nair', team: 'accounts', teamLabel: 'Accounts', workPhone: '9123456780' });
    expect(JSON.stringify(res.body)).not.toMatch(/9000000002|9000000003|priya@home|1991|Home Road|234F|9012|HDFC|100200300400|1111/);
  });

  test('search by name or team label; team filter; exited and onboarding left out; A→Z keyset', async () => {
    const me = await person('Zed', 'hr');
    await person('Anil', 'sales');
    await person('Bhavna', 'sales');
    await person('Charu', 'accounts');
    await person('Exited Eva', 'sales', { status: 'exited' });
    await person('New Neha', 'sales', { status: 'onboarding' });
    const gtm = (await request(server).get('/api/v1/hr/me/directory?q=gtm').set(me.auth)).body.items.map((x) => x.name);
    expect(gtm).toEqual(['Anil', 'Bhavna']);
    const acc = (await request(server).get('/api/v1/hr/me/directory?team=accounts').set(me.auth)).body.items.map((x) => x.name);
    expect(acc).toEqual(['Charu']);
    expect((await request(server).get('/api/v1/hr/me/directory?team=nope').set(me.auth)).status).toBe(400);

    const names = [];
    let cursor = null;
    do {
      const r = await request(server).get(`/api/v1/hr/me/directory?limit=2${cursor ? `&cursor=${cursor}` : ''}`).set(me.auth);
      names.push(...r.body.items.map((x) => x.name));
      cursor = r.body.nextCursor;
    } while (cursor);
    expect(names).toEqual(['Anil', 'Bhavna', 'Charu', 'Zed']);
  });
});
