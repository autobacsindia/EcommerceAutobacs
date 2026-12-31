/**
 * Who has the customer after a call (services/calls/callOwnership.js) and the one open
 * call back per customer (repositories/phoneCallRepository.js mergeCallbacks), through
 * the real Exotel webhook:
 *   - whoever answers takes a customer nobody has; two people at once → one owner;
 *   - somebody else's customer never moves, and that owner is told once;
 *   - a replayed or late report changes nothing; a half-finished one is finished later;
 *   - no answerer, an admin, a closed lead, a staff caller → nobody takes them;
 *   - the switch is off unless CALL_OWNERSHIP=on;
 *   - a customer who rings three times and is missed three times is ONE call back.
 */
import request from 'supertest';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: SalesRep } = await import('../models/SalesRep.js');
const { default: PhoneCall } = await import('../models/PhoneCall.js');
const { default: WorkspaceNotification } = await import('../models/WorkspaceNotification.js');
const { default: phoneCalls } = await import('../repositories/phoneCallRepository.js');
const { default: leadRepository } = await import('../repositories/leadRepository.js');
const { default: salesReps } = await import('../repositories/salesRepRepository.js');
const { _resetStaffCache, listCalls, markCalledBack } = await import('../services/calls/callLogService.js');
const { settleCallOwnership, retryCallOwnership, CLAIM_MS } = await import('../services/calls/callOwnership.js');
const { callReport } = await import('../services/calls/callReport.js');
const { runLeadAutoAssignSweep } = await import('../services/leadAutoAssign/index.js');

jest.setTimeout(120000);
const TOKEN = 'test-exotel-token-0123456789abcdef';
const ENV = { ...process.env };
const RAVI = '09876543210';
const RAVI10 = '9876543210';

let n = 0;
const staff = (name, phone, extra = {}, role = 'staff') => {
  n += 1;
  return User.create({
    name, phone, email: `own${n}@autobacs.test`, passwordHash: 'x', role,
    ...(role === 'staff' && { staff: { active: true, isHead: false, team: 'sales', ...extra } }),
  });
};
const send = (stage, params) => request(app).get(`/api/v1/webhooks/exotel/${TOKEN}/${stage}`).query(params);
const answered = (sid, by, extra = {}) => send('end', {
  CallSid: sid, CallFrom: RAVI, CallTo: '04954268961', StartTime: '2026-12-17 11:00:00',
  DialCallStatus: 'completed', DialCallDuration: '60', DialWhomNumber: by, ...extra,
});
const missed = (sid, time, extra = {}) => send('end', {
  CallSid: sid, CallFrom: RAVI, CallTo: '04954268961', StartTime: `2026-12-17 ${time}`, DialCallStatus: 'no-answer', DialCallDuration: '0', ...extra,
});
const row = (sid) => PhoneCall.findById(`exotel:${sid}`).lean();
const ownerOf = async (phone = RAVI10) => (await Lead.findOne({ phone }).populate('assignedRep', 'name user').lean())?.assignedRep || null;
const lead = (over = {}) => Lead.create({
  identityKey: `phone:${RAVI10}`, phone: RAVI10, name: 'Ravi Kumar', status: 'new',
  sources: [{ type: 'consultation' }], primarySource: 'consultation', ...over,
});

let akash; let nevin;
beforeEach(async () => {
  process.env.EXOTEL_WEBHOOK_TOKEN = TOKEN;
  process.env.CALL_OWNERSHIP = 'on';
  _resetStaffCache();
  for (const m of ['log', 'warn', 'error']) jest.spyOn(console, m).mockImplementation(() => {});
  akash = await staff('Akash Raj', '9895503605');
  nevin = await staff('Nevin', '9000000003');
});
afterEach(() => { jest.restoreAllMocks(); });
afterAll(() => { process.env = ENV; });

