/**
 * Staff access ends by itself the day after someone's last day.
 *
 * What must hold:
 *   - on the last day they still work; the day after, the login is off everywhere
 *   - a cancelled resignation, an admin, and someone who came back are never touched
 *   - people who left before this began are only marked "Left"
 *   - running it twice, or beside the Delete button, changes nothing more
 *   - their replacement still gets their tasks, even once the record has closed itself
 */
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const pushMock = {
  pushConfigured: () => true, publicKey: () => 'k', cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}), sendToUsers: async () => 0, sendTest: async () => ({ sent: 1 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));
const queue = { add: async () => ({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => queue, getOrderQueue: () => queue, getMediaQueue: () => queue, getSearchSyncQueue: () => queue,
  variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: async () => {}, enqueueNotification: () => {}, closeQueues: async () => {},
}));

const { default: User } = await import('../models/User.js');
const { default: StaffTask } = await import('../models/StaffTask.js');
const { default: StaffDeparture } = await import('../models/StaffDeparture.js');
const { default: AuditLog } = await import('../models/AuditLog.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: userRepository } = await import('../repositories/userRepository.js');
const { endLeaversAccess, ACCESS_FROM } = await import('../services/staffLeaverAccess.js');
const { releaseLeaverTasks } = await import('../services/staffLeaverTasks.js');
const { listTeam } = await import('../services/staffService.js');
const { createTask } = await import('../services/staffTaskService.js');
const { listDepartures } = await import('../services/staffDepartureService.js');

const after = (ymd, days) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const LAST = after(ACCESS_FROM, 10);
const NEXT = after(LAST, 1);
const at = (ymd) => new Date(`${ymd}T06:00:00Z`);
const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
let n = 0;
const person = (name, extra = {}) => User.create({
  name, email: `a${n += 1}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role: 'staff',
  refreshTokens: [{ tokenHash: `h${n}`, token: `t${n}`, expiresAt: new Date(Date.now() + 86400000) }],
  staff: { active: true, isHead: false, team: 'operations', addedAt: at('2026-10-01'), ...extra },
});
const leaves = (u, extra = {}) => StaffDeparture.collection.insertOne({
  user: u._id, userName: u.name, team: 'operations', active: true, status: 'open', lastDay: LAST, rev: 0, createdAt: at(after(LAST, -5)), updatedAt: new Date(), ...extra,
});
const now = (u) => User.findById(u._id).lean();
const isOn = async (u) => { const x = await now(u); return x.role === 'staff' && x.staff.active === true; };

let leaver, mate;
beforeEach(async () => { leaver = await person('Leaver One'); mate = await person('Mate One'); });

it('the last day is still a working day; the day after, access is off everywhere and the record is kept', async () => {
  await leaves(leaver);
  expect(await endLeaversAccess({ today: LAST })).toEqual({ removed: 0, failed: 0 });
  expect(await isOn(leaver)).toBe(true);

  const before = await now(leaver);
  expect(await endLeaversAccess({ today: NEXT })).toEqual({ removed: 1, failed: 0 });
  const gone = await now(leaver);
  expect(gone).toMatchObject({ name: 'Leaver One', role: 'customer', staff: { active: false, team: 'operations', deactivatedBy: null } });
  expect(gone.staff.deactivatedAt).toBeInstanceOf(Date);
  expect(gone.sessionVersion).toBeGreaterThan(before.sessionVersion || 0);
  expect(gone.refreshTokens).toHaveLength(0);
  expect(await isOn(mate)).toBe(true);

  // Again: nothing left to do, and one line in the log.
  expect(await endLeaversAccess({ today: NEXT })).toEqual({ removed: 0, failed: 0 });
  await new Promise((r) => { setTimeout(r, 100); });
  const log = await AuditLog.find({ resourceId: String(leaver._id) }).lean();
  expect(log).toHaveLength(1);
  expect(log[0].details).toMatchObject({ change: 'staff_access_removed', automatic: true, lastDay: LAST });
});

it('an exit on the HR file counts the same, and a head is no exception', async () => {
  const head = await person('Head One', { isHead: true });
  await EmployeeProfile.collection.insertOne({ user: leaver._id, name: 'x', status: 'notice', exitDate: LAST, employeeCode: 'E1' });
  await leaves(head);
  expect(await endLeaversAccess({ today: NEXT })).toEqual({ removed: 2, failed: 0 });
});

it('never: a cancelled resignation, an admin, or someone who came back', async () => {
  const admin = await User.create({ name: 'Owner', email: 'o@autobacs.test', phone: '9000000001', passwordHash: 'x', role: 'admin' });
  await leaves(leaver, { status: 'cancelled', active: undefined });
  await StaffDeparture.collection.updateOne({ user: leaver._id }, { $unset: { active: 1 } });
  await leaves(admin);
  await leaves(mate);
  await User.updateOne({ _id: mate._id }, { $set: { 'staff.addedAt': at(after(LAST, 20)) } });
  expect(await endLeaversAccess({ today: after(LAST, 30) })).toEqual({ removed: 0, failed: 0 });
  expect(await isOn(leaver)).toBe(true);
  expect(await isOn(mate)).toBe(true);
  expect((await now(admin)).role).toBe('admin');
  // Back at work: offered for new tasks again too.
  expect((await userRepository.findLeftStaff(after(LAST, 30))).map((d) => String(d.user))).not.toContain(String(mate._id));
});

it('left before this began: only marked in the team list; the same last day recorded later is acted on', async () => {
  const early = after(ACCESS_FROM, -20);
  await leaves(leaver, { lastDay: early, createdAt: at(after(ACCESS_FROM, -15)) });
  await leaves(mate, { lastDay: early, createdAt: at(after(ACCESS_FROM, 3)) });
  expect(await endLeaversAccess({ today: NEXT })).toEqual({ removed: 1, failed: 0 });
  expect(await isOn(leaver)).toBe(true);
  expect(await isOn(mate)).toBe(false);
});

it('the team list says who has left, and nobody else', async () => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const past = after(today, -3);
  await leaves(leaver, { lastDay: past, createdAt: new Date() });
  await leaves(mate, { lastDay: today });
  const { members } = await listTeam({ role: 'admin' }, 'operations');
  expect(Object.fromEntries(members.map((m) => [m.name, m.leftOn]))).toEqual({ 'Leaver One': past, 'Mate One': null });
});

it('one failure does not stop the others', async () => {
  await leaves(leaver);
  await leaves(mate);
  const spy = jest.spyOn(userRepository, 'revokeStaff').mockRejectedValueOnce(new Error('network'));
  jest.spyOn(console, 'error').mockImplementationOnce(() => {});
  expect(await endLeaversAccess({ today: NEXT })).toEqual({ removed: 1, failed: 1 });
  spy.mockRestore();
  expect(await endLeaversAccess({ today: NEXT })).toEqual({ removed: 1, failed: 0 });
});

it('the replacement gets the tasks in the morning, even after the record closed itself overnight', async () => {
  const admin = await User.create({ name: 'Owner', email: 'o2@autobacs.test', phone: '9000000001', passwordHash: 'x', role: 'admin' });
  await person('Mate Two');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const { task } = await createTask(admin, { title: 'Pack the order', dueOn: today, assigneeIds: [String(leaver._id)] }, req);
  await leaves(leaver, { lastDay: after(today, -1), successor: mate._id, successorName: 'Mate One', createdAt: new Date() });
  expect((await endLeaversAccess({ from: '2026-01-01' })).removed).toBe(1);
  await listDepartures(admin, {}); // someone opens the handover list: the record closes
  expect((await StaffDeparture.findOne({ user: leaver._id }).lean()).status).toBe('left');
  await releaseLeaverTasks({ from: '2026-01-01' });
  expect((await StaffTask.findById(task.id).lean()).assignees.map((p) => p.name)).toEqual(['Mate One']);
});
