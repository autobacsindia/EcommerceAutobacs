/**
 * Available / busy / offline (services/calls/availability.js), telling Exotel
 * (services/calls/exotelAgents.js, against a fake Exotel) and the "who is calling" alert
 * (services/calls/ringAlert.js).
 */
import request from 'supertest';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: PhoneCall } = await import('../models/PhoneCall.js');
const { default: SalesAvailability } = await import('../models/SalesAvailability.js');
const { default: WorkspaceNotification } = await import('../models/WorkspaceNotification.js');
const { availabilityBoard, setAvailability, stateOf } = await import('../services/calls/availability.js');
const { syncExotelAgents } = await import('../services/calls/exotelAgents.js');
const { alertRinging, liveCalls } = await import('../services/calls/ringAlert.js');
const { recordCallEvent, _resetStaffCache } = await import('../services/calls/callLogService.js');

jest.setTimeout(120000);
const ENV = { ...process.env };
const OPEN = new Date('2026-12-17T05:30:00Z'); // Thursday 11:00 in India
const NIGHT = new Date('2026-12-17T17:30:00Z');
const at = (min, from = OPEN) => new Date(from.getTime() + min * 60_000);

let n = 0;
const person = (name, phone, extra = {}, role = 'staff') => {
  n += 1;
  return User.create({
    name, phone, email: `av${n}@autobacs.test`, passwordHash: 'x', role,
    ...(role === 'staff' && { staff: { active: true, isHead: false, team: 'sales', ...extra } }),
  });
};
let akash; let nevin; let head;
beforeEach(async () => {
  process.env = { ...ENV };
  _resetStaffCache();
  for (const m of ['log', 'warn', 'error']) jest.spyOn(console, m).mockImplementation(() => {});
  akash = await person('Akash Raj', '9895503605');
  nevin = await person('Nevin', '9000000003');
  head = await person('Head', '9000000009', { isHead: true });
});
afterEach(() => { jest.restoreAllMocks(); });
afterAll(() => { process.env = ENV; });
const statusOf = async (who, now) => (await availabilityBoard(head, { now })).people.find((p) => p.userId === String(who._id));

describe('availability', () => {
  it('starts available; Busy ends by itself; Offline lasts until closing', async () => {
    expect(await statusOf(akash, OPEN)).toMatchObject({ status: 'available' });
    await setAvailability(akash, { status: 'busy', minutes: 15 }, { now: OPEN });
    expect((await statusOf(akash, at(14))).status).toBe('busy');
    expect((await statusOf(akash, at(16))).status).toBe('available');
    const { person: off } = await setAvailability(akash, { status: 'offline' }, { now: OPEN });
    expect(off.until.getTime()).toBeGreaterThan(OPEN.getTime());
    expect(off.until.getTime()).toBeLessThan(at(12 * 60).getTime());
    expect((await statusOf(akash, new Date('2026-12-18T05:30:00Z'))).status).toBe('available');
  });

  it('closed or on leave = offline, whatever was set; clocked in anyway = available', async () => {
    expect(await statusOf(akash, NIGHT)).toMatchObject({ status: 'offline', why: 'closed' });
    expect(stateOf(null, { onLeave: true }, OPEN)).toMatchObject({ status: 'offline', why: 'leave' });
    expect(stateOf(null, { onLeave: true, clockedIn: true }, OPEN).status).toBe('available');
  });

  it('own state only, except for the head and the admin; other teams are refused', async () => {
    await expect(setAvailability(akash, { userId: String(nevin._id), status: 'busy' }, { now: OPEN })).rejects.toMatchObject({ statusCode: 403 });
    await setAvailability(head, { userId: String(nevin._id), status: 'busy' }, { now: OPEN });
    expect(await statusOf(nevin, OPEN)).toMatchObject({ status: 'busy', setByName: 'Head' });
    const accounts = await person('Accounts', '9000000020', { team: 'accounts' });
    await expect(availabilityBoard(accounts, { now: OPEN })).rejects.toMatchObject({ statusCode: 403 });
    await expect(setAvailability(head, { userId: String(accounts._id), status: 'busy' }, { now: OPEN })).rejects.toMatchObject({ statusCode: 404 });
    for (const bad of [{ status: 'asleep' }, { status: 'busy', minutes: 9999 }]) {
      await expect(setAvailability(akash, bad, { now: OPEN })).rejects.toMatchObject({ statusCode: 400 });
    }
    expect((await request(app).get('/api/v1/staff/calls/availability')).status).toBe(401);
  });
});

