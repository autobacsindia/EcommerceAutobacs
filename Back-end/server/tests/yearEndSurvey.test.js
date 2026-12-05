/**
 * Anonymous year-end staff survey (/api/v1/surveys/year-end-2026).
 *
 * What must hold:
 *   - a reply is accepted with NO login and stored with nothing identifying:
 *     no user, IP, user agent, exact time (no timestamps, `_id` is not an ObjectId)
 *   - even a logged-in staff member's reply carries no link to their account
 *   - unknown fields in the body are dropped, never stored
 *   - "never" for a person stores only the frequency, whatever else was sent
 *   - the same phone (token) twice → one reply, second gets 409
 *   - bad input → 400 (ratings out of range, missing people, bad token, overlong text)
 *   - results: admin only (no session 401, customer/staff 403); averages, eNPS,
 *     shuffled text; text hidden until enough people answered
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: SurveyResponse } = await import('../models/SurveyResponse.js');
const { summarise, istDay, parseSubmission } = await import('../services/yearEndSurveyService.js');

const URL = '/api/v1/surveys/year-end-2026';
const PW = 'SecurePass123!';

const xsrfFrom = (res) => {
  const c = (res.headers['set-cookie'] || []).find((x) => x.startsWith('XSRF-TOKEN='));
  return c ? c.split(';')[0].split('=')[1] : '';
};

/** A browser with no session (just the CSRF cookie every visitor gets). */
async function anon() {
  const agent = request.agent(app);
  const csrf = xsrfFrom(await agent.get('/api/v1/csrf-token'));
  return { get: (u) => agent.get(u), post: (u) => agent.post(u).set('X-XSRF-TOKEN', csrf) };
}