describe('who has the customer after an answered call', () => {
  it('a new caller: a lead is made and the answerer has it, once, however often it is reported', async () => {
    for (let i = 0; i < 3; i += 1) expect((await answered('own10001', '9895503605')).status).toBe(200);
    await Promise.all([answered('own10001', '9895503605'), answered('own10001', '9895503605')]);
    const leads = await Lead.find().lean();
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ phone: RAVI10, primarySource: 'phone_call', status: 'new' });
    expect(leads[0].activities.filter((a) => a.type === 'claim')).toHaveLength(1);
    expect(String((await ownerOf()).user)).toBe(String(akash._id));
    const call = await row('own10001');
    expect(call.ownership).toMatchObject({ outcome: 'claimed', ownerName: 'Akash Raj' });
    expect(String(call.lead)).toBe(String(leads[0]._id));
  });

  it('a lead nobody has goes to the answerer; no second lead is made', async () => {
    await lead();
    await answered('own10002', '9000000003');
    expect(await Lead.countDocuments()).toBe(1);
    expect((await ownerOf()).name).toBe('Nevin');
  });

  it('somebody else\'s customer never moves, and the owner is told once', async () => {
    const rep = await salesReps.findOrCreateForUser(nevin);
    await lead({ assignedRep: rep._id });
    await answered('own10003', '9895503605');
    await answered('own10003', '9895503605');
    expect((await ownerOf()).name).toBe('Nevin');
    expect((await row('own10003')).ownership).toMatchObject({ outcome: 'kept', ownerName: 'Nevin' });
    const told = await WorkspaceNotification.find({ kind: 'call_answered' }).lean();
    expect(told).toHaveLength(1);
    expect(String(told[0].user)).toBe(String(nevin._id));
    expect(JSON.stringify(told[0])).not.toContain(RAVI10);
    expect(JSON.stringify(told[0])).not.toContain('Kumar');
  });

  it('two calls from one customer answered at the same moment by two people: one owner', async () => {
    await lead();
    await Promise.all([answered('own10004', '9895503605'), answered('own10005', '9000000003')]);
    const outcomes = (await PhoneCall.find().lean()).map((c) => c.ownership.outcome).sort();
    expect(outcomes).toEqual(['claimed', 'kept']);
    expect((await Lead.findOne().lean()).activities.filter((a) => a.type === 'claim')).toHaveLength(1);
  });

  it('nobody takes them: unknown answerer, an admin, a closed lead, a staff caller', async () => {
    await staff('Boss', '9111111111', {}, 'admin');
    _resetStaffCache();
    await answered('own10006', '9222222222');
    expect((await row('own10006')).ownership.outcome).toBe('unknown_answerer');
    await answered('own10007', '9111111111');
    expect((await row('own10007')).ownership.outcome).toBe('not_sales');
    expect(await Lead.countDocuments()).toBe(0);
    await lead({ status: 'won' });
    await answered('own10008', '9895503605');
    expect((await row('own10008')).ownership.outcome).toBe('closed');
    expect((await Lead.findOne().lean())).toMatchObject({ status: 'won', assignedRep: null });
    await answered('own10009', '9895503605', { CallFrom: '09000000003' });
    expect((await row('own10009')).ownership.outcome).toBe('no_customer');
  });

  it('does nothing while the switch is off', async () => {
    delete process.env.CALL_OWNERSHIP;
    await answered('own10010', '9895503605');
    expect(await Lead.countDocuments()).toBe(0);
    expect(await SalesRep.countDocuments()).toBe(0);
    expect((await row('own10010')).ownership.outcome).toBeNull();
  });

  it('a database error never loses the call; the sweep finishes it once the claim expires', async () => {
    await lead();
    const broken = jest.spyOn(leadRepository, 'claimForTeam').mockRejectedValueOnce(new Error('blip'));
    const at = new Date();
    expect((await answered('own10011', '9895503605', { StartTime: '' })).status).toBe(200);
    broken.mockRestore();
    expect((await row('own10011')).ownership.outcome).toBeNull();
    expect(await settleCallOwnership('exotel:own10011')).toBeNull(); // still held
    expect(await retryCallOwnership(new Date(at.getTime() + CLAIM_MS + 60_000))).toBe(1);
    expect((await ownerOf()).name).toBe('Akash Raj');
    expect(await retryCallOwnership(new Date(at.getTime() + 2 * CLAIM_MS + 60_000))).toBe(0);
  });
});

