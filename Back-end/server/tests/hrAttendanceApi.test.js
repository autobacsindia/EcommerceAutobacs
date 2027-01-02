/**
 * Attendance API (docs/ADR-hr-system.md §4) end to end, with the deterministic
 * fake face engine and an in-memory photo store (never real faces).
 *
 * What must hold:
 *   - auth failure is never 200; employee A cannot read B's attendance/face (404);
 *     a team head sees their own team's attendance only, never face
 *   - a double tap / replayed offline sync → exactly one punch
 *   - refused punches (fence, accuracy, mocked, sequence, face) are 422 + code and NOT stored
 *   - offline punches: future → refused; older than offlineMaxHours → pending_review
 *   - phone binding: first binds, one change allowed, second change in the cooldown → HR
 *   - corrections + review are CAS-decided once, recompute the day, audit
 *   - payroll exports: monthSummary, markMonthLocked → changedAfterLock
 *   - auto-close closes at the shift end, idempotent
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

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: AttendancePunch } = await import('../models/hr/AttendancePunch.js');
const { default: AttendanceDay } = await import('../models/hr/AttendanceDay.js');
const { default: FaceProfile } = await import('../models/hr/FaceProfile.js');
const { default: FaceReviewPhoto } = await import('../models/hr/FaceReviewPhoto.js');
const { default: EmployeeDevice } = await import('../models/hr/EmployeeDevice.js');
const { default: HrAuditLog } = await import('../models/hr/HrAuditLog.js');
const { default: HrNotification } = await import('../models/hr/HrNotification.js');
const { default: HrShift } = await import('../models/hr/HrShift.js');
const { default: HrSettings } = await import('../models/hr/HrSettings.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { setFaceEngine } = await import('../services/hr/face/engine.js');
const { default: fakeEngine, fakeFrame } = await import('../services/hr/face/engines/fakeEngine.js');
const { setPhotoStore } = await import('../services/hr/face/reviewPhotos.js');
const { _resetMemory } = await import('../services/hr/attendance/ephemeral.js');
const { FACE_CONSENT_VERSION } = await import('../services/hr/face/constants.js');
const {
  monthSummary, markMonthLocked, changedAfterLock, revokeDevices,
} = await import('../services/hr/attendance/index.js');
const { eraseFaceData } = await import('../services/hr/face/index.js');
const { recomputeDays } = await import('../services/hr/attendance/dayService.js');
const { autoCloseOpenDays } = await import('../services/hr/attendance/autoClose.js');
const {
  istDate, istInstant, addDays, weekday, monthOf,
} = await import('../services/hr/attendance/time.js');

// One server bound to 127.0.0.1 explicitly. supertest's default (app.listen(0) on
// [::], requests to 127.0.0.1) lets another process on this machine that bound the
// same port on IPv4 receive our requests — with several Jest runs at once that
// showed up as random 404s and even a 200 from someone else's app.
const server = app.listen(0, '127.0.0.1');
const PW = 'SecurePass123!';
const API = '/api/v1/hr';
const SITE = { lat: 12.9716, lng: 77.5946 };
const ALICE_FACE = [1, 0, 0, 0];
const BOB_FACE = [0, 1, 0, 0];

// In-memory private bucket.
const bucket = new Map();
setPhotoStore({
  available: () => true,
  put: async (key, body) => { bucket.set(key, body); },
  del: async (key) => { bucket.delete(key); return true; },
  url: async (key) => `https://private.test/${key}?sig=x`,
});
setFaceEngine(fakeEngine);

let n = 0;
async function signIn(email) {
  const agent = request.agent(server);
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  if (res.status !== 200) throw new Error(`login ${res.status} ${JSON.stringify(res.body)}`);
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  const csrf = x ? x.split(';')[0].split('=')[1] : '';
  return {
    get: (u) => agent.get(u),
    post: (u) => agent.post(u).set('X-XSRF-TOKEN', csrf),
    patch: (u) => agent.patch(u).set('X-XSRF-TOKEN', csrf),
    delete: (u) => agent.delete(u).set('X-XSRF-TOKEN', csrf),
  };
}
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, agent: await signIn(email), id: String(user._id) };
};
const team = (t, x = {}) => ({ team: t, active: true, ...x });
const uid = () => `p-${new mongoose.Types.ObjectId()}`;

/** Two fake frames that satisfy the challenge's action for `emb`. */
function evidence(action, emb, { swapSecond = null } = {}) {
  const second = { emb: swapSecond || emb, yaw: 0, size: 200 };
  if (action === 'turn_left') second.yaw = 0.3;
  if (action === 'turn_right') second.yaw = -0.3;
  if (action === 'move_closer') second.size = 260;
  return [fakeFrame({ emb, yaw: 0, size: 200 }), fakeFrame(second)];
}

