/**
 * Exotel phone calls → the call log → the Calls page, through the REAL app:
 *   - the webhook: secret token checked (unset 503, wrong 404, never 200), one row per
 *     CallSid however often Exotel reports it, reports in any order, no CallSid 400;
 *   - who: the salesperson Exotel rang (by their phone), the caller's lead / order name,
 *     the caller's usual salesperson;
 *   - "To call back": a missed call opens it, a later answered call or the button closes
 *     it, a replay never reopens it, a caller who hung up in the greeting lands there;
 *   - the panel API: 401 / 403 gate, own calls vs everyone's, cursor pages, recordings
 *     (no keys → 503, someone else's → 403, from Exotel with Basic auth, never a foreign
 *     host), the badges, and a lead's calls and orders.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: Order } = await import('../models/Order.js');
const { default: PhoneCall } = await import('../models/PhoneCall.js');
const {
  _resetStaffCache, listCalls, callsForPhone, callsSummary, startOfTodayIST,
} = await import('../services/calls/callLogService.js');
const { parseExotelPassthru, parseExotelTime, recordingTarget } = await import('../services/calls/exotelProvider.js');
const { tokenMatches } = await import('../middleware/exotelWebhook.js');

jest.setTimeout(120000);

const TOKEN = 'test-exotel-token-0123456789abcdef';
const HOOK = `/api/v1/webhooks/exotel/${TOKEN}`;
const CALLS = '/api/v1/staff/calls';
const PASSWORD = 'SecurePass123!';
const AKASH_PHONE = '09895503605';
const NEVIN_PHONE = '09000000003';
const RAVI = '09876543210';
const ENV = { ...process.env };

let n = 0;
async function person(role, staff, phone = '9000000001', name = null) {
  n += 1;
  const email = `calls${n}@autobacs.test`;
  const user = await User.create({
    name: name || `${role} ${n}`, email, phone, passwordHash: await bcrypt.hash(PASSWORD, 4), role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  const token = cookie ? cookie.split(';')[0].slice('accessToken='.length) : res.body.accessToken;
  return { user, token };
}
const sales = (phone, name, extra = {}) => person('staff', { team: 'sales', ...extra }, phone, name);
const get = (token, path) => request(app).get(`${CALLS}${path}`).set('Authorization', `Bearer ${token}`);
const post = (token, path) => request(app).post(`${CALLS}${path}`).set('Authorization', `Bearer ${token}`).send({});

const report = (stage, params) => request(app).get(`${HOOK}/${stage}`).query(params);
const endReport = (sid, extra = {}) => report('end', {
  CallSid: sid, CallFrom: RAVI, CallTo: '04954268961', StartTime: '2026-12-17 10:15:00',
  DialCallStatus: 'completed', DialCallDuration: '185', DialWhomNumber: AKASH_PHONE,
  RecordingUrl: 'https://recordings.exotel.com/roavion1/abc.mp3', ...extra,
});
const missedReport = (sid, extra = {}) => endReport(sid, {
  DialCallStatus: 'no-answer', DialCallDuration: '0', RecordingUrl: '', ...extra,
});

beforeEach(() => {
  process.env.EXOTEL_WEBHOOK_TOKEN = TOKEN;
  delete process.env.EXOTEL_API_KEY;
  delete process.env.EXOTEL_API_TOKEN;
  _resetStaffCache();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); });
afterAll(() => { process.env = ENV; });

describe('parsing Exotel', () => {
  it('reads IST times, answered vs missed, and refuses a report with no CallSid', () => {
    expect(parseExotelTime('2026-12-17 10:15:00').toISOString()).toBe('2026-12-17T04:45:00.000Z');
    expect(parseExotelTime('yesterday')).toBeNull();
    const done = parseExotelPassthru({ CallSid: 'abc123def', DialCallStatus: 'completed', DialCallDuration: '40' }, 'end');
    expect(done.answered).toBe(true);
    expect(parseExotelPassthru({ CallSid: 'abc123def', DialCallStatus: 'busy' }, 'end').answered).toBe(false);
    expect(parseExotelPassthru({ CallSid: 'abc123def' }, 'start').answered).toBeNull();
    expect(parseExotelPassthru({ CallSid: 'abc123def', RecordingUrl: 'http://x/y.mp3' }, 'end').recordingUrl).toBeNull();
    expect(parseExotelPassthru({}, 'end')).toBeNull();
    expect(parseExotelPassthru({ CallSid: 'bad sid!' }, 'end')).toBeNull();
  });

  it('reads who answered from the legs, never from the phone rung last', () => {
    const leg = (Number, OnCallDuration) => ({ Number, OnCallDuration });
    const parse = (extra) => parseExotelPassthru({
      CallSid: 'abc123def', DialCallStatus: 'completed', DialCallDuration: '40', DialWhomNumber: NEVIN_PHONE, ...extra,
    }, 'end');
    // Both phones rang, Akash talked, Nevin was dialled last.
    expect(parse({ Legs: [leg(AKASH_PHONE, '40'), leg(NEVIN_PHONE, '0')] })).toMatchObject({ agentPhoneRaw: AKASH_PHONE, rungCount: 2 });
    // The same report as flat form keys.
    expect(parse({
      'Legs[0][Number]': AKASH_PHONE, 'Legs[0][OnCallDuration]': '40', 'Legs[1][Number]': NEVIN_PHONE, 'Legs[1][OnCallDuration]': '0',
    }).agentPhoneRaw).toBe(AKASH_PHONE);
    // Two with talk time, or none: unknown, not a guess.
    expect(parse({ Legs: [leg(AKASH_PHONE, '40'), leg(NEVIN_PHONE, '3')] }).agentPhoneRaw).toBe('');
    expect(parse({ Legs: [leg(AKASH_PHONE, '0'), leg(NEVIN_PHONE, '0')] })).toMatchObject({ answered: true, agentPhoneRaw: '' });
    // Talk time on a leg is an answered call even when the dial status says otherwise.
    expect(parse({ DialCallStatus: '', DialCallDuration: '', Legs: [leg(AKASH_PHONE, '12')] })).toMatchObject({ answered: true, durationSec: 12 });
    // No legs (one phone at a time): the phone rung last is who answered.
    expect(parse({})).toMatchObject({ agentPhoneRaw: NEVIN_PHONE, rungCount: 1 });
    // Junk legs do not throw.
    expect(parse({ Legs: 'x' }).agentPhoneRaw).toBe(NEVIN_PHONE);
    expect(parse({ Legs: [null, 'x'] }).answered).toBe(true);
  });

  it('only fetches recordings from Exotel (with the key) or its S3 bucket (without)', () => {
    expect(recordingTarget('https://recordings.exotel.com/a.mp3').withAuth).toBe(true);
    expect(recordingTarget('https://s3-ap-southeast-1.amazonaws.com/exotelrecordings/roavion1/a.mp3').withAuth).toBe(false);
    expect(recordingTarget('https://s3-ap-southeast-1.amazonaws.com/someone-else/a.mp3')).toBeNull();
    expect(recordingTarget('https://evil.example.com/exotel.com/a.mp3')).toBeNull();
    expect(recordingTarget('https://exotel.com.evil.example/a.mp3')).toBeNull();
    expect(recordingTarget('http://recordings.exotel.com/a.mp3')).toBeNull();
    expect(recordingTarget('https://user:pw@recordings.exotel.com/a.mp3')).toBeNull();
  });

  it('compares the token in constant time and never matches an empty one', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(tokenMatches('x', TOKEN)).toBe(false);
    expect(tokenMatches('', '')).toBe(false);
  });

  it('knows midnight in India', () => {
    expect(startOfTodayIST(new Date('2026-12-17T20:00:00Z')).toISOString()).toBe('2026-12-17T18:30:00.000Z');
  });
});

describe('the Exotel webhook', () => {
  it('refuses every report while the token is not set, and never answers 200 to a wrong token', async () => {
    delete process.env.EXOTEL_WEBHOOK_TOKEN;
    expect((await endReport('sid0001')).status).toBe(503);
    process.env.EXOTEL_WEBHOOK_TOKEN = 'too-short';
    expect((await request(app).get('/api/v1/webhooks/exotel/too-short/end').query({ CallSid: 'sid0001' })).status).toBe(503);
    process.env.EXOTEL_WEBHOOK_TOKEN = TOKEN;
    const wrong = await request(app).get('/api/v1/webhooks/exotel/not-the-token-0123456789abcdef/end').query({ CallSid: 'sid0001' });
    expect(wrong.status).toBe(404);
    expect((await request(app).get('/api/v1/webhooks/exotel').query({ CallSid: 'sid0001' })).status).toBe(404);
    expect((await report('middle', { CallSid: 'sid0001' })).status).toBe(404);
    expect((await report('end', {})).status).toBe(400);
    expect(await PhoneCall.countDocuments()).toBe(0);
  });

  it('writes ONE call however often Exotel reports it, with who answered and who called', async () => {
    const akash = await sales(AKASH_PHONE, 'Akash Raj');
    await Lead.create({ name: 'Ravi Kumar', phone: '9876543210', identityKey: 'phone:9876543210', status: 'new' });
    expect((await endReport('sid1001')).status).toBe(200);
    expect((await endReport('sid1001')).status).toBe(200);
    const rows = await PhoneCall.find().lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      _id: 'exotel:sid1001', status: 'answered', durationSec: 185, callerPhone: '9876543210',
      agentName: 'Akash Raj', customerName: 'Ravi Kumar', recordingUrl: 'https://recordings.exotel.com/roavion1/abc.mp3',
    });
    expect(String(rows[0].agent)).toBe(String(akash.user._id));
    expect(rows[0].callback.needed).toBe(false);
    expect(rows[0].startedAt.toISOString()).toBe('2026-12-17T04:45:00.000Z');
  });

  it('accepts a POSTed form report too', async () => {
    const res = await request(app).post(`${HOOK}/end`).type('form')
      .send({ CallSid: 'sid1002', CallFrom: RAVI, DialCallStatus: 'completed', DialCallDuration: '10' });
    expect(res.status).toBe(200);
    expect((await PhoneCall.findById('exotel:sid1002').lean()).status).toBe('answered');
  });

  it('never moves a call backwards when the start report arrives after the end one', async () => {
    await sales(AKASH_PHONE, 'Akash Raj');
    await endReport('sid2001');
    await report('start', { CallSid: 'sid2001', CallFrom: RAVI, StartTime: '2026-12-17 10:15:00' });
    const row = await PhoneCall.findById('exotel:sid2001').lean();
    expect(row.status).toBe('answered');
    expect(row.callback.needed).toBe(false);

    await report('start', { CallSid: 'sid2002', CallFrom: RAVI, StartTime: '2026-12-17 11:00:00' });
    expect((await PhoneCall.findById('exotel:sid2002').lean()).status).toBe('ringing');
    await endReport('sid2002', { StartTime: '2026-12-17 11:00:00' });
    expect((await PhoneCall.findById('exotel:sid2002').lean()).status).toBe('answered');
  });

  it('gives a missed call to the salesperson rung; a later answered call closes it; a replay never reopens it', async () => {
    const nevin = await sales(NEVIN_PHONE, 'Nevin');
    await sales(AKASH_PHONE, 'Akash Raj');
    await missedReport('sid3001', { DialWhomNumber: NEVIN_PHONE, StartTime: '2026-12-17 09:00:00' });
    let row = await PhoneCall.findById('exotel:sid3001').lean();
    expect(row.status).toBe('missed');
    expect(row.callback).toMatchObject({ needed: true, ownerName: 'Nevin' });
    expect(String(row.callback.owner)).toBe(String(nevin.user._id));

    await endReport('sid3002', { StartTime: '2026-12-17 09:30:00' }); // Akash answers Ravi later
    row = await PhoneCall.findById('exotel:sid3001').lean();
    expect(row.callback).toMatchObject({ needed: false, how: 'answered_later', doneByName: 'Akash Raj' });

    await missedReport('sid3001', { DialWhomNumber: NEVIN_PHONE, StartTime: '2026-12-17 09:00:00' }); // replay
    expect((await PhoneCall.findById('exotel:sid3001').lean()).callback.needed).toBe(false);
  });

  it('remembers the caller\'s usual salesperson and gives them a miss nobody was rung for', async () => {
    const akash = await sales(AKASH_PHONE, 'Akash Raj');
    await endReport('sid4001', { StartTime: '2026-12-16 10:00:00' });
    // Caller hung up during the greeting: only the start report, never an end one.
    await report('start', { CallSid: 'sid4002', CallFrom: RAVI, StartTime: '2026-12-17 10:00:00' });
    const row = await PhoneCall.findById('exotel:sid4002').lean();
    expect(row.usualAgentName).toBe('Akash Raj');
    expect(String(row.callback.owner)).toBe(String(akash.user._id));

    // Still ringing a minute later: not on "To call back" yet. Ten minutes on: it is.
    const at = (min) => new Date(new Date('2026-12-17T04:30:00Z').getTime() + min * 60_000);
    expect((await listCalls(akash.user, { view: 'callback' }, { now: at(1) })).calls).toHaveLength(0);
    const later = await listCalls(akash.user, { view: 'callback' }, { now: at(15) });
    expect(later.calls.map((c) => c.id)).toEqual(['exotel:sid4002']);
    expect(later.calls[0].status).toBe('missed');
  });
});

describe('several phones rung at once', () => {
  const legs = (...rows) => Object.fromEntries(rows.flatMap(([number, sec], i) => [
    [`Legs[${i}][Number]`, number], [`Legs[${i}][OnCallDuration]`, String(sec)],
  ]));

  it('credits the call to whoever talked, through the real query string', async () => {
    const akash = await sales(AKASH_PHONE, 'Akash Raj');
    await sales(NEVIN_PHONE, 'Nevin');
    await endReport('sidLegs1', { DialWhomNumber: NEVIN_PHONE, ...legs([AKASH_PHONE, 185], [NEVIN_PHONE, 0]) });
    const row = await PhoneCall.findById('exotel:sidLegs1').lean();
    expect(String(row.agent)).toBe(String(akash.user._id));
    expect(row).toMatchObject({ status: 'answered', agentName: 'Akash Raj', rungCount: 2 });
  });

  it('nobody answered: the call back is for anyone, not for whoever was rung last', async () => {
    await sales(AKASH_PHONE, 'Akash Raj');
    const nevin = await sales(NEVIN_PHONE, 'Nevin');
    await missedReport('sidLegs2', { DialWhomNumber: NEVIN_PHONE, ...legs([AKASH_PHONE, 0], [NEVIN_PHONE, 0]) });
    const row = await PhoneCall.findById('exotel:sidLegs2').lean();
    expect(row).toMatchObject({ status: 'missed', agent: null, rungCount: 2 });
    expect(row.callback).toMatchObject({ needed: true, owner: null });
    const seen = (await listCalls(nevin.user, { view: 'callback' })).calls;
    expect(seen.map((c) => [c.id, c.rungCount])).toEqual([['exotel:sidLegs2', 2]]);
  });

  it('five customers at once are five calls, each with its own salesperson', async () => {
    const phones = [AKASH_PHONE, NEVIN_PHONE, '09000000004', '09000000005', '09000000006'];
    for (const [i, p] of phones.entries()) await sales(p, `Seller ${i}`);
    const sent = await Promise.all(phones.flatMap((p, i) => [1, 2].map(() => endReport(`sidMany${i}`, {
      CallFrom: `0981111111${i}`, DialWhomNumber: phones[4], ...legs(...phones.map((q) => [q, q === p ? 30 : 0])),
    }))));
    expect(sent.every((r) => r.status === 200)).toBe(true);
    const rows = await PhoneCall.find().sort({ _id: 1 }).lean();
    expect(rows.map((r) => r.agentName)).toEqual(['Seller 0', 'Seller 1', 'Seller 2', 'Seller 3', 'Seller 4']);
  });

  it('an answered call never becomes missed, whichever report comes last', async () => {
    await sales(AKASH_PHONE, 'Akash Raj');
    await endReport('sidLegs3');
    await missedReport('sidLegs3');
    let row = await PhoneCall.findById('exotel:sidLegs3').lean();
    expect(row).toMatchObject({ status: 'answered', durationSec: 185, agentName: 'Akash Raj' });
    expect(row.callback.needed).toBe(false);

    await missedReport('sidLegs4');
    await endReport('sidLegs4');
    row = await PhoneCall.findById('exotel:sidLegs4').lean();
    expect(row.status).toBe('answered');
    expect(row.callback.needed).toBe(false);
  });
});

describe('callers who are not customers', () => {
  it('a salesperson redialling the business number: logged, no lead, no call back, not counted', async () => {
    const akash = await sales(AKASH_PHONE, 'Akash Raj');
    const head = await sales('09000000009', 'Head', { isHead: true });
    await Lead.create({ name: 'Wrong Person', phone: '9895503605', identityKey: 'phone:9895503605', status: 'new' });
    await missedReport('sidStaff1', { CallFrom: AKASH_PHONE, DialWhomNumber: NEVIN_PHONE });
    const row = await PhoneCall.findById('exotel:sidStaff1').lean();
    expect(row).toMatchObject({ internal: true, lead: null, customerName: 'Staff: Akash Raj' });
    expect(row.callback.needed).toBe(false);
    expect((await listCalls(akash.user, { view: 'callback' })).calls).toHaveLength(0);
    expect(await callsSummary(head.user, { now: new Date('2026-12-17T12:00:00Z') })).toMatchObject({ toCallBack: 0, missedToday: 0 });
  });

  it('our own number as the caller is an unknown customer, not one shared person', async () => {
    await sales(AKASH_PHONE, 'Akash Raj');
    const { SUPPORT_PHONE_DISPLAY } = await import('../config/company.js');
    await missedReport('sidOwn1', { CallFrom: SUPPORT_PHONE_DISPLAY, StartTime: '2026-12-17 09:00:00' });
    await endReport('sidOwn2', { CallFrom: SUPPORT_PHONE_DISPLAY, StartTime: '2026-12-17 09:30:00' });
    const [miss, answered] = await PhoneCall.find().sort({ _id: 1 }).lean();
    expect(miss).toMatchObject({ callerPhone: null, internal: false, usualAgent: null });
    expect(miss.callback.needed).toBe(true); // a different customer answering later must not close it
    expect(answered.usualAgent).toBeNull();
  });
});

describe('the Calls page API', () => {
  async function seedThree() {
    const akash = await sales(AKASH_PHONE, 'Akash Raj');
    const nevin = await sales(NEVIN_PHONE, 'Nevin');
    const sent = [
      await endReport('sidAkash1', { StartTime: '2026-12-17 09:00:00', CallFrom: '09811111111' }),
      await endReport('sidAkash2', { StartTime: '2026-12-17 09:10:00', CallFrom: '09822222222' }),
      await endReport('sidAkash3', { StartTime: '2026-12-17 09:20:00', CallFrom: '09833333333' }),
      await missedReport('sidNevin1', { StartTime: '2026-12-17 09:30:00', CallFrom: '09844444444', DialWhomNumber: NEVIN_PHONE }),
    ];
    expect(sent.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    return { akash, nevin };
  }

  it('is for the GTM team and the admin only', async () => {
    expect((await request(app).get(CALLS)).status).toBe(401);
    const accounts = await person('staff', { team: 'accounts' });
    expect((await get(accounts.token, '')).status).toBe(403);
    const customer = await person('customer');
    expect((await get(customer.token, '')).status).toBe(403);
  });

  it('shows a salesperson their own calls, the head everyone\'s, in cursor pages with no repeats', async () => {
    const { akash, nevin } = await seedThree();
    const head = await sales('09000000009', 'Head', { isHead: true });

    const mine = await get(akash.token, '?limit=2');
    expect(mine.status).toBe(200);
    expect(mine.body.calls.map((c) => c.id)).toEqual(['exotel:sidAkash3', 'exotel:sidAkash2']);
    expect(mine.body.seesAll).toBe(false);
    const next = await get(akash.token, `?limit=2&cursor=${mine.body.nextCursor}`);
    expect(next.body.calls.map((c) => c.id)).toEqual(['exotel:sidAkash1']);
    expect(next.body.nextCursor).toBeNull();
    // A salesperson's agent filter is ignored: still only their own.
    expect((await get(akash.token, `?agent=${nevin.user._id}`)).body.calls).toHaveLength(3);

    const all = await get(head.token, '');
    expect(all.body.calls).toHaveLength(4);
    expect((await get(head.token, `?agent=${nevin.user._id}`)).body.calls.map((c) => c.id)).toEqual(['exotel:sidNevin1']);
    expect((await get(head.token, '?status=missed')).body.calls.map((c) => c.id)).toEqual(['exotel:sidNevin1']);
    expect((await get(head.token, '?status=answered')).body.calls).toHaveLength(3);
    // The recording link itself never reaches a browser.
    expect(JSON.stringify(all.body)).not.toContain('recordings.exotel.com');
    expect((await get(akash.token, '/people')).status).toBe(403);
    expect((await get(head.token, '/people')).body.people.length).toBeGreaterThanOrEqual(3);
  });

  it('"Called back": only for its owner (or the head), and clicking twice is harmless', async () => {
    const { akash, nevin } = await seedThree();
    const callback = await get(nevin.token, '?view=callback');
    expect(callback.body.calls.map((c) => c.id)).toEqual(['exotel:sidNevin1']);
    expect((await get(akash.token, '?view=callback')).body.calls).toHaveLength(0);

    expect((await post(akash.token, '/exotel:sidNevin1/called-back')).status).toBe(403);
    const done = await post(nevin.token, '/exotel:sidNevin1/called-back');
    expect(done.status).toBe(200);
    expect(done.body.call.callback).toMatchObject({ needed: false, how: 'button', doneByName: 'Nevin' });
    expect((await post(nevin.token, '/exotel:sidNevin1/called-back')).status).toBe(200);
    expect((await post(nevin.token, '/exotel:nope/called-back')).status).toBe(404);
    expect((await get(nevin.token, '?view=callback')).body.calls).toHaveLength(0);
  });

  it('counts the badges', async () => {
    const { nevin } = await seedThree();
    const head = await sales('09000000009', 'Head', { isHead: true });
    const now = new Date('2026-12-17T12:00:00Z');
    expect(await callsSummary(head.user, { now })).toMatchObject({ toCallBack: 1, missedToday: 1, answeredToday: 3, seesAll: true });
    expect(await callsSummary(nevin.user, { now })).toMatchObject({ toCallBack: 1, missedToday: 1, answeredToday: 0, seesAll: false });
    // The route answers the same shape.
    expect((await get(nevin.token, '/summary')).body).toMatchObject({ success: true, seesAll: false });
  });

  it('plays a recording from Exotel with the API key — only for the salesperson who took it and the head', async () => {
    const { akash, nevin } = await seedThree();
    expect((await get(akash.token, '/exotel:sidAkash1/recording')).status).toBe(503); // no keys yet
    process.env.EXOTEL_API_KEY = 'key';
    process.env.EXOTEL_API_TOKEN = 'secret';
    expect((await get(nevin.token, '/exotel:sidAkash1/recording')).status).toBe(403);
    expect((await get(nevin.token, '/exotel:sidNevin1/recording')).status).toBe(404); // no recording

    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(Buffer.from('ID3fakeaudio'), { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    );
    const res = await get(akash.token, '/exotel:sidAkash1/recording').buffer(true).parse((r, cb) => {
      const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('audio/mpeg');
    expect(res.body.toString()).toBe('ID3fakeaudio');
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://recordings.exotel.com/roavion1/abc.mp3');
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from('key:secret').toString('base64')}`);

    await PhoneCall.updateOne({ _id: 'exotel:sidAkash2' }, { $set: { recordingUrl: 'https://evil.example.com/a.mp3' } });
    expect((await get(akash.token, '/exotel:sidAkash2/recording')).status).toBe(404);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('gives a lead page the caller\'s calls and orders', async () => {
    const { akash } = await seedThree();
    await Order.collection.insertOne({
      user: null, totalAmount: 4599, status: 'delivered', createdAt: new Date('2026-12-01T00:00:00Z'),
      shippingAddress: { fullName: 'Caller One', phone: '9811111111' },
    });
    const out = await callsForPhone(akash.user, '+91 98111 11111');
    expect(out.calls.map((c) => c.id)).toEqual(['exotel:sidAkash1']);
    expect(out.orders).toEqual([expect.objectContaining({ total: 4599, status: 'delivered' })]);
    expect(out.orders[0].ref).toMatch(/^AB-/);
    const accounts = await person('staff', { team: 'accounts' });
    expect(await callsForPhone(accounts.user, '9811111111')).toBeNull();
  });
});
