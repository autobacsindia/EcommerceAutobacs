/**
 * Whose phone rings, and what the caller hears (services/calls/callRouting.js), through
 * the Exotel URLs, and the "we will call you back" WhatsApp (services/calls/callBackText.js):
 *   - a new customer rings everyone available; somebody's customer rings only them;
 *   - busy, on leave, closed: no phone rings, the message plays, the call back is theirs;
 *   - a customer belongs to the position: a new login with the old number has them;
 *   - off, a wrong token or a database error never leaves the caller with silence;
 *   - the message is sent once, never to an answered customer, never after STOP.
 */
import request from 'supertest';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: PhoneCall } = await import('../models/PhoneCall.js');
const { default: NotificationLog } = await import('../models/NotificationLog.js');
const { default: WorkspaceNotification } = await import('../models/WorkspaceNotification.js');
const { default: leadRepository } = await import('../repositories/leadRepository.js');
const { default: salesReps } = await import('../repositories/salesRepRepository.js');
const { default: optOuts } = await import('../repositories/whatsappOptOutRepository.js');
const { setAvailability } = await import('../services/calls/availability.js');
const { SAY, connectReply, customerOwner, messageFor, phonesFor } = await import('../services/calls/callRouting.js');
const { sendCallBackTexts } = await import('../services/calls/callBackText.js');
const { recordCallEvent, _resetStaffCache } = await import('../services/calls/callLogService.js');

jest.setTimeout(120000);
const TOKEN = 'test-exotel-token-0123456789abcdef';
const ENV = { ...process.env };
const OPEN = new Date('2026-12-17T05:30:00Z'); // Thursday 11:00 in India
const NIGHT = new Date('2026-12-17T17:30:00Z');
const at = (min) => new Date(OPEN.getTime() + min * 60_000);
const RAVI = '09876543210';
const RAVI10 = '9876543210';
const [AKASH, NEVIN, HEAD] = ['9895503605', '9000000003', '9000000009'];

let n = 0;
const person = (name, phone, extra = {}, role = 'staff') => {
  n += 1;
  return User.create({
    name, phone, email: `rt${n}@autobacs.test`, passwordHash: 'x', role,
    ...(role === 'staff' && { staff: { active: true, isHead: false, team: 'sales', ...extra } }),
  });
};
/** Ravi is `who`'s customer: they answered his last call. */
const answeredBy = (who, id = 'earlier01', from = RAVI) => recordCallEvent({
  provider: 'exotel', callId: id, stage: 'end', answered: true, callerRaw: from, agentPhoneRaw: who.phone,
  durationSec: 60, startedAt: at(-600),
}, { now: at(-590) });
const missed = (id, min = 0, from = RAVI) => recordCallEvent({
  provider: 'exotel', callId: id, stage: 'end', answered: false, callerRaw: from, startedAt: at(min),
}, { now: at(min) });
const ring = async (now = OPEN, callId = 'route001', from = RAVI) => {
  const out = await phonesFor({ callerPhone: from, callId }, { now });
  return { ...out, phones: [...out.phones].sort() };
};
const get = (stage, query = {}, token = TOKEN) => request(app).get(`/api/v1/webhooks/exotel/${token}/${stage}`).query(query);
const row = (id) => PhoneCall.findById(`exotel:${id}`).lean();

let akash; let nevin; let head;
beforeEach(async () => {
  process.env = { ...ENV, EXOTEL_WEBHOOK_TOKEN: TOKEN, CALL_ROUTING: 'on', CALL_OWNERSHIP: 'on' };
  _resetStaffCache();
  for (const m of ['log', 'warn', 'error']) jest.spyOn(console, m).mockImplementation(() => {});
  akash = await person('Akash Raj', AKASH);
  nevin = await person('Nevin', NEVIN);
  head = await person('Head', HEAD, { isHead: true });
});
afterEach(() => { jest.restoreAllMocks(); });
afterAll(() => { process.env = ENV; });