let n = 0;
async function signedIn(role, staff) {
  n += 1;
  const email = `survey${n}@autobacs.test`;
  await User.create({ name: `User ${n}`, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const agent = request.agent(app);
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = xsrfFrom(res);
  return { get: (u) => agent.get(u), post: (u) => agent.post(u).set('X-XSRF-TOKEN', csrf) };
}

let tok = 0;
const token = () => `device-token-${String((tok += 1)).padStart(6, '0')}-abcdef`;

const person = (key, over = {}) => ({ key, frequency: 'daily', supportive: 4, reliable: 5, best: `${key} helps`, better: `${key} could plan`, ...over });
const reply = (over = {}) => ({
  deviceToken: token(),
  company: { overall: 5, missionClarity: 4, best: 'The team', change: 'Fewer meetings', recommend: 9 },
  people: ['herald', 'shyam', 'pathum', 'sachin'].map((k) => person(k)),
  ...over,
});

beforeAll(async () => { await dbHandler.connect(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('submit', () => {
  test('anonymous reply is stored with nothing identifying', async () => {
    const res = await (await anon()).post(URL).set('User-Agent', 'Spy/1.0').set('cf-connecting-ip', '203.0.113.9').send(reply());
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ success: true });

    const raw = await mongoose.connection.db.collection('surveyresponses').find({}).toArray();
    expect(raw).toHaveLength(1);
    const doc = raw[0];
    expect(typeof doc._id).toBe('string'); // UUID, not an ObjectId carrying a timestamp
    expect(doc._id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Object.keys(doc).sort()).toEqual(['_id', 'company', 'day', 'deviceHash', 'people', 'survey']);
    expect(doc.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const flat = JSON.stringify(doc);
    expect(flat).not.toMatch(/203\.0\.113\.9|Spy\/1\.0|device-token/);
  });

  test('a logged-in staff member’s reply is not linked to their account', async () => {
    const staff = await signedIn('staff', { isActive: true, team: 'sales' });
    const res = await staff.post(URL).send(reply());
    expect(res.status).toBe(201);
    const user = await User.findOne({ role: 'staff' }).lean();
    const flat = JSON.stringify(await mongoose.connection.db.collection('surveyresponses').find({}).toArray());
    expect(flat).not.toContain(String(user._id));
    expect(flat).not.toContain(user.email);
  });

  test('unknown fields are dropped, not stored', async () => {
    const body = reply({ userId: 'SMUGGLED-ID', email: 'x@y.z', name: 'Nosy' });
    body.company.email = 'leak@x.z';
    body.people[0].phone = 'PHONE-LEAK';
    expect((await (await anon()).post(URL).send(body)).status).toBe(201);
    const flat = JSON.stringify(await mongoose.connection.db.collection('surveyresponses').find({}).toArray());
    expect(flat).not.toMatch(/SMUGGLED-ID|x@y\.z|Nosy|leak@|PHONE-LEAK/);
  });

  test('"never" stores only the frequency for that person', async () => {
    const body = reply();
    body.people[1] = { key: 'shyam', frequency: 'never', supportive: 1, reliable: 1, best: 'secret', better: 'secret' };
    expect((await (await anon()).post(URL).send(body)).status).toBe(201);
    const doc = await SurveyResponse.findOne().lean();
    expect(doc.people.find((p) => p.key === 'shyam')).toEqual({ key: 'shyam', frequency: 'never' });
    expect(JSON.stringify(doc)).not.toContain('secret');
  });

  test('"never" needs no ratings', async () => {
    const body = reply();
    body.people = body.people.map((p) => ({ key: p.key, frequency: 'never' }));
    expect((await (await anon()).post(URL).send(body)).status).toBe(201);
  });

  test('same phone twice → one reply, second is 409', async () => {
    const a = await anon();
    const body = reply();
    expect((await a.post(URL).send(body)).status).toBe(201);
    const again = await a.post(URL).send({ ...body, company: { ...body.company, overall: 1 } });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ALREADY_ANSWERED');
    expect(await SurveyResponse.countDocuments()).toBe(1);
    expect((await SurveyResponse.findOne().lean()).company.overall).toBe(5);
  });

  test('concurrent double-submit from one phone stores one reply', async () => {
    const a = await anon();
    const body = reply();
    const results = await Promise.all([a.post(URL).send(body), a.post(URL).send(body), a.post(URL).send(body)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await SurveyResponse.countDocuments()).toBe(1);
  });

  test.each([
    ['rating above 5', (b) => { b.company.overall = 6; }],
    ['rating 0', (b) => { b.company.missionClarity = 0; }],
    ['fractional rating', (b) => { b.people[0].supportive = 3.5; }],
    ['recommend 11', (b) => { b.company.recommend = 11; }],
    ['rating as string', (b) => { b.company.overall = '5'; }],
    ['missing person', (b) => { b.people.pop(); }],
    ['unknown person', (b) => { b.people.push(person('mallory')); }],
    ['person twice', (b) => { b.people[3] = person('herald'); }],
    ['bad frequency', (b) => { b.people[0].frequency = 'monthly'; }],
    ['worked with but unrated', (b) => { delete b.people[0].reliable; }],
    ['short token', (b) => { b.deviceToken = 'abc'; }],
    ['token with odd characters', (b) => { b.deviceToken = '$ne-aaaaaaaaaaaaaaaaaaaa'; }],
    ['overlong text', (b) => { b.company.best = 'x'.repeat(1501); }],
    ['text as object', (b) => { b.people[0].best = { $gt: '' }; }],
    ['company missing', (b) => { delete b.company; }],
  ])('400 on %s, nothing stored', async (_label, mutate) => {
    const body = reply();
    mutate(body);
    const res = await (await anon()).post(URL).send(body);
    expect(res.status).toBe(400);
    expect(await SurveyResponse.countDocuments()).toBe(0);
  });

  test('empty body → 400', async () => {
    expect((await (await anon()).post(URL).send({})).status).toBe(400);
  });
});

describe('results', () => {
  test('no session → 401', async () => {
    expect((await (await anon()).get(`${URL}/results`)).status).toBe(401);
  });

  test('customer and staff → 403', async () => {
    expect((await (await signedIn('customer')).get(`${URL}/results`)).status).toBe(403);
    expect((await (await signedIn('staff', { isActive: true, team: 'hr' })).get(`${URL}/results`)).status).toBe(403);
  });

  test('admin sees the roll-up; never cached', async () => {
    const a = await anon();
    for (let i = 0; i < 3; i += 1) expect((await a.post(URL).send(reply())).status).toBe(201);
    const admin = await signedIn('admin');
    const res = await admin.get(`${URL}/results`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    const d = res.body.data;
    expect(d.total).toBe(3);
    expect(d.company.overall.average).toBe(5);
    expect(d.company.recommend.enps).toBe(100);
    expect(d.company.best).toEqual(['The team', 'The team', 'The team']);
    expect(d.people.map((p) => p.name)).toEqual(['Herald', 'Shyam', 'Pathum', 'Sachin']);
    expect(d.people[0].ratedBy).toBe(3);
    expect(d.people[0].best).toHaveLength(3);
  });
});

describe('summarise (pure)', () => {
  const row = (over = {}) => parseSubmission(reply(over));

  test('empty survey', () => {
    const s = summarise([]);
    expect(s.total).toBe(0);
    expect(s.company.recommend.enps).toBeNull();
    expect(s.company.overall.average).toBeNull();
    expect(s.company.best).toBeNull();
  });

  test('eNPS = % promoters − % detractors', () => {
    const rows = [9, 10, 7, 8, 0, 6, 3, 10].map((r) => {
      const x = row();
      x.company.recommend = r;
      return x;
    });
    const { recommend } = summarise(rows).company;
    expect(recommend.promoters).toBe(3);
    expect(recommend.passives).toBe(2);
    expect(recommend.detractors).toBe(3);
    expect(recommend.enps).toBe(0);
  });

  test('text is hidden until 3 people answered, per person', () => {
    const rows = [row(), row(), row()];
    rows[0].people[1] = { key: 'shyam', frequency: 'never' };
    const s = summarise(rows);
    expect(s.company.best).toHaveLength(3);
    const shyam = s.people.find((p) => p.key === 'shyam');
    expect(shyam.ratedBy).toBe(2);
    expect(shyam.best).toBeNull();
    expect(shyam.better).toBeNull();
    expect(shyam.frequency).toEqual({ daily: 2, weekly: 0, rarely: 0, never: 1 });
    expect(s.people.find((p) => p.key === 'herald').best).toHaveLength(3);
  });

  test('"never" answers do not drag averages', () => {
    const rows = [row(), row(), row()];
    rows[2].people[0] = { key: 'herald', frequency: 'never' };
    expect(summarise(rows).people[0].supportive.average).toBe(4);
  });

  test('empty text answers are left out', () => {
    const rows = [row(), row(), row()];
    rows[0].company.change = '';
    expect(summarise(rows).company.change).toHaveLength(2);
  });

  test('istDay uses India time', () => {
    expect(istDay(new Date('2026-12-05T20:00:00Z'))).toBe('2026-12-06');
  });
});
