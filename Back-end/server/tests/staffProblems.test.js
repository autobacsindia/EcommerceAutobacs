/**
 * Staff problems (services/staffProblemService.js) over HTTP.
 *
 * What must hold:
 *   - report → try (open → trying) → resolve with "how" → reopen (back to trying, private again)
 *   - only the author or the admin changes a problem; a colleague gets 403 on
 *     a resolved one they can see, and 404 on an open one they cannot
 *   - an open problem is private (author, their team head, admin); a resolved
 *     one is readable by every staff member, in the "solved" tab
 *   - signed out is 401, never 200
 *   - pages are cursor-based and bounded: no row is skipped or repeated at the boundary
 *   - a double-tapped report saves once; files are private to whoever sees the problem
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

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: StaffProblem } = await import('../models/StaffProblem.js');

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

describe('Staff problems', () => {
  const savedProvider = process.env.STORAGE_PROVIDER;
  beforeAll(async () => {
    process.env.STORAGE_PROVIDER = 'r2';
    await dbHandler.connect();
    await StaffProblem.init();
  });
  afterAll(async () => {
    if (savedProvider === undefined) delete process.env.STORAGE_PROVIDER; else process.env.STORAGE_PROVIDER = savedProvider;
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await dbHandler.clearDatabase(); stored.clear(); });

  let admin, author, head, colleague, otherTeam;
  beforeEach(async () => {
    admin = await makeUser('Vyshnav', 'admin', undefined);
    author = await makeUser('Ravi', 'staff', { team: 'operations', isHead: false, active: true });
    head = await makeUser('Nevin', 'staff', { team: 'operations', isHead: true, active: true });
    colleague = await makeUser('Asha', 'staff', { team: 'operations', isHead: false, active: true });
    otherTeam = await makeUser('Bala', 'staff', { team: 'sales', isHead: false, active: true });
  });

  const report = async (who = author, body = {}) => {
    const res = await who.session.post('/staff/problems', { title: 'Courier pickup keeps failing', description: 'Delhivery says no pickup.', ...body });
    expect(res.status).toBe(201);
    return res.body.problem;
  };
  const ids = (res) => res.body.problems.map((p) => p.id);

  describe('status flow', () => {
    it('report → try → resolve → reopen, with dates and how long it took', async () => {
      const p = await report();
      expect(p).toMatchObject({
        title: 'Courier pickup keeps failing', status: 'open', statusLabel: 'Open', by: 'Ravi', mine: true,
        team: 'operations', canEdit: true, attempts: [], resolvedAt: null, timeToResolveMs: null,
      });

      const tried = await author.session.post(`/staff/problems/${p.id}/attempts`, { text: 'Rebooked the pickup', outcome: 'failed' });
      expect(tried.status).toBe(201);
      expect(tried.body.problem).toMatchObject({ status: 'trying', attemptCount: 1 });
      expect(tried.body.problem.attempts[0]).toMatchObject({ text: 'Rebooked the pickup', outcome: 'failed', outcomeLabel: 'Did not work', by: 'Ravi' });

      const noHow = await author.session.post(`/staff/problems/${p.id}/resolve`, { resolution: '   ' });
      expect(noHow.status).toBe(400);
      expect(noHow.body.message).toMatch(/How you solved it is required/);

      const done = await author.session.post(`/staff/problems/${p.id}/resolve`, { resolution: 'Raise it on the Delhivery panel, not by phone.' });
      expect(done.status).toBe(200);
      expect(done.body.problem).toMatchObject({ status: 'resolved', resolution: 'Raise it on the Delhivery panel, not by phone.' });
      expect(done.body.problem.resolvedAt).toBeTruthy();
      expect(done.body.problem.timeToResolveMs).toBeGreaterThanOrEqual(0);

      // Resolved: no more tries until reopened; resolving again changes nothing.
      expect((await author.session.post(`/staff/problems/${p.id}/attempts`, { text: 'x', outcome: 'worked' })).status).toBe(409);
      const again = await author.session.post(`/staff/problems/${p.id}/resolve`, { resolution: 'Different words' });
      expect(again.body.problem.resolution).toBe('Raise it on the Delhivery panel, not by phone.');

      const reopened = await author.session.post(`/staff/problems/${p.id}/reopen`);
      expect(reopened.status).toBe(200);
      expect(reopened.body.problem).toMatchObject({ status: 'trying', resolvedAt: null, timeToResolveMs: null });
      expect(reopened.body.problem.reopenedAt).toBeTruthy();
      // The lesson stays with the author as a draft.
      expect(reopened.body.problem.resolution).toBe('Raise it on the Delhivery panel, not by phone.');
    });

    it('reopening a problem nothing was tried on goes back to open', async () => {
      const p = await report();
      await author.session.post(`/staff/problems/${p.id}/resolve`, { resolution: 'It fixed itself after the update.' });
      const res = await author.session.post(`/staff/problems/${p.id}/reopen`);
      expect(res.body.problem.status).toBe('open');
    });

    it('edits the title and description; an empty title or a bad outcome is refused', async () => {
      const p = await report();
      const res = await author.session.patch(`/staff/problems/${p.id}`, { title: '  Pickup   failing ', description: 'Line 1\nLine 2' });
      expect(res.status).toBe(200);
      expect(res.body.problem).toMatchObject({ title: 'Pickup failing', description: 'Line 1\nLine 2' });
      expect((await author.session.patch(`/staff/problems/${p.id}`, { title: ' ' })).status).toBe(400);
      expect((await author.session.post('/staff/problems', { title: '' })).status).toBe(400);
      expect((await author.session.post(`/staff/problems/${p.id}/attempts`, { text: 'x', outcome: 'maybe' })).status).toBe(400);
    });

    it('a double-tapped report (same clientId) saves once', async () => {
      const body = { title: 'Printer offline', clientId: 'problem-tap-0001' };
      const [a, b] = await Promise.all([author.session.post('/staff/problems', body), author.session.post('/staff/problems', body)]);
      expect([200, 201]).toContain(a.status);
      expect([200, 201]).toContain(b.status);
      expect(a.body.problem.id).toBe(b.body.problem.id);
      expect(await StaffProblem.countDocuments()).toBe(1);
    });
  });

  describe('who can change it', () => {
    it("another staff member cannot edit, try, resolve or reopen someone else's problem", async () => {
      const p = await report();
      // Open: colleague and another team cannot even see it.
      for (const who of [colleague, otherTeam]) {
        expect((await who.session.patch(`/staff/problems/${p.id}`, { title: 'Hijack' })).status).toBe(404);
        expect((await who.session.post(`/staff/problems/${p.id}/attempts`, { text: 'x', outcome: 'worked' })).status).toBe(404);
        expect((await who.session.post(`/staff/problems/${p.id}/resolve`, { resolution: 'x' })).status).toBe(404);
      }
      // The head sees it but may not change it.
      expect((await head.session.get(`/staff/problems/${p.id}`)).status).toBe(200);
      const headEdit = await head.session.patch(`/staff/problems/${p.id}`, { title: 'Hijack' });
      expect(headEdit.status).toBe(403);
      expect(headEdit.body.success).toBe(false);
      expect((await head.session.post(`/staff/problems/${p.id}/resolve`, { resolution: 'x' })).status).toBe(403);

      // Resolved: everyone sees it, still nobody else changes it.
      await author.session.post(`/staff/problems/${p.id}/resolve`, { resolution: 'Use the panel.' });
      for (const who of [colleague, otherTeam, head]) {
        expect((await who.session.get(`/staff/problems/${p.id}`)).status).toBe(200);
        expect((await who.session.post(`/staff/problems/${p.id}/reopen`)).status).toBe(403);
        expect((await who.session.patch(`/staff/problems/${p.id}`, { title: 'Hijack' })).status).toBe(403);
      }
      const now = await StaffProblem.findById(p.id).lean();
      expect(now).toMatchObject({ title: 'Courier pickup keeps failing', status: 'resolved' });
    });

    it('the admin can change anyone’s problem', async () => {
      const p = await report();
      expect((await admin.session.post(`/staff/problems/${p.id}/attempts`, { text: 'Called the courier', outcome: 'partly' })).status).toBe(201);
      const res = await admin.session.post(`/staff/problems/${p.id}/resolve`, { resolution: 'Escalated to the account manager.' });
      expect(res.body.problem).toMatchObject({ status: 'resolved', canEdit: true, mine: false });
    });

    it('signed out is 401, never 200', async () => {
      const p = await report();
      expect((await request(app).get(`${BASE}/staff/problems`)).status).toBe(401);
      expect((await request(app).get(`${BASE}/staff/problems/${p.id}`)).status).toBe(401);
    });
  });

  describe('who sees what', () => {
    it('an open problem stays private; a resolved one is visible to all staff', async () => {
      const open = await report(author, { title: 'Open one' });
      const solved = await report(author, { title: 'Solved one' });
      await author.session.post(`/staff/problems/${solved.id}/resolve`, { resolution: 'Restart the router first.' });

      // The colleague and another team: only the resolved one, in "solved" and "all".
      for (const who of [colleague, otherTeam]) {
        expect((await who.session.get(`/staff/problems/${open.id}`)).status).toBe(404);
        expect(ids(await who.session.get('/staff/problems?tab=all'))).toEqual([solved.id]);
        const kb = await who.session.get('/staff/problems?tab=solved');
        expect(ids(kb)).toEqual([solved.id]);
        expect(kb.body.problems[0]).toMatchObject({ resolutionPreview: 'Restart the router first.', canEdit: false, mine: false });
        expect(ids(await who.session.get('/staff/problems?tab=mine'))).toEqual([]);
      }
      // The author: both, in "mine".
      expect(ids(await author.session.get('/staff/problems?tab=mine')).sort()).toEqual([open.id, solved.id].sort());
      // The team head: their team's open one too. The admin: everything.
      expect(ids(await head.session.get('/staff/problems?tab=all')).sort()).toEqual([open.id, solved.id].sort());
      expect(ids(await admin.session.get('/staff/problems?tab=all')).sort()).toEqual([open.id, solved.id].sort());

      // Reopened: private again.
      await author.session.post(`/staff/problems/${solved.id}/reopen`);
      expect((await colleague.session.get(`/staff/problems/${solved.id}`)).status).toBe(404);
      expect(ids(await colleague.session.get('/staff/problems?tab=solved'))).toEqual([]);
    });

    it("a head does not see another team's open problems", async () => {
      const p = await report(otherTeam);
      expect((await head.session.get(`/staff/problems/${p.id}`)).status).toBe(404);
      expect(ids(await head.session.get('/staff/problems?tab=all'))).toEqual([]);
    });

    it('filters by status, department, date and words', async () => {
      const a = await report(author, { title: 'Label printer jam' });
      const b = await report(otherTeam, { title: 'Payment link expired', description: 'Customer could not pay' });
      await otherTeam.session.post(`/staff/problems/${b.id}/resolve`, { resolution: 'Send a fresh link.' });
      const get = (qs) => admin.session.get(`/staff/problems?tab=all&${qs}`).then(ids);
      expect(await get('status=resolved')).toEqual([b.id]);
      expect(await get('status=open')).toEqual([a.id]);
      expect(await get('team=operations')).toEqual([a.id]);
      expect(await get('q=could%20not')).toEqual([b.id]);
      expect(await get('q=.*')).toEqual([]); // regex characters are plain text
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      expect((await get(`from=${today}&to=${today}`)).sort()).toEqual([a.id, b.id].sort());
      expect(await get('to=2020-01-01')).toEqual([]);
      expect((await admin.session.get('/staff/problems?status=nope')).status).toBe(400);
      expect((await admin.session.get('/staff/problems?from=yesterday')).status).toBe(400);
    });
  });

  describe('pages', () => {
    it('newest/oldest pages meet at the boundary with nothing skipped or repeated', async () => {
      const docs = Array.from({ length: 5 }, (_, i) => ({ title: `P${i}`, by: author.user._id, byName: 'Ravi', team: 'operations' }));
      await StaffProblem.insertMany(docs);
      for (const sort of ['newest', 'oldest', 'updated']) {
        const seen = [];
        let cursor = '';
        let pages = 0;
        do {
          const res = await author.session.get(`/staff/problems?tab=mine&sort=${sort}&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
          expect(res.status).toBe(200);
          expect(res.body.problems.length).toBeLessThanOrEqual(2);
          seen.push(...res.body.problems.map((p) => p.title));
          cursor = res.body.nextCursor;
          pages += 1;
        } while (cursor && pages < 10);
        expect(pages).toBe(3);
        expect(new Set(seen).size).toBe(5);
        if (sort === 'newest') expect(seen).toEqual(['P4', 'P3', 'P2', 'P1', 'P0']);
        if (sort === 'oldest') expect(seen).toEqual(['P0', 'P1', 'P2', 'P3', 'P4']);
      }
      // Exactly one page's worth: no "next".
      const exact = await author.session.get('/staff/problems?tab=mine&limit=5');
      expect(exact.body.nextCursor).toBeNull();
      expect((await author.session.get('/staff/problems?cursor=not-an-id')).status).toBe(400);
      expect((await author.session.get('/staff/problems?sort=updated&cursor=bm9wZQ')).status).toBe(400);
    });

    it('"recently updated" puts the problem with the latest change first', async () => {
      const first = await report(author, { title: 'First' });
      await report(author, { title: 'Second' });
      await author.session.post(`/staff/problems/${first.id}/attempts`, { text: 'Tried again', outcome: 'partly' });
      const res = await author.session.get('/staff/problems?tab=mine&sort=updated');
      expect(res.body.problems.map((p) => p.title)).toEqual(['First', 'Second']);
    });
  });

  describe('files', () => {
    it('a photo on a report is private to whoever may see the problem', async () => {
      const res = await author.session.upload('/staff/problems', {
        fields: { title: 'Scratched bumper on arrival', clientId: 'problem-file-0001' },
        files: [{ buffer: PNG, name: 'bumper.png', type: 'image/png' }],
      });
      expect(res.status).toBe(201);
      const [file] = res.body.problem.files;
      expect(file).toMatchObject({ kind: 'image', name: 'bumper.png', canRemove: true });
      expect(file.url).toMatch(new RegExp(`^/api/v1/staff/problems/${res.body.problem.id}/files/\\d{13}-[a-f0-9]{8}-bumper\\.png$`));

      expect((await author.session.raw(file.url)).status).toBe(200);
      expect((await colleague.session.raw(file.url)).status).toBe(404);

      const removed = await author.session.del(file.url.replace('/api/v1', ''));
      expect(removed.status).toBe(200);
      expect(removed.body.problem.files).toEqual([]);
      expect(stored.size).toBe(0);
    });
  });
});