describe('whose phone rings', () => {
  it('a new customer: everyone available, in an order that differs from call to call', async () => {
    expect(await ring()).toEqual({ phones: [NEVIN, HEAD, AKASH], owned: false });
    await setAvailability(nevin, { status: 'busy' }, { now: OPEN });
    expect((await ring()).phones).toEqual([HEAD, AKASH]);
    const first = new Set();
    for (let i = 0; i < 20; i += 1) first.add((await phonesFor({ callerPhone: RAVI, callId: `turn${i}` }, { now: OPEN })).phones[0]);
    expect(first.size).toBe(2);
  });

  it('somebody\'s customer: only them, and nobody when they are busy or we are closed', async () => {
    await answeredBy(akash);
    expect(await ring()).toEqual({ phones: [AKASH], owned: true });
    expect((await ring(NIGHT)).phones).toEqual([]);
    await setAvailability(akash, { status: 'busy' }, { now: OPEN });
    expect(await ring()).toEqual({ phones: [], owned: true });
    expect((await ring(OPEN, 'route002', '09811111111')).phones).toEqual([NEVIN, HEAD]);
  });

  it('a lead given to somebody wins over who answered last, open or closed', async () => {
    await answeredBy(akash);
    const rep = await salesReps.findOrCreateForUser(nevin);
    await Lead.updateOne({ phone: RAVI10 }, { $set: { assignedRep: rep._id, status: 'lost' } }, { upsert: false });
    expect((await ring()).phones).toEqual([NEVIN]);
  });

  it('nobody available: no phone, never a guess', async () => {
    for (const u of [akash, nevin, head]) await setAvailability(head, { userId: String(u._id), status: 'offline' }, { now: OPEN });
    expect(await ring()).toEqual({ phones: [], owned: false });
  });

  it('one of us redialling the business number is a new call, and their own phone is left out', async () => {
    expect(await ring(OPEN, 'route003', `0${AKASH}`)).toEqual({ phones: [NEVIN, HEAD], owned: false });
  });

  it('somebody who left: whoever has their number now; an empty position rings nobody', async () => {
    await answeredBy(akash);
    await User.updateOne({ _id: akash._id }, { $set: { 'staff.active': false } });
    expect(await ring()).toEqual({ phones: [], owned: true });
    expect(await messageFor(RAVI, { now: OPEN })).toBe(SAY.NOBODY);
    _resetStaffCache();
    await missed('left0001');
    expect((await row('left0001')).callback).toMatchObject({ needed: true, owner: null });

    const next = await person('Meera', `+91${AKASH}`);
    _resetStaffCache();
    expect((await ring()).phones).toEqual([AKASH]);
    expect(String((await customerOwner(RAVI10, { now: OPEN })).person.user._id)).toBe(String(next._id));
  });
});

describe('what Exotel is told', () => {
  it('one phone, one after the other, or all at once when that is paid for', () => {
    const one = connectReply({ phones: [AKASH] });
    expect(one).toMatchObject({ destination: { numbers: [`+91${AKASH}`] }, record: true, max_conversation_duration: 4500, max_ringing_duration: 30 });
    expect(connectReply({ phones: [AKASH, NEVIN] })).not.toHaveProperty('parallel_ringing');
    process.env.CALL_PARALLEL_RING = 'on';
    expect(connectReply({ phones: [AKASH, NEVIN] }).parallel_ringing).toEqual({ activate: true, max_parallel_attempts: 2 });
    expect(connectReply({ phones: [AKASH] })).not.toHaveProperty('parallel_ringing');
    expect(connectReply({ phones: [] }).destination.numbers).toEqual([]);
  });

  it('answers the URL without writing anything', async () => {
    const res = await get('route', { CallSid: 'route010', CallFrom: RAVI });
    expect(res.status).toBe(200);
    expect(res.type).toBe('application/json');
    expect(Array.isArray(res.body.destination.numbers)).toBe(true);
    expect(await PhoneCall.countDocuments()).toBe(0);
  });

  it('off, wrong token, no call id, database down: never a 200 with no phones', async () => {
    expect((await get('route', { CallSid: 'route011' }, 'not-the-token-0123456789abcdef')).status).toBe(404);
    expect((await get('say', {}, 'not-the-token-0123456789abcdef')).status).toBe(404);
    expect((await get('route')).status).toBe(400);
    const spy = jest.spyOn(leadRepository, 'findForPhone').mockRejectedValue(new Error('down'));
    expect((await get('route', { CallSid: 'route012', CallFrom: RAVI })).status).toBe(500);
    const say = await get('say', { CallFrom: RAVI });
    expect([say.status, say.text]).toEqual([200, SAY.NOBODY]);
    spy.mockRestore();
    delete process.env.CALL_ROUTING;
    expect((await get('route', { CallSid: 'route013', CallFrom: RAVI })).status).toBe(503);
  });
});

describe('what the caller hears', () => {
  it('the exact message for a new customer; their own salesperson\'s for the rest', async () => {
    expect(SAY.NOBODY).toBe('Our customer support team will contact you shortly. Thank you for calling.');
    expect((await get('say', { CallFrom: RAVI })).text).toBe(SAY.NOBODY);
    await answeredBy(akash);
    expect(await messageFor(RAVI, { now: OPEN })).toBe(SAY.BUSY);
    expect(await messageFor(RAVI, { now: NIGHT })).toBe(SAY.AWAY);
    const res = await get('say', { CallFrom: RAVI });
    expect(res.type).toBe('text/plain');
    expect([SAY.BUSY, SAY.AWAY]).toContain(res.text);
    delete process.env.CALL_ROUTING;
    expect((await get('say', { CallFrom: RAVI })).text).toBe(SAY.NOBODY);
  });
});