describe('one open call back per customer', () => {
  it('three misses are one call back with three tries, in whatever order they are recorded', async () => {
    await missed('cb100001', '11:00:00');
    await missed('cb100003', '11:20:00');
    await missed('cb100002', '11:10:00');
    await missed('cb100003', '11:20:00'); // replay
    const open = await PhoneCall.find({ 'callback.needed': true }).lean();
    expect(open.map((c) => c.callId)).toEqual(['cb100003']);
    expect(open[0].callback.attempts).toBe(3);
    expect((await row('cb100001')).callback).toMatchObject({ how: 'called_again', needed: false });
    // Due 15 office minutes after the miss.
    expect(open[0].callback.dueAt.toISOString()).toBe('2026-12-17T06:05:00.000Z');
    const seen = (await listCalls(akash, { view: 'callback' }, { now: new Date('2026-12-17T06:10:00Z') })).calls;
    expect(seen[0].callback).toMatchObject({ late: true, attempts: 3 });
  });

  it('the count starts again after somebody spoke to them', async () => {
    await missed('cb200001', '11:00:00');
    await answered('cb200002', '9895503605', { StartTime: '2026-12-17 11:05:00' });
    await missed('cb200003', '11:30:00');
    expect((await row('cb200003')).callback).toMatchObject({ needed: true, attempts: 1 });
  });

  it('two customers never merge, nor do callers whose number is hidden', async () => {
    await missed('cb300001', '11:00:00');
    await missed('cb300002', '11:01:00', { CallFrom: '09811111111' });
    await missed('cb300003', '11:02:00', { CallFrom: 'anonymous' });
    await missed('cb300004', '11:03:00', { CallFrom: 'anonymous' });
    expect(await PhoneCall.countDocuments({ 'callback.needed': true })).toBe(4);
  });

  it('goes to whoever has the customer, not to whoever was rung', async () => {
    const rep = await salesReps.findOrCreateForUser(nevin);
    await lead({ assignedRep: rep._id });
    await missed('cb400001', '11:00:00', { DialWhomNumber: '9895503605' });
    expect((await row('cb400001')).callback).toMatchObject({ needed: true, ownerName: 'Nevin' });
  });

  it('not called back in time: the GTM head is told once', async () => {
    process.env.LEAD_AUTO_ASSIGN = 'off';
    const head = await staff('Head', '9000000009', { isHead: true });
    await missed('cb500001', '11:00:00');
    const pops = [];
    const deps = { send: async (r, m) => { pops.push({ to: String(r[0].userId), title: m.title }); }, notify: async () => ({}) };
    const late = () => pops.filter((p) => /not called back in time/.test(p.title));
    await runLeadAutoAssignSweep(new Date('2026-12-17T05:40:00Z'), deps);
    expect(late()).toHaveLength(0);
    await runLeadAutoAssignSweep(new Date('2026-12-17T05:46:00Z'), deps);
    await runLeadAutoAssignSweep(new Date('2026-12-17T05:47:00Z'), deps);
    expect(late()).toEqual([{ to: String(head._id), title: '1 missed call was not called back in time' }]);
    expect(await phoneCalls.claimEscalation('exotel:cb500001', new Date())).toBe(false);
  });

  it('"no answer" keeps it open and due an hour later, a double click is one try, "we spoke" closes it', async () => {
    await missed('cb600001', '11:00:00');
    const now = new Date('2026-12-17T05:40:00Z');
    const id = 'exotel:cb600001';
    await Promise.all([markCalledBack(akash, id, { result: 'no_answer', now }), markCalledBack(akash, id, { result: 'no_answer', now })]);
    const later = await markCalledBack(akash, id, { result: 'no_answer', now: new Date(now.getTime() + 3600_000) });
    expect(later.callback).toMatchObject({ needed: true, late: false, noAnswer: { count: 2, byName: 'Akash Raj' } });
    expect((await row('cb600001')).callback.dueAt.toISOString()).toBe('2026-12-17T07:40:00.000Z');
    await expect(markCalledBack(akash, id, { result: 'maybe', now })).rejects.toMatchObject({ statusCode: 400 });
    expect((await markCalledBack(akash, id, { now })).callback).toMatchObject({ needed: false, how: 'button' });
    await markCalledBack(akash, id, { result: 'no_answer', now: new Date(now.getTime() + 2 * 3600_000) });
    expect((await row('cb600001')).callback).toMatchObject({ needed: false });
  });
});