async function challenge(agent, purpose = 'punch') {
  const r = await agent.post(`${API}/me/face/challenge`).send({ purpose });
  if (r.status !== 201) throw new Error(`challenge ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.challenge;
}

async function enrolFace(agent, emb) {
  expect((await agent.post(`${API}/me/face/consent`).send({ version: FACE_CONSENT_VERSION, deviceId: 'dev-a' })).status).toBe(200);
  const ch = await challenge(agent, 'enrol');
  const req = agent.post(`${API}/me/face/enrol`).field('challengeId', ch.challengeId);
  for (const [i, f] of evidence(ch.action, emb).entries()) req.attach('frames', f, { filename: `f${i}.jpg`, contentType: 'image/jpeg' });
  const r = await req;
  expect(r.status).toBe(200);
  return r.body.face;
}

/** A punch through the API. `emb` = whose face is in the frames. */
async function punchReq(agent, {
  type = 'in', clientPunchId = uid(), emb = ALICE_FACE, lat = SITE.lat, lng = SITE.lng, accuracyM = 20, mocked = false,
  deviceId = 'dev-a', platform = 'android', offline = false, at, ch, framesOverride, purpose = 'punch',
} = {}) {
  const c = ch || await challenge(agent, purpose);
  const req = agent.post(`${API}/me/punches`)
    .field('clientPunchId', clientPunchId).field('type', type).field('lat', String(lat)).field('lng', String(lng))
    .field('accuracyM', String(accuracyM)).field('mocked', String(mocked)).field('deviceId', deviceId)
    .field('platform', platform).field('offline', String(offline)).field('challengeId', c.challengeId);
  if (at) req.field('at', at.toISOString());
  const frames = framesOverride || evidence(c.action, emb);
  frames.forEach((f, i) => req.attach('frames', f, { filename: `f${i}.jpg`, contentType: 'image/jpeg' }));
  const res = await req;
  return { res, clientPunchId, ch: c };
}

/** The most recent past Mon–Sat at least `back` days ago (a normal working day). */
function pastWorkday(back = 2) {
  let d = addDays(istDate(new Date()), -back);
  while (weekday(d) === 0) d = addDays(d, -1);
  return d;
}

beforeAll(async () => {
  await Promise.all((await loadHrModels()).map((M) => M.init()));
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let admin; let hr; let alice; let bob; let head; let otherHead; let site; let aliceP; let bobP;
beforeEach(async () => {
  _resetMemory();
  bucket.clear();
  admin = await makeUser('Admin', 'admin');
  hr = await makeUser('Hema HR', 'staff', team('hr'));
  alice = await makeUser('Alice', 'staff', team('sales'));
  bob = await makeUser('Bob', 'staff', team('sales'));
  head = await makeUser('Sales Head', 'staff', team('sales', { isHead: true }));
  otherHead = await makeUser('Proc Head', 'staff', team('procurement', { isHead: true }));
  const s = await hr.agent.post(`${API}/sites`).send({ name: 'Bengaluru HQ', lat: SITE.lat, lng: SITE.lng, radiusM: 150 });
  expect(s.status).toBe(201);
  site = s.body.site;
  const mk = (name, user, code) => EmployeeProfile.create({
    name, user: user.user._id, team: 'sales', status: 'active', employeeCode: code, createdBy: hr.user._id,
    workSites: [site.id], joinDate: '2020-01-01',
  });
  aliceP = (await mk('Alice', alice, `EMP-A${n}`)).toObject();
  bobP = (await mk('Bob', bob, `EMP-B${n}`)).toObject();
});

describe('auth and who may see what', () => {
  test('no token → 401 on attendance and face routes (never 200)', async () => {
    for (const [m, path] of [['get', '/me/attendance'], ['get', '/attendance/today'], ['post', '/me/punches'],
      ['get', `/employees/${bobP._id}/attendance`], ['get', `/employees/${bobP._id}/face`], ['get', '/sites']]) {
      const r = await request(server)[m](`${API}${path}`);
      if (![401, 403].includes(r.status)) throw new Error(`${m} ${path} → ${r.status} ${JSON.stringify(r.body).slice(0, 300)} ${JSON.stringify(r.headers)}`);
      expect(r.status).not.toBe(200);
    }
    const r = await request(server).get(`${API}/me/attendance`);
    expect(r.status).toBe(401);
  });

  test('a revoked session → 401', async () => {
    await User.updateOne({ _id: alice.user._id }, { $inc: { sessionVersion: 1 } });
    expect((await alice.agent.get(`${API}/me/attendance/status`)).status).toBe(401);
  });

  test("employee A gets 404 for B's attendance and face — same as a missing id", async () => {
    for (const path of [`/employees/${bobP._id}/attendance`, `/employees/${bobP._id}/face`,
      `/employees/${new mongoose.Types.ObjectId()}/attendance`, '/employees/nope/face']) {
      const r = await alice.agent.get(`${API}${path}`);
      expect(r.status).toBe(404);
    }
    expect((await alice.agent.get(`${API}/employees/${aliceP._id}/attendance`)).status).toBe(200);
    expect((await alice.agent.get(`${API}/employees/${aliceP._id}/face`)).status).toBe(200);
  });

  test("a team head sees their team's attendance, never face; another head sees nothing", async () => {
    expect((await head.agent.get(`${API}/employees/${bobP._id}/attendance`)).status).toBe(200);
    expect((await head.agent.get(`${API}/employees/${bobP._id}/face`)).status).toBe(404);
    expect((await otherHead.agent.get(`${API}/employees/${bobP._id}/attendance`)).status).toBe(404);
  });

  test('today board: HR all, head own team only, employee 403', async () => {
    await EmployeeProfile.create({ name: 'Priya', team: 'procurement', status: 'active', employeeCode: `EMP-P${n}`, createdBy: hr.user._id });
    const all = await hr.agent.get(`${API}/attendance/today`);
    expect(all.status).toBe(200);
    expect(all.body.items.map((i) => i.employee.name).sort()).toEqual(['Alice', 'Bob', 'Priya']);
    const mine = await head.agent.get(`${API}/attendance/today?team=procurement`);
    expect(mine.status).toBe(200);
    expect(mine.body.items.map((i) => i.employee.name).sort()).toEqual(['Alice', 'Bob']);
    expect((await alice.agent.get(`${API}/attendance/today`)).status).toBe(403);
  });

  test('HR-only screens are refused to employees and heads', async () => {
    for (const a of [alice, head]) {
      expect((await a.agent.get(`${API}/sites`)).status).toBe(403);
      expect((await a.agent.get(`${API}/punches/review`)).status).toBe(403);
      expect((await a.agent.get(`${API}/corrections`)).status).toBe(403);
      expect((await a.agent.post(`${API}/employees/${bobP._id}/attendance/2026-12-01/overtime`).send({ approvedMinutes: 10 })).status).toBe(410);
    }
  });
});

describe('sites and shifts', () => {
  test('CAS on rev, validation, audit', async () => {
    const stale = await hr.agent.patch(`${API}/sites/${site.id}`).send({ rev: 5, radiusM: 200 });
    expect(stale.status).toBe(409);
    const ok = await hr.agent.patch(`${API}/sites/${site.id}`).send({ rev: 0, radiusM: 200 });
    expect(ok.status).toBe(200);
    expect(ok.body.site).toMatchObject({ radiusM: 200, rev: 1 });
    expect((await hr.agent.post(`${API}/sites`).send({ name: 'X', lat: 1, lng: 1, radiusM: 10 })).status).toBe(400);
    expect(await HrAuditLog.countDocuments({ action: { $in: ['site.created', 'site.updated'] } })).toBe(2);
  });

  test("the app's status carries each site's centre, radius and the GPS accuracy limit (for the live inside/outside sign)", async () => {
    const r = await alice.agent.get(`${API}/me/attendance/status`);
    expect(r.status).toBe(200);
    expect(r.body.sites).toEqual([{ id: site.id, name: 'Bengaluru HQ', lat: SITE.lat, lng: SITE.lng, radiusM: 150 }]);
    expect(r.body.gpsMaxAccuracyM).toEqual(expect.any(Number));
    expect(r.body.gpsMaxAccuracyM).toBeGreaterThan(0);
  });

  test('HR can move a site and change its range; the app sees the new centre', async () => {
    const moved = await hr.agent.patch(`${API}/sites/${site.id}`).send({ rev: 0, lat: SITE.lat + 0.001, lng: SITE.lng - 0.001, radiusM: 300 });
    expect(moved.status).toBe(200);
    const r = await alice.agent.get(`${API}/me/attendance/status`);
    expect(r.body.sites[0]).toMatchObject({ lat: SITE.lat + 0.001, lng: SITE.lng - 0.001, radiusM: 300 });
  });

  test('no site linked by HR → every active company site (owner, 2026-12-06); inactive sites stay out', async () => {
    await EmployeeProfile.updateOne({ _id: aliceP._id }, { $set: { workSites: [] } });
    const second = await hr.agent.post(`${API}/sites`).send({ name: 'Workshop', lat: SITE.lat + 0.01, lng: SITE.lng, radiusM: 100 });
    expect(second.status).toBe(201);
    const closed = await hr.agent.post(`${API}/sites`).send({ name: 'Old godown', lat: SITE.lat + 0.02, lng: SITE.lng, radiusM: 100 });
    expect((await hr.agent.patch(`${API}/sites/${closed.body.site.id}`).send({ rev: 0, active: false })).status).toBe(200);
    const r = await alice.agent.get(`${API}/me/attendance/status`);
    expect(r.status).toBe(200);
    expect(r.body.sites.map((s) => s.name).sort()).toEqual(['Bengaluru HQ', 'Workshop']);
  });

  test('a site HR linked still limits that person to it', async () => {
    await hr.agent.post(`${API}/sites`).send({ name: 'Workshop', lat: SITE.lat + 0.01, lng: SITE.lng, radiusM: 100 });
    const r = await alice.agent.get(`${API}/me/attendance/status`);
    expect(r.body.sites.map((s) => s.name)).toEqual(['Bengaluru HQ']);
  });

  test('one default shift at a time', async () => {
    const a = await hr.agent.post(`${API}/shifts`).send({ name: 'Day', start: '10:00', end: '19:00', isDefault: true });
    expect(a.status).toBe(201);
    const b = await admin.agent.post(`${API}/shifts`).send({ name: 'Early', start: '08:00', end: '17:00', isDefault: true });
    expect(b.status).toBe(201);
    const list = await hr.agent.get(`${API}/shifts`);
    expect(list.body.items.filter((s) => s.isDefault).map((s) => s.name)).toEqual(['Early']);
    expect((await hr.agent.post(`${API}/shifts`).send({ name: 'Bad', start: '25:00', end: '19:00' })).status).toBe(400);
  });
});

describe('face consent and enrolment', () => {
  test('consent is versioned; enrol needs consent; template encrypted and never returned', async () => {
    expect((await alice.agent.post(`${API}/me/face/consent`).send({ version: 'old' })).status).toBe(400);
    const ch = await challenge(alice.agent, 'enrol');
    const early = alice.agent.post(`${API}/me/face/enrol`).field('challengeId', ch.challengeId);
    evidence(ch.action, ALICE_FACE).forEach((f, i) => early.attach('frames', f, { filename: `${i}.jpg`, contentType: 'image/jpeg' }));
    expect((await early).status).toBe(409);

    const face = await enrolFace(alice.agent, ALICE_FACE);
    expect(face).toMatchObject({ status: 'enrolled', consentCurrent: true });
    expect(JSON.stringify(face)).not.toMatch(/template/i);
    const raw = await FaceProfile.findOne({ employee: aliceP._id }).select('+templateEnc').lean();
    expect(raw.templateEnc.startsWith('enc:v1:')).toBe(true);

    // Enrolled already: HR must allow a new enrolment.
    const again = await challenge(alice.agent, 'enrol');
    const r2 = alice.agent.post(`${API}/me/face/enrol`).field('challengeId', again.challengeId);
    evidence(again.action, ALICE_FACE).forEach((f, i) => r2.attach('frames', f, { filename: `${i}.jpg`, contentType: 'image/jpeg' }));
    expect((await r2).status).toBe(409);
    expect((await hr.agent.post(`${API}/employees/${aliceP._id}/face/allow-reenrol`)).status).toBe(200);
    expect((await hr.agent.get(`${API}/employees/${aliceP._id}/face`)).body.face.status).toBe('reenrol_allowed');
  });

  test('liveness: challenge single-use, replayed frames, identical frames, wrong motion, swapped face', async () => {
    await HrSettings.create({ key: 'default', punchMovementCheck: true }); // the movement check is an HR switch now
    await enrolFace(alice.agent, ALICE_FACE);
    const first = await punchReq(alice.agent);
    expect(first.res.status).toBe(201);
    // Same challenge again → refused.
    const reuse = await punchReq(alice.agent, { type: 'break_start', ch: first.ch });
    expect(reuse.res.status).toBe(422);
    expect(reuse.res.body.code).toBe('liveness_failed');
    // Same pictures with a new challenge → refused (hash remembered).
    const c = await challenge(alice.agent);
    const frames = evidence(first.ch.action, ALICE_FACE);
    const ok = await punchReq(alice.agent, { type: 'break_start', ch: { ...c }, framesOverride: evidence(c.action, ALICE_FACE) });
    expect(ok.res.status).toBe(201);
    void frames;
    const c2 = await challenge(alice.agent);
    const same = fakeFrame({ emb: ALICE_FACE, nonce: 1 });
    const ident = await punchReq(alice.agent, { type: 'break_end', ch: c2, framesOverride: [same, same] });
    expect(ident.res.body.code).toBe('liveness_failed');
    const c3 = await challenge(alice.agent);
    const still = await punchReq(alice.agent, { type: 'break_end', ch: c3, framesOverride: [fakeFrame({ emb: ALICE_FACE }), fakeFrame({ emb: ALICE_FACE })] });
    expect(still.res.body.code).toBe('liveness_failed'); // no movement
    const c4 = await challenge(alice.agent);
    const swap = await punchReq(alice.agent, { type: 'break_end', ch: c4, framesOverride: evidence(c4.action, ALICE_FACE, { swapSecond: BOB_FACE }) });
    expect(swap.res.body.code).toBe('liveness_failed');
    expect(await AttendancePunch.countDocuments({ employee: aliceP._id })).toBe(2);
  });

  test('a challenge issued to Bob is useless to Alice', async () => {
    await enrolFace(alice.agent, ALICE_FACE);
    const bobCh = await challenge(bob.agent);
    const r = await punchReq(alice.agent, { ch: bobCh });
    expect(r.res.body.code).toBe('liveness_failed');
  });

  test('withdraw deletes the template; punches then need enrolment', async () => {
    await enrolFace(alice.agent, ALICE_FACE);
    const w = await alice.agent.delete(`${API}/me/face`);
    expect(w.body.face.status).toBe('withdrawn');
    const raw = await FaceProfile.findOne({ employee: aliceP._id }).select('+templateEnc').lean();
    expect(raw.templateEnc).toBeUndefined();
    const r = await punchReq(alice.agent);
    expect(r.res.status).toBe(422);
    expect(r.res.body.code).toBe('not_enrolled');
  });
});

describe('one-look clock-in and three-photo enrolment (owner, 2026-12-08)', () => {
  const one = (emb, x = {}) => [fakeFrame({ emb, yaw: 0, size: 200, ...x })];
  const poses = (emb, { second = -0.3, third = 0.3, thirdEmb = null } = {}) => [
    fakeFrame({ emb, yaw: 0 }), fakeFrame({ emb, yaw: second }), fakeFrame({ emb: thirdEmb || emb, yaw: third }),
  ];
  async function enrolWith(agent, frames, body = { purpose: 'enrol', poses: true }) {
    await agent.post(`${API}/me/face/consent`).send({ version: FACE_CONSENT_VERSION, deviceId: 'dev-a' });
    const ch = (await agent.post(`${API}/me/face/challenge`).send(body)).body.challenge;
    const req = agent.post(`${API}/me/face/enrol`).field('challengeId', ch.challengeId);
    frames.forEach((f, i) => req.attach('frames', f, { filename: `f${i}.jpg`, contentType: 'image/jpeg' }));
    return { ch, res: await req };
  }

  test('one photo of the right face clocks in; it is recorded as a match WITHOUT a liveness pass', async () => {
    await enrolFace(alice.agent, ALICE_FACE);
    const ch = await challenge(alice.agent);
    expect(ch.mode).toBe('look');
    const r = await punchReq(alice.agent, { ch, framesOverride: one(ALICE_FACE) });
    expect(r.res.status).toBe(201);
    expect(r.res.body.punch.face).toMatchObject({ verdict: 'match', livenessPassed: false });
    expect(await AttendancePunch.countDocuments({ employee: aliceP._id })).toBe(1);
  });

  test("one photo of someone else's face does not clock in, and nothing is stored", async () => {
    await enrolFace(alice.agent, ALICE_FACE);
    const r = await punchReq(alice.agent, { framesOverride: one(BOB_FACE) });
    expect(r.res.status).toBe(422);
    expect(r.res.body.code).toBe('face_no_match');
    expect(await AttendancePunch.countDocuments({})).toBe(0);
  });

  /** A face at raw cosine `c` from ALICE_FACE (and sin from BOB_FACE). Fake engine: score = 0.6 + 0.8·(c − 0.5). */
  const between = (c) => [c, Math.sqrt(1 - c * c), 0, 0];
  const audits = (action) => HrAuditLog.find({ action, subject: aliceP._id }).lean();

  test('a score just over the model cut-off is refused, even with a looser setting; a clear match is accepted', async () => {
    await HrSettings.create({ key: 'default', faceMatchThreshold: 0.5 });
    await enrolFace(alice.agent, ALICE_FACE);
    const near = await punchReq(alice.agent, { framesOverride: one([0.529, 0, Math.sqrt(1 - 0.529 ** 2), 0]) });
    expect(near.res.status).toBe(422);
    expect(near.res.body.code).toBe('face_no_match');
    expect(await AttendancePunch.countDocuments({})).toBe(0);
    const good = await punchReq(alice.agent, { framesOverride: one([0.625, 0, Math.sqrt(1 - 0.625 ** 2), 0]) });
    expect(good.res.status).toBe(201);
    expect(good.res.body.punch.face.score).toBeCloseTo(0.7, 2);
  });

  test('HR can still make the check stricter than the built-in pass mark', async () => {
    await HrSettings.create({ key: 'default', faceMatchThreshold: 0.8 });
    await enrolFace(alice.agent, ALICE_FACE);
    const r = await punchReq(alice.agent, { framesOverride: one([0.7, 0, Math.sqrt(1 - 0.49), 0]) }); // 0.76
    expect(r.res.body.code).toBe('face_no_match');
  });

  test("a face above the pass mark but closer to a colleague's is refused, audited, and names nobody", async () => {
    await enrolFace(alice.agent, ALICE_FACE);
    await enrolFace(bob.agent, BOB_FACE);
    const r = await punchReq(alice.agent, { framesOverride: one(between(0.65)) }); // Alice 0.72, Bob 0.81
    expect(r.res.status).toBe(422);
    expect(r.res.body).toMatchObject({ code: 'face_no_match', canRequestReview: true });
    expect(JSON.stringify(r.res.body)).not.toMatch(new RegExp(`Bob|${bobP._id}`));
    expect(await AttendancePunch.countDocuments({})).toBe(0);
    const [log] = await audits('punch.other_face');
    expect(log.changes.find((c) => c.field === 'matchedEmployee').to).toBe(String(bobP._id));

    // Asking HR holds it for review, marked, and never accepts it by itself.
    const rv = await alice.agent.post(`${API}/me/punches/${r.clientPunchId}/review`)
      .attach('frames', fakeFrame({ emb: BOB_FACE }), { filename: 'r.jpg', contentType: 'image/jpeg' });
    expect(rv.body.punch.status).toBe('pending_review');
    expect((await hr.agent.get(`${API}/punches/review`)).body.items[0].reasons).toEqual(['face', 'other_face']);
  });

  test('the right person still clocks in when a colleague looks alike, or has left, or has an unreadable saved face', async () => {
    await enrolFace(alice.agent, ALICE_FACE);
    await enrolFace(bob.agent, between(0.6)); // alike: 0.68 to each other
    expect((await punchReq(alice.agent, { framesOverride: one(ALICE_FACE) })).res.status).toBe(201);
    await EmployeeProfile.updateOne({ _id: bobP._id }, { $set: { status: 'exited' } });
    expect((await punchReq(alice.agent, { type: 'break_start', framesOverride: one(between(0.65)) })).res.status).toBe(201);
    await EmployeeProfile.updateOne({ _id: bobP._id }, { $set: { status: 'active' } });
    await FaceProfile.updateOne({ employee: bobP._id }, { $set: { templateEnc: 'broken' } });
    expect((await punchReq(alice.agent, { type: 'break_end', framesOverride: one(ALICE_FACE) })).res.status).toBe(201);
  });

  test("a colleague's face cannot be set up under another name", async () => {
    await enrolFace(bob.agent, BOB_FACE);
    const { res } = await enrolWith(alice.agent, poses(BOB_FACE));
    expect(res.status).toBe(409);
    expect((await FaceProfile.findOne({ employee: aliceP._id }).lean()).status).toBe('reenrol_allowed');
    expect(await audits('face.enrol_refused')).toHaveLength(1);
    expect((await enrolWith(alice.agent, poses(ALICE_FACE))).res.status).toBe(200);
  });

  test('one look still refuses: the same photo again, a used challenge, a turned-away face, two faces, no photo', async () => {
    await enrolFace(alice.agent, ALICE_FACE);
    const photo = one(ALICE_FACE);
    const first = await punchReq(alice.agent, { framesOverride: photo });
    expect(first.res.status).toBe(201);
    const again = await punchReq(alice.agent, { type: 'break_start', framesOverride: photo });
    expect(again.res.body.code).toBe('liveness_failed'); // the very same picture
    const reuse = await punchReq(alice.agent, { type: 'break_start', ch: first.ch, framesOverride: one(ALICE_FACE) });
    expect(reuse.res.body.code).toBe('liveness_failed'); // challenge is single-use
    const away = await punchReq(alice.agent, { type: 'break_start', framesOverride: one(ALICE_FACE, { yaw: 0.5 }) });
    expect(away.res.body.code).toBe('liveness_failed');
    const two = await punchReq(alice.agent, { type: 'break_start', framesOverride: one(ALICE_FACE, { faces: 2 }) });
    expect(two.res.body.code).toBe('liveness_failed');
    const none = await punchReq(alice.agent, { type: 'break_start', framesOverride: [] });
    expect(none.res.status).toBe(400);
    expect(await AttendancePunch.countDocuments({ employee: aliceP._id })).toBe(1);
  });

  test('an older app that still sends two photos keeps working under one-look', async () => {
    await enrolFace(alice.agent, ALICE_FACE);
    const r = await punchReq(alice.agent, { framesOverride: [fakeFrame({ emb: ALICE_FACE }), fakeFrame({ emb: ALICE_FACE })] });
    expect(r.res.status).toBe(201);
  });

  test('HR turns the movement check on: one photo is no longer enough, and the mode cannot be chosen by the phone', async () => {
    await enrolFace(alice.agent, ALICE_FACE);
    const set = await hr.agent.patch(`${API}/settings`).send({ punchMovementCheck: true });
    expect(set.status).toBe(200);
    expect(set.body.settings.punchMovementCheck).toBe(true);
    const ch = (await alice.agent.post(`${API}/me/face/challenge`).send({ purpose: 'punch', mode: 'look', poses: true })).body.challenge;
    expect(ch.mode).toBe('motion');
    const r = await punchReq(alice.agent, { ch, framesOverride: one(ALICE_FACE) });
    expect(r.res.status).toBe(400);
    const ok = await punchReq(alice.agent);
    expect(ok.res.status).toBe(201);
    expect(ok.res.body.punch.face.livenessPassed).toBe(true);
  });

  test('enrolment: straight, then one side, then the other → enrolled; the challenge lists the three steps', async () => {
    const { ch, res } = await enrolWith(alice.agent, poses(ALICE_FACE));
    expect(ch).toMatchObject({ mode: 'poses', steps: ['front', 'right', 'left'] });
    expect(res.status).toBe(200);
    expect(res.body.face.status).toBe('enrolled');
    // The straight photo is the template: a one-look punch then matches.
    expect((await punchReq(alice.agent, { framesOverride: one(ALICE_FACE) })).res.status).toBe(201);
  });

  test('enrolment accepts either side first (phone cameras differ on mirroring)', async () => {
    expect((await enrolWith(alice.agent, poses(ALICE_FACE, { second: 0.3, third: -0.3 }))).res.status).toBe(200);
  });

  test('enrolment is refused and nothing is saved: two photos, no turn, both turns to one side, another person in a photo', async () => {
    const two = await enrolWith(alice.agent, poses(ALICE_FACE).slice(0, 2));
    expect(two.res.status).toBe(400);
    const still = await enrolWith(alice.agent, poses(ALICE_FACE, { second: 0, third: 0 }));
    expect(still.res.body.code).toBe('liveness_failed');
    const oneSide = await enrolWith(alice.agent, poses(ALICE_FACE, { second: 0.3, third: 0.4 }));
    expect(oneSide.res.body.code).toBe('liveness_failed');
    const other = await enrolWith(alice.agent, poses(ALICE_FACE, { thirdEmb: BOB_FACE }));
    expect(other.res.body.code).toBe('liveness_failed');
    expect((await alice.agent.get(`${API}/me/face`)).body.face.status).not.toBe('enrolled');
  });

  test('an older app (no poses flag) still enrols with the two-photo movement check', async () => {
    const face = await enrolFace(alice.agent, ALICE_FACE);
    expect(face.status).toBe('enrolled');
  });
});

describe('punch', () => {
  beforeEach(async () => { await enrolFace(alice.agent, ALICE_FACE); });

  test('accepted punch returns { punch, day }; replay → 200 with the same punch; exactly one row', async () => {
    const a = await punchReq(alice.agent);
    expect(a.res.status).toBe(201);
    expect(a.res.body.punch).toMatchObject({ type: 'in', status: 'accepted', geo: { verdict: 'inside' }, face: { verdict: 'match' } });
    // Today may be a Sunday (the default weekly off) when the suite runs.
    expect(['present', 'holiday_worked']).toContain(a.res.body.day.status);
    const replay = await punchReq(alice.agent, { clientPunchId: a.clientPunchId });
    expect(replay.res.status).toBe(200);
    expect(replay.res.body.punch.id).toBe(a.res.body.punch.id);
    expect(replay.res.body.replay).toBe(true);
    expect(await AttendancePunch.countDocuments({ employee: aliceP._id })).toBe(1);
  });

  test('a punch costs a bounded number of DB round trips (optimisation guard)', async () => {
    await punchReq(alice.agent); // binds the phone, creates the day row
    const ch = await challenge(alice.agent);
    const ops = [];
    mongoose.set('debug', (coll, method) => ops.push(`${coll}.${method}`));
    try {
      const r = await punchReq(alice.agent, { type: 'out', ch });
      expect(r.res.status).toBe(201);
    } finally {
      mongoose.set('debug', false);
    }
    const hr = ops.filter((o) => !o.startsWith('users.') && o !== 'employeeprofiles.findOne');
    // Measured 15 before the optimisation pass, 12 after; the day's punches are read once.
    // +2 once the leave module landed: the day reads approved leave and holidays (in parallel),
    // so someone on leave or on a holiday is never marked absent.
    // +1 for on-duty (approved work away from the office counts as present): read in
    // parallel with leave and holidays, on hr_od_employee_to_from.
    // +1 for "leave early" (an approved one means no early mark): one small read in the same
    // parallel batch, so it adds no waiting step. 16 is the bound now.
    expect(hr.length).toBeLessThanOrEqual(16);
    expect(hr.filter((o) => o === 'leaverequests.find')).toHaveLength(1);
    expect(hr.filter((o) => o === 'ondutyrequests.find')).toHaveLength(1);
    expect(hr.filter((o) => o === 'earlyleaverequests.find')).toHaveLength(1);
    expect(hr.filter((o) => o === 'hrholidays.find')).toHaveLength(1);
    expect(hr.filter((o) => o === 'attendancepunches.find')).toHaveLength(2); // pre-check + in-transaction re-check
  });

  test('double tap (same request twice at once) → exactly one punch', async () => {
    const ch = await challenge(alice.agent);
    const clientPunchId = uid();
    const frames = evidence(ch.action, ALICE_FACE);
    const [r1, r2] = await Promise.all([
      punchReq(alice.agent, { ch, clientPunchId, framesOverride: frames }),
      punchReq(alice.agent, { ch, clientPunchId, framesOverride: frames }),
    ]);
    expect([r1.res.status, r2.res.status]).toContain(201);
    expect(await AttendancePunch.countDocuments({ employee: aliceP._id })).toBe(1);
    // The app's retry of the loser is a replay.
    const retry = await punchReq(alice.agent, { clientPunchId });
    expect(retry.res.status).toBe(200);
  });

  test('no site linked by HR: clocking in at the office is inside, far away is still refused', async () => {
    await EmployeeProfile.updateOne({ _id: aliceP._id }, { $set: { workSites: [] } });
    const far = await punchReq(alice.agent, { lat: 12.9816 });
    expect(far.res.status).toBe(422);
    expect(far.res.body.code).toBe('outside_fence');
    const ok = await punchReq(alice.agent);
    expect(ok.res.status).toBe(201);
    expect(ok.res.body.punch.geo).toMatchObject({ verdict: 'inside' });
  });

  test('refusals are 422 with a code and store nothing', async () => {
    const far = await punchReq(alice.agent, { lat: 12.9816 });
    expect(far.res.status).toBe(422);
    expect(far.res.body).toMatchObject({ code: 'outside_fence', success: false });
    expect(far.res.body.distanceM).toBeGreaterThan(1000);
    const fuzzy = await punchReq(alice.agent, { accuracyM: 500 });
    expect(fuzzy.res.body.code).toBe('low_accuracy');
    const fake = await punchReq(alice.agent, { mocked: true });
    if (fake.res.body.code !== 'mocked_location') throw new Error(`mocked → ${fake.res.status} ${JSON.stringify(fake.res.body)}`);
    expect(await HrAuditLog.countDocuments({ action: 'punch.mocked_location', subject: aliceP._id })).toBe(1);
    const seq = await punchReq(alice.agent, { type: 'break_start' });
    expect(seq.res.body).toMatchObject({ code: 'sequence', allowedTypes: ['in'] });
    expect(await AttendancePunch.countDocuments({})).toBe(0);
  });

  test('sequence: no double in, no break_end without break_start', async () => {
    expect((await punchReq(alice.agent, { type: 'in' })).res.status).toBe(201);
    expect((await punchReq(alice.agent, { type: 'in' })).res.body.code).toBe('sequence');
    expect((await punchReq(alice.agent, { type: 'break_end' })).res.body.code).toBe('sequence');
    expect((await punchReq(alice.agent, { type: 'break_start' })).res.status).toBe(201);
    expect((await punchReq(alice.agent, { type: 'break_end' })).res.status).toBe(201);
    expect((await punchReq(alice.agent, { type: 'out' })).res.status).toBe(201);
    const day = await AttendanceDay.findOne({ employee: aliceP._id, date: istDate(new Date()) }).lean();
    expect(day.lastOut).toBeTruthy();
  });

  test('anywhereAllowed: outside every site is accepted and marked', async () => {
    await EmployeeProfile.updateOne({ _id: aliceP._id }, { $set: { anywhereAllowed: true } });
    const r = await punchReq(alice.agent, { lat: 19.07, lng: 72.87 });
    expect(r.res.status).toBe(201);
    expect(r.res.body.punch.geo.verdict).toBe('anywhere_allowed');
  });

  test('an admin and HR clock in from anywhere, with a weak signal and after a long jump; a fake location is still refused', async () => {
    const mk = (who, code) => EmployeeProfile.create({
      name: who.user.name, user: who.user._id, team: '', status: 'active', employeeCode: `${code}${n}`, createdBy: hr.user._id, workSites: [site.id], joinDate: '2020-01-01',
    });
    await mk(hr, 'EMP-H');
    await enrolFace(hr.agent, [0, 0, 1, 0]);
    const away = { lat: 19.07, lng: 72.87, accuracyM: 900 };
    const first = await punchReq(hr.agent, { ...away, emb: [0, 0, 1, 0] });
    expect(first.res.status).toBe(201);
    expect(first.res.body.punch).toMatchObject({ status: 'accepted', geo: { verdict: 'anywhere_allowed' } });
    const jump = await punchReq(hr.agent, { type: 'out', lat: 28.6, lng: 77.2, emb: [0, 0, 1, 0] });
    expect(jump.res.body.punch.status).toBe('accepted');
    expect((await punchReq(hr.agent, { ...away, mocked: true })).res.body.code).toBe('mocked_location');
  });

  describe('work from home', () => {
    const FAR = { lat: 13.5, lng: 78.2 };
    const today = () => istDate(new Date());
    const askHome = (agent, body = {}) => agent.post(`${API}/me/on-duty`).send({
      clientRequestId: uid(), kind: 'work_from_home', from: today(), session: 'full', reason: 'Quotation work', ...body,
    });
    const decide = (agent, r, decision = 'approved', note = '') => agent.post(`${API}/on-duty/${r.id}/decide`).send({ decision, rev: r.rev, note });

    beforeEach(async () => {
      // No weekly off, so the suite does not depend on the weekday it runs on.
      await HrShift.create({
        name: 'Every day', start: '10:00', end: '18:00', weeklyOff: [], isDefault: true, active: true, createdBy: hr.user._id,
      });
    });

    test('clock-in from home is refused until HR approves the day (no team head step), then in and out both work', async () => {
      expect((await punchReq(alice.agent, FAR)).res.body.code).toBe('outside_fence');
      const asked = await askHome(alice.agent);
      expect(asked.status).toBe(201);
      expect(asked.body.request).toMatchObject({ kind: 'work_from_home', status: 'pending_hr', approver: null });
      expect(asked.body.request.number).toMatch(/^WFH-/);
      // Asking is not enough.
      expect((await punchReq(alice.agent, FAR)).res.body.code).toBe('outside_fence');
      // A team head has no say in it, and a decision from one opens nothing.
      expect((await decide(head.agent, asked.body.request)).status).toBe(404);
      expect((await punchReq(alice.agent, FAR)).res.body.code).toBe('outside_fence');
      expect((await decide(hr.agent, asked.body.request)).body.request.status).toBe('approved');

      const status = await alice.agent.get(`${API}/me/attendance/status`);
      expect(status.body).toMatchObject({ anywhereAllowed: true, workFromHome: 'full' });
      // Still expected to clock in: the reminder is not silenced as it is for on-duty.
      expect(status.body.alarms.quietDays[today()]).toBeUndefined();

      const a = await punchReq(alice.agent, FAR);
      expect(a.res.status).toBe(201);
      expect(a.res.body.punch.geo.verdict).toBe('anywhere_allowed');
      expect(a.res.body.day).toMatchObject({ workFromHome: 'full', onDuty: null });
      const out = await punchReq(alice.agent, { ...FAR, type: 'out' });
      expect(out.res.status).toBe(201);
      expect(out.res.body.day.lastOut).toBeTruthy();
      // The rest of the checks are unchanged at home.
      expect((await punchReq(alice.agent, { ...FAR, emb: BOB_FACE })).res.body.code).toBe('face_no_match');
      expect((await punchReq(alice.agent, { ...FAR, mocked: true })).res.body.code).toBe('mocked_location');
    });

    test("it opens only that employee's fence, only for that day; a rejected or cancelled one opens nothing", async () => {
      await enrolFace(bob.agent, BOB_FACE);
      const add = await hr.agent.post(`${API}/employees/${aliceP._id}/on-duty`).send({
        clientRequestId: uid(), kind: 'work_from_home', from: today(), reason: 'Working from home',
      });
      expect(add.body.request.status).toBe('approved'); // HR adding it is the approval
      expect((await punchReq(bob.agent, { ...FAR, emb: BOB_FACE, deviceId: 'dev-b' })).res.body.code).toBe('outside_fence');
      expect((await hr.agent.post(`${API}/on-duty/${add.body.request.id}/cancel`).send({ reason: 'Came to office' })).status).toBe(200);
      expect((await punchReq(alice.agent, FAR)).res.body.code).toBe('outside_fence');

      const tomorrow = await hr.agent.post(`${API}/employees/${aliceP._id}/on-duty`).send({
        clientRequestId: uid(), kind: 'work_from_home', from: addDays(today(), 1), reason: 'Working from home',
      });
      expect(tomorrow.body.request.status).toBe('approved');
      expect((await punchReq(alice.agent, FAR)).res.body.code).toBe('outside_fence');
      const mine = (await askHome(alice.agent)).body.request;
      expect((await decide(hr.agent, mine, 'rejected', 'Needed at the counter')).status).toBe(200);
      expect((await punchReq(alice.agent, FAR)).res.body.code).toBe('outside_fence');
    });

    test('same timing rules: no clock-in = absent, a late clock-in is a late mark, and the month counts it', async () => {
      const date = pastWorkday(2);
      const add = await hr.agent.post(`${API}/employees/${aliceP._id}/on-duty`).send({
        clientRequestId: uid(), kind: 'work_from_home', from: date, reason: 'Working from home',
      });
      expect(add.status).toBe(201);
      expect(await AttendanceDay.findOne({ employee: aliceP._id, date }).lean()).toMatchObject({ status: 'absent', onDuty: null, workFromHome: 'full' });
      const row = (type, hhmm) => ({
        employee: aliceP._id, clientPunchId: uid(), type, at: istInstant(date, hhmm), receivedAt: new Date(), date, status: 'accepted',
      });
      await AttendancePunch.create([row('in', '10:45'), row('out', '18:00')]);
      await recomputeDays(aliceP._id, date, date);
      expect(await AttendanceDay.findOne({ employee: aliceP._id, date }).lean()).toMatchObject({
        status: 'present', lateMark: true, lateMinutes: 45, workFromHome: 'full',
      });
      const view = await alice.agent.get(`${API}/me/attendance?month=${monthOf(date)}`);
      expect(view.body.summary).toMatchObject({ workFromHomeDays: 1, onDutyDays: 0 });
    });

    test('asks once per form, not for the past, and never overlaps on-duty or leave days', async () => {
      const id = uid();
      const first = await askHome(alice.agent, { clientRequestId: id });
      const second = await askHome(alice.agent, { clientRequestId: id });
      expect(second.body.request.id).toBe(first.body.request.id);
      expect((await askHome(alice.agent, { from: addDays(today(), -1) })).status).toBe(422);
      expect((await askHome(alice.agent, { kind: 'holiday' })).status).toBe(400);
      const clash = await askHome(alice.agent, { kind: 'on_duty' });
      expect(clash.status).toBe(409);
      expect(clash.body.message).toMatch(/work from home WFH-/);
    });

    test('HR adding their OWN home day still needs someone else to approve it', async () => {
      const own = await EmployeeProfile.create({
        name: 'Hema HR', user: hr.user._id, team: 'hr', status: 'active', employeeCode: `EMP-H${n}`, createdBy: admin.user._id, workSites: [site.id], joinDate: '2020-01-01',
      });
      const r = await hr.agent.post(`${API}/employees/${own._id}/on-duty`).send({
        clientRequestId: uid(), kind: 'work_from_home', from: today(), reason: 'Working from home',
      });
      expect(r.body.request.status).toBe('pending_hr');
      expect((await decide(hr.agent, r.body.request)).status).toBe(403);
      expect((await decide(admin.agent, r.body.request)).body.request.status).toBe('approved');
    });
  });

  test('manual-attendance and exited employees cannot punch from the app', async () => {
    await EmployeeProfile.updateOne({ _id: aliceP._id }, { $set: { manualAttendance: true } });
    expect((await punchReq(alice.agent)).res.body.code).toBe('manual_attendance');
    await EmployeeProfile.updateOne({ _id: aliceP._id }, { $set: { manualAttendance: false, status: 'exited' } });
    expect((await punchReq(alice.agent)).res.status).toBe(403);
  });

  test('offline: older than offlineMaxHours → pending_review; future → bad_time; replayed sync → one row', async () => {
    const old = new Date(Date.now() - 30 * 3600000);
    const r = await punchReq(alice.agent, { offline: true, at: old, purpose: 'offline' });
    expect(r.res.status).toBe(201);
    expect(r.res.body.punch).toMatchObject({ status: 'pending_review', offline: true });
    expect(new Date(r.res.body.punch.at).getTime()).toBe(old.getTime());
    const again = await punchReq(alice.agent, { offline: true, at: old, clientPunchId: r.clientPunchId });
    expect(again.res.status).toBe(200);
    const future = await punchReq(alice.agent, { type: 'out', offline: true, at: new Date(Date.now() + 3600000) });
    expect(future.res.body.code).toBe('bad_time');
    expect(await AttendancePunch.countDocuments({ employee: aliceP._id })).toBe(1);
  });

  test('impossible jump between two punches → pending_review', async () => {
    await EmployeeProfile.updateOne({ _id: aliceP._id }, { $set: { anywhereAllowed: true } });
    expect((await punchReq(alice.agent)).res.status).toBe(201);
    const r = await punchReq(alice.agent, { type: 'out', lat: 28.61, lng: 77.2 }); // Delhi, seconds later
    expect(r.res.body.punch.status).toBe('pending_review');
    const day = await AttendanceDay.findOne({ employee: aliceP._id }).lean();
    expect(day.needsReview).toBe(true);
  });

  test('face mismatch → 422, then "ask HR" stores ONE photo and a pending punch; HR decides once', async () => {
    const bad = await punchReq(alice.agent, { emb: BOB_FACE });
    expect(bad.res.status).toBe(422);
    expect(bad.res.body).toMatchObject({ code: 'face_no_match', canRequestReview: true });
    expect(await AttendancePunch.countDocuments({})).toBe(0);

    const rv = await alice.agent.post(`${API}/me/punches/${bad.clientPunchId}/review`)
      .attach('frames', fakeFrame({ emb: BOB_FACE }), { filename: 'r.jpg', contentType: 'image/jpeg' });
    expect(rv.status).toBe(201);
    expect(rv.body.punch).toMatchObject({ status: 'pending_review', face: { verdict: 'no_match' } });
    expect(await FaceReviewPhoto.countDocuments({ employee: aliceP._id })).toBe(1);
    expect(bucket.size).toBe(1);
    // Tapping "ask HR" twice → still one punch, one photo.
    const twice = await alice.agent.post(`${API}/me/punches/${bad.clientPunchId}/review`)
      .attach('frames', fakeFrame({ emb: BOB_FACE }), { filename: 'r.jpg', contentType: 'image/jpeg' });
    expect(twice.status).toBe(200);
    expect(bucket.size).toBe(1);

    const inbox = await hr.agent.get(`${API}/punches/review`);
    expect(inbox.body.items).toHaveLength(1);
    expect(inbox.body.items[0].reasons).toContain('face');
    // Names come with the page (one lookup), so the web panel needs no per-row call.
    expect(inbox.body.items[0].employeeName).toBe(aliceP.name);
    const photo = await hr.agent.get(`${API}/punches/${inbox.body.items[0].id}/photo`);
    expect(photo.body.url).toMatch(/^https:\/\/private\.test\//);
    expect((await alice.agent.get(`${API}/punches/${inbox.body.items[0].id}/photo`)).status).toBe(403);

    const ok = await hr.agent.post(`${API}/punches/${inbox.body.items[0].id}/decide`).send({ decision: 'accept', note: 'It is her, new glasses' });
    expect(ok.status).toBe(200);
    expect(ok.body.punch.status).toBe('accepted');
    expect(['present', 'holiday_worked']).toContain(ok.body.day.status);
    expect((await hr.agent.post(`${API}/punches/${inbox.body.items[0].id}/decide`).send({ decision: 'reject' })).status).toBe(409);
    // Accepted needs nothing from her, and the refused second answer never happened.
    expect(await HrNotification.countDocuments({ type: 'punch_rejected' })).toBe(0);
  });

  test('a review with no failed attempt behind it is refused', async () => {
    const r = await alice.agent.post(`${API}/me/punches/${uid()}/review`)
      .attach('frames', fakeFrame({ emb: ALICE_FACE }), { filename: 'r.jpg', contentType: 'image/jpeg' });
    expect(r.status).toBe(404);
  });

  test('after maxFaceAttempts the model is not run again for that punch', async () => {
    await HrSettings.create({ key: 'default', maxFaceAttempts: 2 });
    const id = uid();
    expect((await punchReq(alice.agent, { emb: BOB_FACE, clientPunchId: id })).res.body.attemptsLeft).toBe(1);
    expect((await punchReq(alice.agent, { emb: BOB_FACE, clientPunchId: id })).res.body.attemptsLeft).toBe(0);
    const third = await punchReq(alice.agent, { emb: ALICE_FACE, clientPunchId: id });
    expect(third.res.body).toMatchObject({ code: 'face_no_match', attemptsLeft: 0, canRequestReview: true });
  });
});

describe('after midnight and a stale face setup (2026-12-18)', () => {
  beforeEach(async () => { await enrolFace(alice.agent, ALICE_FACE); });
  afterEach(() => { jest.useRealTimers(); });

  /** Fake ONLY the clock: Express, Mongo and supertest keep their real timers. */
  const clockAt = (iso) => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval',
        'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
    jest.setSystemTime(iso);
  };

  test('in at 23:30, out at 00:30: the status keeps showing the open day, and the out closes YESTERDAY', async () => {
    const day = pastWorkday(2);
    clockAt(istInstant(day, '23:30'));
    expect((await punchReq(alice.agent)).res.status).toBe(201);

    clockAt(istInstant(addDays(day, 1), '00:30'));
    const before = await alice.agent.get(`${API}/me/attendance/status`);
    expect(before.status).toBe(200);
    // It used to read only the new date: "out", no Clock out button.
    expect(before.body.date).toBe(day);
    expect(before.body.today.state).toBe('in');
    expect(before.body.today.allowedTypes).toContain('out');

    const out = await punchReq(alice.agent, { type: 'out' });
    expect(out.res.status).toBe(201);
    expect(out.res.body.punch.date).toBe(day);
    const closed = await AttendanceDay.findOne({ employee: aliceP._id, date: day }).lean();
    expect(closed.workedMinutes).toBe(60);
    expect(await AttendanceDay.countDocuments({ employee: aliceP._id, date: addDays(day, 1) })).toBe(0);

    const after = await alice.agent.get(`${API}/me/attendance/status`);
    expect(after.body.date).toBe(addDays(day, 1)); // closed: the new day is next
    expect(after.body.today).toMatchObject({ state: 'none', punches: [] });
  });

  test('a day closed before midnight is not reopened by the status after midnight', async () => {
    const day = pastWorkday(2);
    clockAt(istInstant(day, '10:00'));
    expect((await punchReq(alice.agent)).res.status).toBe(201);
    clockAt(istInstant(day, '18:00'));
    expect((await punchReq(alice.agent, { type: 'out' })).res.status).toBe(201);
    clockAt(istInstant(addDays(day, 1), '00:30'));
    const r = await alice.agent.get(`${API}/me/attendance/status`);
    expect(r.body.date).toBe(addDays(day, 1));
    expect(r.body.today).toMatchObject({ state: 'none', punches: [] });
  });

  test('face set up by an older engine → needsReenrol (asked before clock-in); a current setup → false', async () => {
    const fresh = await alice.agent.get(`${API}/me/attendance/status`);
    expect(fresh.body.face).toMatchObject({ status: 'enrolled', needsReenrol: false });
    await FaceProfile.updateOne({ employee: aliceP._id }, { $set: { modelVersion: 'old-engine' } });
    const stale = await alice.agent.get(`${API}/me/attendance/status`);
    expect(stale.body.face.needsReenrol).toBe(true);
    const none = await bob.agent.get(`${API}/me/attendance/status`);
    expect(none.body.face).toMatchObject({ status: 'none', needsReenrol: false });
  });
});

describe('devices', () => {
  beforeEach(async () => { await enrolFace(alice.agent, ALICE_FACE); });

  test('first binds; every later phone (e.g. an APK reinstall) is accepted, logged for HR, never blocked', async () => {
    expect((await punchReq(alice.agent, { deviceId: 'phone-1' })).res.status).toBe(201);
    expect((await punchReq(alice.agent, { type: 'out', deviceId: 'phone-2' })).res.status).toBe(201);
    // The old rule refused this one with device_blocked until HR approved it.
    const third = await punchReq(alice.agent, { type: 'in', deviceId: 'phone-3' });
    expect(third.res.status).toBe(201);
    expect(third.res.body.code).toBeUndefined();
    expect((await punchReq(alice.agent, { type: 'out', deviceId: 'phone-4' })).res.status).toBe(201);
    expect(await HrAuditLog.countDocuments({ action: 'device.changed' })).toBe(3);
    const devices = await hr.agent.get(`${API}/employees/${aliceP._id}/devices`);
    expect(devices.body.items.filter((d) => d.active).map((d) => d.deviceId)).toEqual(['phone-4']);
    expect(await EmployeeDevice.countDocuments({ employee: aliceP._id, active: true })).toBe(1);
  });

  test('a phone parked "waiting for HR" by the old rule clocks in on its next punch', async () => {
    expect((await punchReq(alice.agent, { deviceId: 'phone-1' })).res.status).toBe(201);
    await EmployeeDevice.create({ employee: aliceP._id, deviceId: 'phone-parked', platform: 'android', active: false, pendingApproval: true, boundAt: new Date() });
    expect((await punchReq(alice.agent, { type: 'out', deviceId: 'phone-parked' })).res.status).toBe(201);
    expect(await EmployeeDevice.findOne({ employee: aliceP._id, deviceId: 'phone-parked' }).lean()).toMatchObject({ active: true });
  });

  test('revokeDevices (exit) leaves no active phone', async () => {
    await punchReq(alice.agent, { deviceId: 'phone-1' });
    const r = await revokeDevices(aliceP._id);
    expect(r.revoked).toBe(1);
    expect(await EmployeeDevice.countDocuments({ employee: aliceP._id, active: true })).toBe(0);
  });
});

describe('corrections', () => {
  test('employee asks (idempotent), HR approves once with rev, the day is recomputed', async () => {
    const date = pastWorkday(3);
    const body = { clientRequestId: uid(), date, punchType: 'in', at: istInstant(date, '10:00').toISOString(), reason: 'Phone died' };
    const a = await alice.agent.post(`${API}/me/corrections`).send(body);
    expect(a.status).toBe(201);
    const replay = await alice.agent.post(`${API}/me/corrections`).send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.correction.id).toBe(a.body.correction.id);
    expect((await alice.agent.post(`${API}/corrections/${a.body.correction.id}/decide`).send({ decision: 'approve', rev: 0 })).status).toBe(403);
    const queue = await hr.agent.get(`${API}/corrections`);
    const mine = queue.body.items.find((c) => c.id === a.body.correction.id);
    expect(mine.employeeName).toBe(aliceP.name);
    expect(mine.rev).toBe(0);

    const stale = await hr.agent.post(`${API}/corrections/${a.body.correction.id}/decide`).send({ decision: 'approve', rev: 3 });
    expect(stale.status).toBe(409);
    const ok = await hr.agent.post(`${API}/corrections/${a.body.correction.id}/decide`).send({ decision: 'approve', rev: 0, note: 'ok' });
    expect(ok.status).toBe(200);
    expect(ok.body.correction.status).toBe('approved');
    expect(await AttendancePunch.countDocuments({ employee: aliceP._id, source: 'correction' })).toBe(1);
    expect((await hr.agent.post(`${API}/corrections/${a.body.correction.id}/decide`).send({ decision: 'approve', rev: 1 })).status).toBe(409);
    expect(await HrAuditLog.countDocuments({ action: 'correction.approved' })).toBe(1);
    // Alice hears the answer once: the refused stale and repeat decisions told her nothing.
    const told = await HrNotification.find({ type: 'correction_decided' }).lean();
    expect(told).toHaveLength(1);
    expect(String(told[0].employee)).toBe(String(aliceP._id));
    expect(told[0]).toMatchObject({ title: 'Attendance fix approved', path: '/history' });
    expect(told[0].body).toMatch(/^Your missed clock-in on .* is added\.$/);

    // Bob can't see Alice's corrections.
    const bobs = await bob.agent.get(`${API}/me/corrections`);
    expect(bobs.body.items).toHaveLength(0);
  });

  test('a correction that breaks the day sequence cannot be approved', async () => {
    const date = pastWorkday(3);
    const c = await alice.agent.post(`${API}/me/corrections`).send({
      clientRequestId: uid(), date, punchType: 'out', at: istInstant(date, '19:00').toISOString(), reason: 'Left at 7',
    });
    const r = await hr.agent.post(`${API}/corrections/${c.body.correction.id}/decide`).send({ decision: 'approve', rev: 0 });
    expect(r.status).toBe(409);
    expect(await AttendancePunch.countDocuments({})).toBe(0);
  });

  test('future days and times off the day are refused', async () => {
    const tomorrow = addDays(istDate(new Date()), 1);
    expect((await alice.agent.post(`${API}/me/corrections`).send({
      clientRequestId: uid(), date: tomorrow, punchType: 'in', at: new Date().toISOString(), reason: 'x x x',
    })).status).toBe(400);
  });
});

describe('HR never decides their own attendance (owner, 2026-12-05)', () => {
  let hrP;
  beforeEach(async () => {
    hrP = (await EmployeeProfile.create({
      name: 'Hema HR', user: hr.user._id, team: 'hr', status: 'active', employeeCode: `EMP-H${n}`, createdBy: admin.user._id,
      workSites: [site.id], joinDate: '2020-01-01',
    })).toObject();
  });

  test('their own missed-punch fix: HR is refused, the admin approves', async () => {
    const date = pastWorkday(3);
    const c = await hr.agent.post(`${API}/me/corrections`).send({ clientRequestId: uid(), date, punchType: 'in', at: istInstant(date, '10:00').toISOString(), reason: 'Phone died' });
    expect(c.status).toBe(201);
    const own = await hr.agent.post(`${API}/corrections/${c.body.correction.id}/decide`).send({ decision: 'approve', rev: 0 });
    expect(own.status).toBe(403);
    expect(own.body.message).toMatch(/your own record/);
    expect(await AttendancePunch.countDocuments({ employee: hrP._id })).toBe(0);
    expect((await admin.agent.post(`${API}/corrections/${c.body.correction.id}/decide`).send({ decision: 'approve', rev: 0 })).status).toBe(200);
  });

  test('their own held clock-in: HR is refused, the admin decides', async () => {
    await enrolFace(hr.agent, [0, 0, 1, 0]);
    const held = await punchReq(hr.agent, { offline: true, at: new Date(Date.now() - 30 * 3600000), purpose: 'offline' });
    expect(held.res.body.punch.status).toBe('pending_review');
    const id = (await AttendancePunch.findOne({ employee: hrP._id }).lean())._id;
    expect((await hr.agent.post(`${API}/punches/${id}/decide`).send({ decision: 'accept' })).status).toBe(403);
    expect((await AttendancePunch.findById(id).lean()).status).toBe('pending_review');
    expect((await admin.agent.post(`${API}/punches/${id}/decide`).send({ decision: 'accept' })).status).toBe(200);
  });

  test('a manual punch for themself: HR is refused; for someone else it still works; the admin may add theirs', async () => {
    const date = pastWorkday(2);
    const add = (agent, emp) => agent.post(`${API}/employees/${emp._id}/punches`).send({ clientPunchId: uid(), type: 'in', at: istInstant(date, '09:00').toISOString() });
    expect((await add(hr.agent, hrP)).status).toBe(403);
    expect(await AttendancePunch.countDocuments({ employee: hrP._id })).toBe(0);
    expect((await add(hr.agent, aliceP)).status).toBe(201);
    expect((await add(admin.agent, hrP)).status).toBe(201);
  });
});

describe('month view, payroll exports, auto-close', () => {
  const manual = (agent, employeeId, type, at, date) => agent.post(`${API}/employees/${employeeId}/punches`)
    .send({ clientPunchId: uid(), type, at: at.toISOString(), ...(date ? { date } : {}) });

  test('HR manual punches: a long day is one present day, with no overtime', async () => {
    const date = pastWorkday(2);
    expect((await manual(hr.agent, aliceP._id, 'in', istInstant(date, '09:00'))).status).toBe(201);
    const out = await manual(hr.agent, aliceP._id, 'out', istInstant(date, '20:00'));
    expect(out.body.day).toMatchObject({ status: 'present', workedMinutes: 660, overtimeMinutes: 0, overtimeStatus: 'none' });

    const month = await alice.agent.get(`${API}/me/attendance?month=${monthOf(date)}`);
    expect(month.status).toBe(200);
    expect(month.body.days.find((d) => d.date === date)).toMatchObject({ status: 'present', workedMinutes: 660 });

    const s = await monthSummary(aliceP._id, monthOf(date));
    expect(s.presentDays).toBeGreaterThanOrEqual(1);
    expect(s).not.toHaveProperty('overtimeApprovedMinutes');
    expect(s.daysInMonth).toBeGreaterThanOrEqual(28);
  });

  test('overtime stored before it was removed: kept in the database, hidden everywhere, harmless to older apps', async () => {
    const date = pastWorkday(2);
    await manual(hr.agent, aliceP._id, 'in', istInstant(date, '09:00'));
    await manual(hr.agent, aliceP._id, 'out', istInstant(date, '20:00'));
    const stored = { overtimeMinutes: 180, overtimeApprovedMinutes: 120, overtimeStatus: 'approved', overtimeDecidedOn: 180, overtimeNote: 'ok' };
    const row = await AttendanceDay.findOneAndUpdate({ employee: aliceP._id, date }, { $set: stored }, { new: true }).lean();

    // A recompute (here: leave changes call it) leaves the old figures alone.
    await recomputeDays(aliceP._id, date, date);
    expect(await AttendanceDay.findById(row._id).lean()).toMatchObject(stored);

    // Older app versions still read these fields: zeros, never missing.
    const month = (await alice.agent.get(`${API}/me/attendance?month=${monthOf(date)}`)).body;
    expect(month.days.find((d) => d.date === date)).toMatchObject({ overtimeMinutes: 0, overtimeApprovedMinutes: 0, overtimeStatus: 'none' });
    expect(month.summary).toMatchObject({ overtimeApprovedMinutes: 0, otApprovedMinutes: 0, otPendingMinutes: 0 });

    // ...and still call these routes.
    const list = await hr.agent.get(`${API}/overtime/pending?limit=50`);
    expect(list.status).toBe(200);
    expect(list.body).toEqual({ success: true, items: [], nextCursor: null });
    for (const path of [`/attendance/${row._id}/overtime/decide`, `/employees/${aliceP._id}/attendance/${date}/overtime`]) {
      const r = await hr.agent.post(API + path).send({ decision: 'approve', approvedMinutes: 10 });
      expect(r.status).toBe(410);
      expect(r.body.message).toMatch(/no longer used/);
    }
    expect(await AttendanceDay.findById(row._id).lean()).toMatchObject(stored);
  });

  test('after markMonthLocked, a later correction shows up in changedAfterLock', async () => {
    const date = pastWorkday(2);
    await manual(hr.agent, aliceP._id, 'in', istInstant(date, '10:00'));
    await markMonthLocked(monthOf(date));
    expect(await changedAfterLock(monthOf(date))).toEqual([]);
    await manual(hr.agent, aliceP._id, 'out', istInstant(date, '19:00'));
    const changed = await changedAfterLock(monthOf(date));
    expect(changed).toEqual([expect.objectContaining({ employee: String(aliceP._id), date })]);
  });

  test('auto-close: closes at the shift end, idempotent', async () => {
    const date = pastWorkday(2);
    await manual(hr.agent, aliceP._id, 'in', istInstant(date, '08:00'));
    const r1 = await autoCloseOpenDays(istInstant(addDays(date, 1), '01:00'));
    expect(r1.closed).toBe(1);
    const out = await AttendancePunch.findOne({ employee: aliceP._id, source: 'auto_close' }).lean();
    expect(out.at.toISOString()).toBe(istInstant(date, '18:00').toISOString()); // fallback shift end
    const day = await AttendanceDay.findOne({ employee: aliceP._id, date }).lean();
    expect(day).toMatchObject({ autoClosed: true, needsReview: false });
    const r2 = await autoCloseOpenDays(istInstant(addDays(date, 1), '01:15'));
    expect(r2.closed).toBe(0);
    expect(await AttendancePunch.countDocuments({ employee: aliceP._id, source: 'auto_close' })).toBe(1);
  });

  describe('the real leaving time replaces the automatic one', () => {
    const date = pastWorkday(2);
    const nextDay = istInstant(addDays(date, 1), '01:00');
    const ask = async (hhmm, type = 'out') => (await alice.agent.post(`${API}/me/corrections`).send({
      clientRequestId: uid(), date, punchType: type, at: istInstant(date, hhmm).toISOString(), reason: 'Forgot to clock out',
    })).body.correction.id;
    const approve = (id) => hr.agent.post(`${API}/corrections/${id}/decide`).send({ decision: 'approve', rev: 0 });
    const live = () => AttendancePunch.find({ employee: aliceP._id, status: 'accepted' }).sort({ at: 1 }).lean();
    const day = () => AttendanceDay.findOne({ employee: aliceP._id, date }).lean();
    beforeEach(async () => {
      await manual(hr.agent, aliceP._id, 'in', istInstant(date, '10:00'));
      expect((await autoCloseOpenDays(nextDay)).closed).toBe(1);
    });

    test.each([['14:00', 240, 'half_day'], ['18:00', 480, 'present'], ['19:10', 550, 'present']])('approved correction, left at %s', async (hhmm, workedMinutes, status) => {
      const r = await approve(await ask(hhmm));
      expect(r.status).toBe(200);
      expect((await live()).map((p) => [p.type, p.source])).toEqual([['in', 'hr_manual'], ['out', 'correction']]);
      expect(await day()).toMatchObject({ status, workedMinutes, autoClosed: false, needsReview: false });
      expect((await day()).lastOut.toISOString()).toBe(istInstant(date, hhmm).toISOString());
      // Kept, not deleted; audited; and the job never puts it back.
      expect(await AttendancePunch.findOne({ employee: aliceP._id, source: 'auto_close' }).lean()).toMatchObject({ status: 'rejected', reviewedBy: hr.user._id });
      expect(await HrAuditLog.countDocuments({ action: 'punch.auto_close_replaced' })).toBe(1);
      expect((await autoCloseOpenDays(nextDay)).closed).toBe(0);
      expect(await live()).toHaveLength(2);
    });

    test('HR adds the time by hand; a retry changes nothing more', async () => {
      const body = { clientPunchId: uid(), type: 'out', at: istInstant(date, '16:00').toISOString(), date };
      const send = () => hr.agent.post(`${API}/employees/${aliceP._id}/punches`).send(body);
      expect((await send()).status).toBe(201);
      expect((await send()).status).toBeLessThan(300);
      expect((await live()).map((p) => p.source)).toEqual(['hr_manual', 'hr_manual']);
      expect(await day()).toMatchObject({ workedMinutes: 360, autoClosed: false });
      expect(await HrAuditLog.countDocuments({ action: 'punch.auto_close_replaced' })).toBe(1);
    });

    test('a time that still does not fit is refused and leaves the automatic one alone', async () => {
      const before = await day();
      expect((await approve(await ask('09:00'))).status).toBe(409);
      expect((await manual(hr.agent, aliceP._id, 'out', istInstant(date, '09:00'), date)).status).toBe(409);
      expect((await live()).map((p) => p.source)).toEqual(['hr_manual', 'auto_close']);
      expect(await day()).toMatchObject({ workedMinutes: before.workedMinutes, autoClosed: true });
      expect(await HrAuditLog.countDocuments({ action: 'punch.auto_close_replaced' })).toBe(0);
    });

    test('rejecting the correction keeps the automatic time', async () => {
      const id = await ask('14:00');
      expect((await hr.agent.post(`${API}/corrections/${id}/decide`).send({ decision: 'reject', rev: 0 })).status).toBe(200);
      expect(await day()).toMatchObject({ autoClosed: true });
      expect((await HrNotification.findOne({ type: 'correction_decided', key: new RegExp(id) }).lean()).title).toBe('Attendance fix not approved');
    });

    test('a clock-out a person made is never replaced; two approvals at once leave one', async () => {
      const [a, b] = [await ask('14:00'), await ask('15:00')];
      const codes = (await Promise.all([approve(a), approve(b)])).map((r) => r.status).sort();
      expect(codes).toEqual([200, 409]);
      expect((await live()).map((p) => p.type)).toEqual(['in', 'out']);
    });
  });

  test('eraseFaceData removes the template and every review photo (object, then row)', async () => {
    await enrolFace(alice.agent, ALICE_FACE);
    const bad = await punchReq(alice.agent, { emb: BOB_FACE });
    await alice.agent.post(`${API}/me/punches/${bad.clientPunchId}/review`)
      .attach('frames', fakeFrame({ emb: BOB_FACE }), { filename: 'r.jpg', contentType: 'image/jpeg' });
    expect(bucket.size).toBe(1);
    const r = await eraseFaceData(aliceP._id, 'exit');
    expect(r).toMatchObject({ erased: true, photos: { deleted: 1, failed: 0 } });
    expect(bucket.size).toBe(0);
    expect(await FaceReviewPhoto.countDocuments({})).toBe(0);
    const raw = await FaceProfile.findOne({ employee: aliceP._id }).select('+templateEnc').lean();
    expect(raw).toMatchObject({ status: 'deleted' });
    expect(raw.templateEnc).toBeUndefined();
    expect((await eraseFaceData(aliceP._id, 'exit')).erased).toBe(false); // idempotent
  });
});

describe('one day in full (GET …/attendance/:date)', () => {
  const me = (date, who = alice) => who.agent.get(`${API}/me/attendance/${date}`);
  const DAY = pastWorkday(3);

  test('no token → 401; a bad or future date → 400', async () => {
    expect((await request(server).get(`${API}/me/attendance/${DAY}`)).status).toBe(401);
    for (const bad of ['yesterday', '2026-13-01', addDays(istDate(new Date()), 1)]) {
      expect((await me(bad)).status).toBe(400);
    }
    expect((await me('status')).body.today).toBeTruthy(); // still the status route
  });

  test('clock-ins, break and place; never coordinates or face results; opening a day writes nothing', async () => {
    const base = { employee: aliceP._id, user: alice.user._id, date: DAY, status: 'accepted', source: 'app', deviceId: 'dev-a', receivedAt: new Date() };
    const at = (t) => istInstant(DAY, t);
    await AttendancePunch.create([
      { ...base, clientPunchId: uid(), type: 'in', at: at('10:25'), site: site.id, geo: { verdict: 'inside', lat: SITE.lat, lng: SITE.lng, distanceM: 4 }, face: { verdict: 'match', score: 0.91 } },
      { ...base, clientPunchId: uid(), type: 'break_start', at: at('13:00'), site: site.id, geo: { verdict: 'inside' } },
      { ...base, clientPunchId: uid(), type: 'break_end', at: at('13:30'), site: site.id, geo: { verdict: 'inside' } },
      { ...base, clientPunchId: uid(), type: 'out', at: at('19:00'), source: 'auto_close', geo: { verdict: 'none' } },
    ]);
    const before = await AttendanceDay.countDocuments();
    const r = await me(DAY);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toMatch(/no-store/);
    expect(r.body.day).toMatchObject({ date: DAY, status: 'present', isLate: true, breakMinutes: 30 });
    expect(r.body.punches.map((p) => [p.type, p.place])).toEqual([
      ['in', { kind: 'site', name: 'Bengaluru HQ' }], ['break_start', { kind: 'site', name: 'Bengaluru HQ' }],
      ['break_end', { kind: 'site', name: 'Bengaluru HQ' }], ['out', { kind: 'auto', name: '' }],
    ]);
    expect(JSON.stringify(r.body)).not.toMatch(/"(lat|lng|distanceM|score|face|deviceId)"/);
    expect(await AttendanceDay.countDocuments()).toBe(before);
  });

  test('a correction and its answer; the head sees its state but not the words written to HR', async () => {
    const sent = await alice.agent.post(`${API}/me/corrections`).send({
      clientRequestId: uid(), date: DAY, punchType: 'in', at: istInstant(DAY, '10:00').toISOString(), reason: 'Phone was dead',
    });
    expect(sent.status).toBe(201);
    expect((await me(DAY)).body.corrections).toEqual([expect.objectContaining({ punchType: 'in', status: 'pending', reason: 'Phone was dead' })]);
    const asHead = await head.agent.get(`${API}/employees/${aliceP._id}/attendance/${DAY}`);
    expect(asHead.status).toBe(200);
    expect(asHead.body.corrections[0]).toMatchObject({ status: 'pending', reason: '' });
    const asHr = await hr.agent.get(`${API}/employees/${aliceP._id}/attendance/${DAY}`);
    expect(asHr.body.corrections[0].reason).toBe('Phone was dead');
  });

  test('another employee and another team\'s head get 404', async () => {
    expect((await bob.agent.get(`${API}/employees/${aliceP._id}/attendance/${DAY}`)).status).toBe(404);
    expect((await otherHead.agent.get(`${API}/employees/${aliceP._id}/attendance/${DAY}`)).status).toBe(404);
  });

  test('an absent day says why: before joining, before the first ever clock-in, or plainly absent', async () => {
    expect((await me(DAY)).body).toMatchObject({ day: { status: 'absent' }, note: 'before_first_punch' });
    await AttendancePunch.create({
      employee: aliceP._id, user: alice.user._id, date: addDays(DAY, -7), status: 'accepted', source: 'app', deviceId: 'dev-a', receivedAt: new Date(), clientPunchId: uid(), type: 'in', at: istInstant(addDays(DAY, -7), '10:00'),
    });
    expect((await me(DAY)).body.note).toBeNull();
    await EmployeeProfile.updateOne({ _id: aliceP._id }, { joinDate: addDays(DAY, 1) });
    const r = await me(DAY);
    expect(r.body).toMatchObject({ note: 'before_joining', day: { outsideEmployment: true } });
    const month = await alice.agent.get(`${API}/me/attendance?month=${monthOf(DAY)}`);
    expect(month.body.days.find((d) => d.date === DAY).outsideEmployment).toBe(true);
    expect(month.body.summary.absentDays).toBe(month.body.days.filter((d) => d.status === 'absent' && !d.outsideEmployment).length);
  });

  test('a leave request over the day shows with its state', async () => {
    const { default: LeaveRequest } = await import('../models/hr/LeaveRequest.js');
    const { default: LeaveType } = await import('../models/hr/LeaveType.js');
    const type = await LeaveType.create({ code: 'CL', name: 'Casual leave', yearlyHalfDays: 16, createdBy: hr.user._id });
    const mk = (x) => LeaveRequest.create({
      number: `LV-${uid()}`, employee: aliceP._id, clientRequestId: uid(), leaveType: type._id, from: DAY, to: DAY, year: Number(DAY.slice(0, 4)), halfDays: 2, days: [{ date: DAY, halves: 2 }], reason: 'Family', paid: true, requestedBy: alice.user._id, ...x,
    });
    await mk({ status: 'pending_hr' });
    await mk({ status: 'cancelled' });
    const r = await me(DAY);
    expect(r.body.leave).toEqual([expect.objectContaining({ name: 'Casual leave', status: 'pending_hr', from: DAY })]);
  });
});