describe('telling Exotel', () => {
  let state; let puts;
  const fetchImpl = async (url, opts) => {
    if (opts.method === 'GET') {
      return { ok: true, json: async () => ({ response: Object.entries(state).map(([phone, available], i) => ({
        code: 200, data: { id: `u${i}`, devices: [{ id: i + 1, type: 'tel', contact_uri: `+91${phone}`, available }] },
      })) }) };
    }
    const phone = Object.keys(state)[Number(/devices\/(\d+)$/.exec(url)[1]) - 1];
    state[phone] = JSON.parse(opts.body).available;
    puts.push([phone, state[phone]]);
    return { ok: true, json: async () => ({}) };
  };
  beforeEach(() => {
    state = { 9895503605: true, 9000000003: true, 9000000009: true };
    puts = [];
    Object.assign(process.env, { EXOTEL_AVAILABILITY: 'on', EXOTEL_API_KEY: 'k', EXOTEL_API_TOKEN: 't', EXOTEL_ACCOUNT_SID: 'acc' });
  });

  it('sends changes once, and turns the phone on again when Busy ends', async () => {
    await syncExotelAgents(OPEN, { fetchImpl });
    expect(puts).toEqual([]);
    await setAvailability(akash, { status: 'busy', minutes: 15 }, { now: OPEN });
    await syncExotelAgents(OPEN, { fetchImpl });
    await syncExotelAgents(at(1), { fetchImpl });
    await syncExotelAgents(at(16), { fetchImpl });
    expect(puts).toEqual([['9895503605', false], ['9895503605', true]]);
  });

  it('never turns off the last phone', async () => {
    for (const u of [akash, nevin, head]) await setAvailability(head, { userId: String(u._id), status: 'offline' }, { now: OPEN });
    const out = await syncExotelAgents(OPEN, { fetchImpl });
    expect(out).toEqual({ sent: 2, kept: 1 });
    expect(Object.values(state).filter(Boolean)).toHaveLength(1);
  });

  it('does nothing when off or closed, and an Exotel error is tried again', async () => {
    await setAvailability(akash, { status: 'busy', minutes: 60 }, { now: OPEN });
    await syncExotelAgents(NIGHT, { fetchImpl });
    delete process.env.EXOTEL_AVAILABILITY;
    await syncExotelAgents(OPEN, { fetchImpl });
    expect(puts).toEqual([]);
    process.env.EXOTEL_AVAILABILITY = 'on';
    expect(await syncExotelAgents(OPEN, { fetchImpl: async () => ({ ok: false, status: 500 }) })).toEqual({ sent: 0, kept: 0 });
    expect((await SalesAvailability.findById(akash._id).lean()).exotel?.available ?? null).toBeNull();
    await syncExotelAgents(at(1), { fetchImpl });
    expect(puts).toEqual([['9895503605', false]]);
  });
});

describe('who is calling', () => {
  const start = (id, now, from = '09876543210') => recordCallEvent({
    provider: 'exotel', callId: id, stage: 'start', callerRaw: from, businessNumber: '04954268961', startedAt: now,
  }, { now });
  const told = () => WorkspaceNotification.find({ kind: 'call_ringing' }).lean();
  beforeEach(() => { process.env.CALL_RING_ALERT = 'on'; });

  it('tells everyone available, once, without the number; busy people are left alone', async () => {
    await setAvailability(nevin, { status: 'busy' }, { now: OPEN });
    await Promise.all([start('ring0001', OPEN), start('ring0001', OPEN)]);
    await start('ring0001', OPEN);
    const lines = await told();
    expect(lines.map((l) => String(l.user)).sort()).toEqual([akash, head].map((u) => String(u._id)).sort());
    expect(lines[0].title).toBe('A new customer is calling');
    expect(JSON.stringify(lines)).not.toContain('9876543210');
  });

  it('two customers at once are two alerts', async () => {
    await Promise.all([start('ring0002', OPEN), start('ring0003', OPEN, '09811111111')]);
    expect(await told()).toHaveLength(6);
    expect(await liveCalls(akash, { now: at(1) })).toHaveLength(2);
  });

  it('says nothing about old news, a finished call, one of our own phones, or when off', async () => {
    await recordCallEvent({ provider: 'exotel', callId: 'ring0004', stage: 'start', callerRaw: '09876543210', startedAt: at(-5) }, { now: OPEN });
    await recordCallEvent({ provider: 'exotel', callId: 'ring0005', stage: 'end', answered: true, callerRaw: '09876543210', startedAt: OPEN }, { now: OPEN });
    await start('ring0005', OPEN);
    await start('ring0006', OPEN, '09000000003');
    delete process.env.CALL_RING_ALERT;
    await start('ring0007', OPEN);
    expect(await told()).toHaveLength(0);
    expect((await PhoneCall.findById('exotel:ring0005').lean()).status).toBe('answered');
  });

  it('a failed alert never fails the call', async () => {
    delete process.env.CALL_RING_ALERT;
    await start('ring0008', OPEN);
    process.env.CALL_RING_ALERT = 'on';
    const deps = { send: async () => { throw new Error('push down'); }, notify: async () => { throw new Error('push down'); } };
    await expect(alertRinging('exotel:ring0008', { now: OPEN, deps })).resolves.toEqual(expect.any(Number));
    expect(await PhoneCall.countDocuments()).toBe(1);
  });
});
