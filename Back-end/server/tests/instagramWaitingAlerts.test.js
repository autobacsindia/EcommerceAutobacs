/**
 * "An Instagram customer is waiting" (services/instagram/dmWaitingAlerts.js): who hears,
 * once per message however many sweeps, only while a reply is possible, never off hours,
 * and never a message to a customer.
 */
import { jest } from '@jest/globals';
import * as dbHandler from './db-handler.js';

jest.setTimeout(60000);
const { default: User } = await import('../models/User.js');
const { default: Instagram } = await import('../models/InstagramConversation.js');
const { alertWaitingDms, waitingBundle } = await import('../services/instagram/dmWaitingAlerts.js');
const { runLeadAutoAssignSweep } = await import('../services/leadAutoAssign/index.js');
const { describe: phoneLine } = await import('../services/workspacePush/kinds.js');

const ist = (s) => new Date(`${s}+05:30`);
const NOON = ist('2026-12-29T12:00:00'); // a Tuesday
const MIN = 60_000;
const later = (min) => new Date(NOON.getTime() + min * MIN);
const ENV = { ...process.env };
let n = 0;
let sent;
const deps = { send: async (to, m) => { sent.push({ user: to[0].userId, url: to[0].url, ...m }); }, notify: async ([l]) => { lines.push(l); } };
let lines;

const person = (staff = {}, over = {}) => {
  n += 1;
  return User.create({ name: `P${n}`, email: `wait${n}@autobacs.test`, phone: `91000000${String(n).padStart(2, '0')}`, passwordHash: 'x', role: 'staff', staff: { active: true, isHead: false, team: 'sales', subRole: 'executive', ...staff }, ...over });
};
const chat = (id, over = {}) => Instagram.create({ _id: `ig:${id}`, needsHuman: true, lastInboundAt: later(-10), lastMessageAt: later(-10), expiresAt: ist('2030-01-01T00:00:00'), ...over });

beforeAll(() => dbHandler.connect());
beforeEach(() => { sent = []; lines = []; process.env.INSTAGRAM_AI_MODE = 'live'; process.env.LEAD_AUTO_ASSIGN = 'off'; });
afterEach(async () => { process.env = { ...ENV }; await dbHandler.clearDatabase(); });
afterAll(() => dbHandler.closeDatabase());

it('nobody owns it: every seller hears once, bundled; the admin and other teams do not', async () => {
  const sellers = [await person(), await person({ subRole: 'lead' })];
  await person({ team: 'accounts', subRole: undefined });
  await person({ active: false });
  await person({}, { role: 'admin', staff: undefined });
  await chat('9000001');
  await chat('9000002');
  expect(await alertWaitingDms(NOON, deps)).toEqual({ chats: 2, people: 2 });
  expect(sent.map((s) => String(s.user)).sort()).toEqual(sellers.map((s) => String(s._id)).sort());
  expect(sent[0]).toMatchObject({ title: '2 Instagram customers are waiting', url: '/team/sales-inbox?tab=instagram' });
});

it('an owned chat goes to its owner only, and opens that chat; if they left, everyone hears', async () => {
  const [a, b] = [await person(), await person()];
  await chat('9000001', { owner: a._id });
  await alertWaitingDms(NOON, deps);
  expect(sent).toEqual([expect.objectContaining({ user: String(a._id), url: '/team/sales-inbox?tab=instagram&chat=9000001' })]);
  expect(phoneLine(lines[0])).toMatchObject({ group: 'leads', path: '/instagram-chat/9000001' });
  await User.updateOne({ _id: a._id }, { $set: { 'staff.active': false } });
  await Instagram.updateOne({ _id: 'ig:9000001' }, { $set: { lastInboundAt: later(20), lastMessageAt: later(20) } });
  sent = [];
  await alertWaitingDms(later(30), deps);
  expect(sent.map((s) => s.user)).toEqual([String(b._id)]);
});

it('once per message: repeat and overlapping sweeps are silent until the customer writes again', async () => {
  await person();
  await chat('9000001');
  await Promise.all([alertWaitingDms(NOON, deps), alertWaitingDms(NOON, deps), alertWaitingDms(NOON, deps)]);
  await alertWaitingDms(later(30), deps);
  expect(sent).toHaveLength(1);
  await Instagram.updateOne({ _id: 'ig:9000001' }, { $set: { lastInboundAt: later(40), lastMessageAt: later(40) } });
  await alertWaitingDms(new Date(later(60).getTime() - 20), deps); // between rounds: not a sweep minute
  expect(sent).toHaveLength(1);
  await alertWaitingDms(later(60), deps);
  expect(sent).toHaveLength(2);
});

it('silent when a reply is impossible or not needed, off hours, on Sunday, or with Instagram off', async () => {
  await person();
  await chat('1000001', { lastInboundAt: later(-25 * 60) }); // 24 hours over
  await chat('1000002', { needsHuman: false });
  await chat('1000003', { hiddenAt: later(-5) });
  await alertWaitingDms(NOON, deps);
  await chat('1000004', { lastInboundAt: ist('2026-12-29T22:50:00'), lastMessageAt: ist('2026-12-29T22:50:00') });
  await alertWaitingDms(ist('2026-12-29T23:00:00'), deps);
  await chat('1000005', { lastInboundAt: ist('2027-01-03T11:50:00'), lastMessageAt: ist('2027-01-03T11:50:00') });
  await alertWaitingDms(ist('2027-01-03T12:00:00'), deps);
  process.env.INSTAGRAM_AI_MODE = 'off';
  await alertWaitingDms(NOON, deps);
  expect(sent).toHaveLength(0);
});

it('nobody to tell: the chat keeps its alert for when there is someone', async () => {
  await chat('9000001');
  expect(await alertWaitingDms(NOON, deps)).toEqual({ chats: 0, people: 0 });
  await person();
  expect((await alertWaitingDms(later(30), deps)).chats).toBe(1);
});

it('the minute sweep sends it even with the lead hand-out off, and the alert holds no customer detail', async () => {
  await person();
  await chat('9000001', { contactName: 'Ravi', username: 'ravi.cars' });
  await runLeadAutoAssignSweep(NOON, deps);
  expect(sent).toHaveLength(1);
  expect(JSON.stringify(waitingBundle([{ _id: 'ig:9000001', contactName: 'Ravi' }], NOON))).not.toMatch(/Ravi/);
});