describe('the calls report', () => {
  it('counts answers, misses and call backs per person; the head and the admin only', async () => {
    const head = await staff('Head', '9000000009', { isHead: true });
    await answered('rp100001', '9895503605');
    await answered('rp100002', '9895503605', { CallFrom: '09811111111', DialCallDuration: '120' });
    await answered('rp100003', '9222222222', { CallFrom: '09822222222' });
    await answered('rp100004', '9895503605', { CallFrom: '09000000003' }); // a colleague: not a customer
    await missed('rp100005', '12:00:00', { CallFrom: '09833333333' });
    await missed('rp100006', '12:10:00', { CallFrom: '09844444444' });
    await missed('rp100007', '12:00:00', { CallFrom: '09855555555', StartTime: '2026-12-18 00:10:00' }); // the next day in India
    await markCalledBack(nevin, 'exotel:rp100005', { result: 'no_answer', now: new Date('2026-12-17T06:35:00Z') });
    await markCalledBack(nevin, 'exotel:rp100005', { now: new Date('2026-12-17T06:40:00Z') });
    // First tried 50 minutes late, then reached: late, although the second try was "in time".
    await missed('rp100008', '13:00:00', { CallFrom: '09866666666' });
    await markCalledBack(nevin, 'exotel:rp100008', { result: 'no_answer', now: new Date('2026-12-17T08:35:00Z') });
    await markCalledBack(nevin, 'exotel:rp100008', { now: new Date('2026-12-17T08:45:00Z') });
    const day = { from: '2026-12-17', to: '2026-12-17' };
    const r = await callReport(head, day, { now: new Date('2026-12-18T06:00:00Z') });
    expect(r.totals).toEqual({ calls: 6, answered: 3, missed: 3, answeredPercent: 50, stillWaiting: 1, calledBackInTime: 1, calledBackLate: 1 });
    expect(r.missedByHour).toEqual([{ hour: 12, calls: 2 }, { hour: 13, calls: 1 }]);
    expect(r.people).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Akash Raj', answered: 2, talkSec: 180 }),
      expect.objectContaining({ name: 'Nevin', answered: 0, calledBack: 2, noAnswer: 2 }),
      expect.objectContaining({ id: null, name: 'Not identified', answered: 1 }),
    ]));
    expect((await callReport(head, { from: '2026-12-01', to: '2026-12-02' })).totals).toMatchObject({ calls: 0, answeredPercent: null });
    await expect(callReport(akash, day)).rejects.toMatchObject({ statusCode: 403 });
    for (const bad of [{ from: '2026-02-31', to: '2026-03-01' }, { from: '2026-12-18', to: '2026-12-17' }, { from: '2026-01-01', to: '2026-12-17' }]) {
      await expect(callReport(head, bad)).rejects.toMatchObject({ statusCode: 400 });
    }
  });
});
