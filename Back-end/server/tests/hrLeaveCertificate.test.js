/**
 * Medical certificate for long sick leave (LeaveType.documentAfterDays).
 * Owner ask 2026-12-03: "add the medical certificate upload".
 *
 * What must hold:
 *   - a type with documentAfterDays N > 0 marks a request longer than N days
 *     (half days count) as `documentRequired`; N days or fewer, or N = 0, never
 *   - the team head may still approve their step; HR's FINAL approval is refused
 *     (422) until a certificate is attached; HR may always reject
 *   - the employee attaches a PDF/photo to their own WAITING request; HR/admin can
 *     attach to anyone's; a team head cannot; someone else's request is a 404
 *   - only real PDFs/photos; the file lands in the PRIVATE bucket as an employee
 *     document (kind medical_certificate) — never a public link
 *   - decided/cancelled requests take no certificate (409)
 *   - the employee and HR can open it (presigned URL); a team head cannot (404)
 *   - a second upload replaces the link
 *   - signed out → refused
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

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

// In-memory private bucket (plain functions: jest.config resets jest.fn per test).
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
const { default: EmployeeDocument } = await import('../models/hr/EmployeeDocument.js');
const { default: HrAuditLog } = await import('../models/hr/HrAuditLog.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { needsCertificate } = await import('../services/hr/leave/requests.js');

const PW = 'SecurePass123!';
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 0x20)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]);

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
  };
}
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, agent: await signIn(email), id: String(user._id) };
};
const team = (t, x = {}) => ({ team: t, active: true, ...x });
const cid = () => `c-${new mongoose.Types.ObjectId()}`;

// 2027-03-01 is a Monday; the default shift has Sunday off.
describe('HR leave: medical certificate for long sick leave', () => {
  const prevProvider = process.env.STORAGE_PROVIDER;
  beforeAll(async () => {
    process.env.STORAGE_PROVIDER = 'r2';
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

  let admin; let hr; let priya; let ravi; let head; let types;
  const byCode = (c) => types.find((t) => t.code === c);

  beforeEach(async () => {
    process.env.STORAGE_PROVIDER = 'r2';
    bucket.clear();
    const cols = await mongoose.connection.db.collections();
    await Promise.all(cols.map((c) => c.deleteMany({})));
    admin = await makeUser('Owner', 'admin');
    hr = await makeUser('Hema HR', 'staff', team('hr'));
    priya = await makeUser('Priya', 'staff', team('procurement'));
    ravi = await makeUser('Ravi', 'staff', team('sales'));
    head = await makeUser('Proc Head', 'staff', team('procurement', { isHead: true }));
    const mk = async (who) => (await hr.agent.post('/api/v1/hr/employees').send({ name: who.user.name, user: who.id, joinDate: '2025-01-01' })).body.employee;
    for (const who of [priya, ravi, head, hr]) await mk(who);
    for (const t of [
      { code: 'SL', name: 'Sick leave', annualQuotaHalfDays: 12, documentAfterDays: 2 },
      { code: 'CL', name: 'Casual', annualQuotaHalfDays: 16 },
    ]) {
      expect((await hr.agent.post('/api/v1/hr/leave-types').send(t)).status).toBe(201);
    }
    types = (await hr.agent.get('/api/v1/hr/leave-types')).body.items;
    expect((await hr.agent.post('/api/v1/hr/leave/grants').send({ year: 2027 })).status).toBe(200);
  });

  const apply = (who, body, code = 'SL') => who.agent.post('/api/v1/hr/me/leave').send({ clientRequestId: cid(), leaveType: byCode(code).id, ...body });
  const decide = (who, r, decision = 'approved', note = '') => who.agent.post(`/api/v1/hr/leave/${r.id}/decide`).send({ decision, rev: r.rev, note });
  const fresh = async (who, r) => (await who.agent.get(`/api/v1/hr/leave/${r.id}`)).body.request;
  const attachMine = (who, r, buf = PDF, name = 'certificate.pdf', type = 'application/pdf') => who.agent
    .post(`/api/v1/hr/me/leave/${r.id}/certificate`).attach('file', buf, { filename: name, contentType: type });

  test('the rule: more than N days (half days count) needs one; N or fewer, or N = 0, never', () => {
    expect(needsCertificate({ documentAfterDays: 2 }, 4)).toBe(false); // 2 days
    expect(needsCertificate({ documentAfterDays: 2 }, 5)).toBe(true); // 2.5 days
    expect(needsCertificate({ documentAfterDays: 0 }, 40)).toBe(false);
    expect(needsCertificate({}, 40)).toBe(false);
    expect(needsCertificate(null, 40)).toBe(false);
  });

  test('3 days of sick leave: head approves, HR is refused until the certificate is attached, then approves', async () => {
    const r = (await apply(priya, { from: '2027-03-02', to: '2027-03-04', reason: 'Fever' })).body.request;
    expect(r).toMatchObject({ status: 'pending_head', documentRequired: true, certificate: null });

    const afterHead = await decide(head, r);
    expect(afterHead.status).toBe(200);
    expect(afterHead.body.request.status).toBe('pending_hr');

    const refused = await decide(hr, afterHead.body.request);
    expect(refused.status).toBe(422);
    expect(refused.body.message).toMatch(/medical certificate/i);
    expect((await fresh(hr, r)).status).toBe('pending_hr');

    const up = await attachMine(priya, r);
    expect(up.status).toBe(200);
    expect(up.body.request.certificate).toMatchObject({ fileName: 'certificate.pdf', mimeType: 'application/pdf' });
    // Stored privately as the employee's document, linked to the request.
    const doc = await EmployeeDocument.findById(up.body.request.certificate.documentId).lean();
    expect(doc).toMatchObject({ kind: 'medical_certificate', note: r.number });
    expect(doc.storageKey).toMatch(/^hr\/employees\/.+\/documents\//);
    expect(bucket.has(doc.storageKey)).toBe(true);
    expect(await HrAuditLog.countDocuments({ action: 'leave.certificate_added' })).toBe(1);

    const ok = await decide(hr, await fresh(hr, r));
    expect(ok.status).toBe(200);
    expect(ok.body.request.status).toBe('approved');
  });

  test('2 days or less, or a type without the rule, needs nothing', async () => {
    const two = (await apply(priya, { from: '2027-03-08', to: '2027-03-09' })).body.request;
    expect(two.documentRequired).toBe(false);
    const cl = (await apply(priya, { from: '2027-03-15', to: '2027-03-19' }, 'CL')).body.request;
    expect(cl.documentRequired).toBe(false);
    // Weekly offs are not charged: Sat 6 – Mon 8 is 2 charged days (Sunday off).
    const span = (await apply(ravi, { from: '2027-03-06', to: '2027-03-08' })).body.request;
    expect([span.halfDays, span.documentRequired]).toEqual([4, false]);
  });

  test('HR may still reject without a certificate', async () => {
    const r = (await apply(ravi, { from: '2027-03-02', to: '2027-03-05' })).body.request; // no head in sales → HR
    expect(r.status).toBe('pending_hr');
    const res = await decide(hr, r, 'rejected', 'No certificate sent');
    expect([res.status, res.body.request.status]).toEqual([200, 'rejected']);
  });

  test('who may attach: owner and HR yes; a team head or another employee no', async () => {
    const r = (await apply(priya, { from: '2027-03-02', to: '2027-03-04' })).body.request;
    expect((await attachMine(ravi, r)).status).toBe(404); // not his request
    const headTry = await head.agent.post(`/api/v1/hr/leave/${r.id}/certificate`).attach('file', PDF, { filename: 'c.pdf', contentType: 'application/pdf' });
    expect(headTry.status).toBe(403);
    const byHr = await hr.agent.post(`/api/v1/hr/leave/${r.id}/certificate`).attach('file', JPG, { filename: 'scan.jpg', contentType: 'image/jpeg' });
    expect(byHr.status).toBe(200);
    expect(byHr.body.request.certificate).toMatchObject({ fileName: 'scan.jpg', mimeType: 'image/jpeg' });
    expect((await admin.agent.post(`/api/v1/hr/leave/${r.id}/certificate`).attach('file', PDF, { filename: 'a.pdf', contentType: 'application/pdf' })).status).toBe(200);
  });

  test('bad files are refused and nothing is linked', async () => {
    const r = (await apply(priya, { from: '2027-03-02', to: '2027-03-04' })).body.request;
    expect((await attachMine(priya, r, EXE, 'virus.pdf')).status).toBe(400); // bytes don't match
    expect((await attachMine(priya, r, EXE, 'x.exe', 'application/x-msdownload')).status).toBe(400);
    expect((await priya.agent.post(`/api/v1/hr/me/leave/${r.id}/certificate`)).status).toBe(400); // no file
    expect((await fresh(priya, r)).certificate).toBeNull();
    expect(bucket.size).toBe(0);
  });

  test('no private storage → 503, never a public fallback', async () => {
    const r = (await apply(priya, { from: '2027-03-02', to: '2027-03-04' })).body.request;
    process.env.STORAGE_PROVIDER = 'cloudinary';
    expect((await attachMine(priya, r)).status).toBe(503);
    expect((await fresh(priya, r)).certificate).toBeNull();
  });

  test('decided or cancelled requests take no certificate', async () => {
    const r = (await apply(priya, { from: '2027-03-02', to: '2027-03-04' })).body.request;
    expect((await priya.agent.post(`/api/v1/hr/me/leave/${r.id}/cancel`).send({})).status).toBe(200);
    expect((await attachMine(priya, r)).status).toBe(409);
  });

  test('a second upload replaces the link; owner and HR can open it, a team head cannot', async () => {
    const r = (await apply(priya, { from: '2027-03-02', to: '2027-03-04' })).body.request;
    const first = (await attachMine(priya, r)).body.request.certificate;
    const second = (await attachMine(priya, r, JPG, 'photo.jpg', 'image/jpeg')).body.request.certificate;
    expect(second.documentId).not.toBe(first.documentId);
    expect((await fresh(hr, r)).certificate.fileName).toBe('photo.jpg');

    const url = `/api/v1/hr/documents/${second.documentId}/url`;
    for (const who of [priya, hr]) {
      const res = await who.agent.get(url);
      expect([res.status, res.body.url]).toEqual([200, expect.stringContaining('X-Amz-Expires=300')]);
    }
    expect((await head.agent.get(url)).status).toBe(404);
    // The head still sees that a certificate is attached (name only) on the request.
    expect((await fresh(head, r)).certificate.fileName).toBe('photo.jpg');
  });

  test('signed out → refused (CSRF 403 or auth 401), never 200', async () => {
    const res = await request(server).post(`/api/v1/hr/me/leave/${new mongoose.Types.ObjectId()}/certificate`);
    expect([401, 403]).toContain(res.status);
  });
});