describe('the call back and the alert', () => {
  it('a missed customer goes back to their salesperson, though no phone rang', async () => {
    await answeredBy(akash);
    await setAvailability(akash, { status: 'busy' }, { now: OPEN });
    await missed('busy0001');
    expect(await row('busy0001')).toMatchObject({ status: 'missed', rungCount: 0, callback: { needed: true } });
    expect(String((await row('busy0001')).callback.owner)).toBe(String(akash._id));
    expect((await row('busy0001')).callback.text ?? null).toBeNull();
  });

  it('only the salesperson whose phone rings is told who is calling', async () => {
    process.env.CALL_RING_ALERT = 'on';
    await answeredBy(akash);
    const start = (id, from) => recordCallEvent({ provider: 'exotel', callId: id, stage: 'start', callerRaw: from, startedAt: OPEN }, { now: OPEN });
    await start('alert001', RAVI);
    const told = async () => (await WorkspaceNotification.find({ kind: 'call_ringing' }).lean()).map((l) => String(l.user));
    expect(await told()).toEqual([String(akash._id)]);
    await start('alert002', '09811111111');
    expect(await told()).toHaveLength(4);
  });
});

describe('the "we will call you back" message', () => {
  let sent;
  const sendText = async (msg) => { sent.push(msg); return { messageId: `m${sent.length}` }; };
  const sweep = (min = 1, send = sendText) => sendCallBackTexts(at(min), { sendText: send });
  beforeEach(async () => {
    sent = [];
    Object.assign(process.env, {
      CALL_BUSY_TEXT: 'on', WHATSAPP_MODE: 'live', WHATSAPP_PROVIDER: 'waplify', WAPLIFY_API_KEY: 'k',
      WHATSAPP_TEMPLATE_MISSED_CALL: 'missed_call_reply',
    });
    delete process.env.WHATSAPP_TEST_RECIPIENTS;
    await answeredBy(akash);
  });

  it('goes once, with their salesperson\'s first name, however often it is reported or they ring', async () => {
    await missed('text0001'); await missed('text0001');
    await Promise.all([sweep(), sweep()]);
    await missed('text0002', 5);
    await sweep(6);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: `+91${RAVI10}`, template: 'missed_call_reply', params: ['there', 'Akash'] });
    expect((await row('text0001')).callback.text).toBe('sent');
    expect((await row('text0002')).callback.text).toBe('skipped');
    expect(await NotificationLog.findOne({ event: 'missed_call_reply' }).lean()).toMatchObject({ status: 'success', providerId: 'm1' });
  });

  it('not to a new customer, nor to one who was answered meanwhile', async () => {
    await missed('text0003', 0, '09811111111');
    await missed('text0004');
    await recordCallEvent({
      provider: 'exotel', callId: 'text0005', stage: 'end', answered: true, callerRaw: RAVI, agentPhoneRaw: AKASH, startedAt: at(1),
    }, { now: at(3) });
    expect(await sweep(4)).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('not after STOP, not in shadow, not when off or without a template', async () => {
    await missed('text0006');
    delete process.env.CALL_BUSY_TEXT; await sweep();
    process.env.CALL_BUSY_TEXT = 'on'; delete process.env.WHATSAPP_TEMPLATE_MISSED_CALL; await sweep();
    expect((await row('text0006')).callback.text).toBe('due');
    process.env.WHATSAPP_TEMPLATE_MISSED_CALL = 'missed_call_reply';
    const stop = jest.spyOn(optOuts, 'isOptedOut').mockResolvedValue(true);
    await sweep();
    stop.mockRestore();
    expect((await row('text0006')).callback.text).toBe('skipped');
    process.env.WHATSAPP_MODE = 'shadow';
    await missed('text0007', 2); await sweep(3);
    expect((await row('text0007')).callback.text).toBe('shadow');
    expect(sent).toHaveLength(0);
  });

  it('a temporary failure is tried again, a refusal is not, and an old call is left alone', async () => {
    await missed('text0008');
    await sweep(1, async () => { throw Object.assign(new Error('timeout'), { transient: true }); });
    expect((await row('text0008')).callback.text).toBe('due');
    expect(await sweep(45)).toBe(0);
    await sweep(2, async () => { throw Object.assign(new Error('refused'), { transient: false }); });
    expect((await row('text0008')).callback.text).toBe('failed');
    expect(await sweep(3)).toBe(0);
  });
});
