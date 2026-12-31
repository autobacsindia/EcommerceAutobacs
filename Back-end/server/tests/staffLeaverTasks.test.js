/**
 * Tasks of people who have left. Before, someone could leave still holding a late
 * task, and the teammate the hot soup gave it to could not finish it.
 *
 * What must hold:
 *   - whoever the hot soup says holds a leaver's task may finish it, reopen what they
 *     finished, take it over or pass it on — and nobody else gains anything
 *   - the task leaves the hot soup the moment it is done, on one copy of the server
 *   - leavers' open tasks move by themselves: others on it, replacement, head, only member
 *   - finished tasks keep the leaver's name; nothing is sent twice; leads never move
 *   - a leaver is not a head, a replacement, or on the next copy of a repeating task
 */
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const sent = [];
const pushMock = {
  pushConfigured: () => true, publicKey: () => 'k', cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}),
  sendToUsers: async (recipients) => { sent.push(...recipients.map((r) => String(r.userId))); return recipients.length; },
  sendTest: async () => ({ sent: 1 }),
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
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: userRepository } = await import('../repositories/userRepository.js');
const tasks = await import('../services/staffTaskService.js');
const { releaseLeaverTasks, RELEASE_FROM } = await import('../services/staffLeaverTasks.js');
const { deactivateMember } = await import('../services/staffService.js');
const { recordDeparture } = await import('../services/staffDepartureService.js');
const { mySoup, assignSoup, board: soupBoard } = await import('../services/hotSoup/board.js');
const { resetSoupSnapshot } = await import('../services/hotSoup/items.js');

const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const day = (n) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
const id = (u) => String(u._id);
let n = 0;
const person = (name, team, extra = {}) => User.create({
  name, email: `l${n += 1}@autobacs.test`, phone: '9000000001', passwordHash: 'x',
  role: team ? 'staff' : 'admin', ...(team && { staff: { active: true, isHead: false, team, ...extra } }),
});
const leaves = (u, lastDay = day(-1), extra = {}) => StaffDeparture.collection.insertOne({
  user: u._id, name: u.name, team: u.staff.team, active: true, status: 'open', lastDay, createdAt: new Date(), updatedAt: new Date(), ...extra,
});
const raw = (t) => StaffTask.findById(t.id).lean();
const names = (t) => t.assignees.map((p) => p.name);
/** A task for `people`; `late` puts its due day in the past, as time would. */
const give = async (by, people, { late = false, ...input } = {}) => {
  const { task } = await tasks.createTask(by, { title: 'Pack the order', dueOn: TODAY, assigneeIds: people.map(id), shared: true, ...input }, req);
  if (late) await StaffTask.updateOne({ _id: task.id }, { $set: { dueOn: day(-3) } });
  return task;
};
const move = async (who, t, input) => tasks.updateTask(who, t.id, { rev: (await raw(t)).rev, ...input }, req);
const soupTasks = async (who) => (await mySoup(who)).items.filter((i) => i.subject === 'task');

let admin, leaver, mate, mate2, seller;
beforeEach(async () => {
  resetSoupSnapshot();
  sent.length = 0;
  admin = await person('Owner');
  leaver = await person('Leaver One', 'operations');
  mate = await person('Mate One', 'operations');
  mate2 = await person('Mate Two', 'operations');
  seller = await person('Seller One', 'sales');
});

describe('who may act on a task when its people have left', () => {
  it('active employee: nothing changes — a teammate still only sees it', async () => {
    const t = await give(leaver, [leaver]);
    const seen = await tasks.getTask(mate, t.id);
    expect(seen).toMatchObject({ orphaned: false, can: { status: false, reassign: false, edit: false } });
    expect(seen.assignees[0].left).toBeUndefined();
    await expect(move(mate, t, { status: 'done' })).rejects.toMatchObject({ statusCode: 403 });
  });

  it('resigned employee, late: the team the hot soup shows it to can finish it, and it leaves at once', async () => {
    const t = await give(leaver, [leaver], { late: true });
    await leaves(leaver);
    expect(await soupTasks(mate)).toHaveLength(1);
    expect(await soupTasks(seller)).toHaveLength(0);

    const seen = await tasks.getTask(mate, t.id);
    expect(seen).toMatchObject({ orphaned: true, assignees: [{ name: 'Leaver One', left: true }], can: { status: true, reassign: true, edit: false } });

    const done = await move(mate, t, { status: 'done' });
    expect(done).toMatchObject({ status: 'done', bucket: 'done' });
    // No reset here: the save itself drops the shared read.
    expect(await soupTasks(mate)).toHaveLength(0);
    const saved = await raw(t);
    expect(saved.completedAt).toBeInstanceOf(Date);
    expect(names(saved)).toEqual(['Leaver One']); // history stays under their name
    expect(saved.history.at(-1)).toMatchObject({ action: 'status', byName: 'Mate One', to: 'Done' });
  });

  it('a repeated click changes nothing and adds no second history line', async () => {
    const t = await give(leaver, [leaver]);
    await leaves(leaver);
    const { rev } = await raw(t);
    await tasks.updateTask(mate, t.id, { rev, status: 'done' }, req);
    await expect(tasks.updateTask(mate, t.id, { rev, status: 'done' }, req)).rejects.toMatchObject({ statusCode: 409 });
    await move(mate, t, { status: 'done' });
    expect((await raw(t)).history.filter((h) => h.action === 'status')).toHaveLength(1);
  });

  it('whoever finished it may reopen it, and it is back in the hot soup; another teammate may not', async () => {
    const t = await give(leaver, [leaver]);
    await leaves(leaver);
    await move(mate, t, { status: 'done' });
    await expect(move(mate2, t, { status: 'todo' })).rejects.toMatchObject({ statusCode: 403 });
    const back = await move(mate, t, { status: 'todo' });
    expect(back).toMatchObject({ bucket: 'open', orphaned: true });
    expect(await soupTasks(mate)).toHaveLength(1);
    expect((await raw(t)).completedAt).toBeNull();
  });

  it('a teammate may take it over or pass it to another team, and keeps seeing what they passed on', async () => {
    const mine = await give(leaver, [leaver]);
    const other = await give(leaver, [leaver]);
    await leaves(leaver);
    expect((await move(mate, mine, { assigneeIds: [id(mate)] })).assignees).toEqual([{ id: id(mate), name: 'Mate One' }]);
    await move(mate, other, { assigneeIds: [id(seller)] });
    const passed = await raw(other);
    expect(names(passed)).toEqual(['Seller One']);
    expect(passed.history.at(-1)).toMatchObject({ action: 'assignee', byName: 'Mate One', from: 'Leaver One', to: 'Seller One' });
    expect((await tasks.getTask(mate, other.id)).can.reassign).toBe(false);
    expect((await soupTasks(seller)).map((i) => i.owner.name)).toEqual(['Seller One']);
  });

  it('nothing else opens up: not the title or date, not for another team, not when the team has a head', async () => {
    const t = await give(leaver, [leaver]);
    await leaves(leaver);
    await expect(move(mate, t, { title: 'Something else' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(move(seller, t, { status: 'done' })).rejects.toMatchObject({ statusCode: 404 });
    await person('Head One', 'operations', { isHead: true });
    expect((await tasks.getTask(mate, t.id)).can).toMatchObject({ status: false, reassign: false });
  });

  it('one of several finishing closes the shared task for everybody, and a leaver on it holds nothing', async () => {
    const t = await give(mate2, [leaver, mate]);
    await leaves(leaver);
    expect(await soupTasks(mate2)).toHaveLength(0); // not doubled onto the team
    expect(await soupTasks(mate)).toHaveLength(1);
    expect((await tasks.getTask(mate2, t.id)).orphaned).toBe(false);
    await move(mate, t, { status: 'done' });
    expect(await soupTasks(mate)).toHaveLength(0);
    expect((await raw(t)).bucket).toBe('done');
  });

  it('lists carry the same rights as the task page', async () => {
    const t = await give(leaver, [leaver]);
    await leaves(leaver);
    const { tasks: rows } = await tasks.listTasks(mate, { view: 'team' });
    expect(rows.find((x) => x.id === t.id)).toMatchObject({ orphaned: true, can: { status: true, reassign: true } });
  });

  it('two people who have both left: one hot-soup item for the team, not two', async () => {
    await give(admin, [leaver, mate2]);
    await leaves(leaver);
    await leaves(mate2);
    expect(await soupTasks(mate)).toHaveLength(1);
  });

  it('admin "Assign to…" on a team-held task moves the task itself, so the new holder can finish it', async () => {
    const t = await give(leaver, [leaver]);
    await leaves(leaver);
    const item = (await soupBoard(admin, {})).items.find((i) => i.subject === 'task');
    await assignSoup(admin, { key: item.key, userId: id(seller) });
    expect(names(await raw(t))).toEqual(['Seller One']);
    expect(await soupTasks(mate)).toHaveLength(0);
    expect(await soupTasks(seller)).toHaveLength(1);
    expect((await move(seller, t, { status: 'done' })).status).toBe('done');
  });
});

describe('open tasks of a leaver move by themselves', () => {
  const run = (o) => releaseLeaverTasks({ from: '2020-01-01', ...o });

  it('replacement first, then the head, then the only member; the history says who had it', async () => {
    const t = await give(leaver, [leaver]);
    await leaves(leaver, day(-1), { successor: seller._id });
    expect((await run()).moved).toMatchObject([{ how: 'successor', ids: [id(seller)] }]);
    const saved = await raw(t);
    expect(names(saved)).toEqual(['Seller One']);
    expect(saved.history.at(-1)).toMatchObject({ action: 'assignee', byName: 'Automatic (someone left)', from: 'Leaver One', to: 'Seller One' });
    await tasks.whenPopUpsSent();
    expect(sent.filter((x) => x === id(seller))).toHaveLength(1);
    expect((await run()).moved).toEqual([]); // a second run finds nothing
    await tasks.whenPopUpsSent();
    expect(sent.filter((x) => x === id(seller))).toHaveLength(1);
  });

  it('no replacement: the head; a replacement who has left too is skipped', async () => {
    const t = await give(leaver, [leaver]);
    const headOne = await person('Head One', 'operations', { isHead: true });
    await leaves(seller);
    await leaves(leaver, day(-1), { successor: seller._id });
    expect((await run()).moved).toMatchObject([{ how: 'head', ids: [id(headOne)] }]);
    expect(names(await raw(t))).toEqual(['Head One']);
  });

  it('no head and several members: stays with the team; one member left: theirs', async () => {
    const t = await give(leaver, [leaver]);
    await leaves(leaver);
    expect(await run()).toMatchObject({ moved: [], withTeam: [t.id], failed: 0 });
    await leaves(mate2);
    expect((await run()).moved).toMatchObject([{ how: 'member', ids: [id(mate)] }]);
  });

  it('shared: only the leaver comes off; finished and personal tasks are never touched', async () => {
    const shared = await give(admin, [leaver, mate, seller]);
    const done = await give(admin, [leaver, mate]);
    await move(mate, done, { status: 'done' });
    const own = await give(leaver, [leaver], { personal: true });
    await leaves(leaver);
    expect((await run()).moved).toHaveLength(1);
    expect(names(await raw(shared))).toEqual(['Mate One', 'Seller One']);
    expect(names(await raw(done))).toEqual(['Leaver One', 'Mate One']);
    expect(names(await raw(own))).toEqual(['Leaver One']);
  });

  it('a dry run writes nothing; the hourly check leaves people who left before it began', async () => {
    const t = await give(leaver, [leaver, mate]);
    const before = await raw(t);
    await leaves(leaver, '2026-01-15');
    expect((await run({ apply: false })).moved).toMatchObject([{ number: before.number, how: 'others' }]);
    expect((await releaseLeaverTasks()).moved).toEqual([]);
    expect(await raw(t)).toEqual(before);
    expect(RELEASE_FROM).toBe('2026-12-31');
  });

  it('someone still serving notice keeps their tasks', async () => {
    const t = await give(leaver, [leaver, mate]);
    await leaves(leaver, TODAY);
    expect((await run()).moved).toEqual([]);
    expect(names(await raw(t))).toEqual(['Leaver One', 'Mate One']);
  });

  it('removing staff access moves their open tasks at once', async () => {
    const t = await give(leaver, [leaver, mate]);
    await deactivateMember(admin, id(leaver), req);
    expect(names(await raw(t))).toEqual(['Mate One']);
  });
});

describe('a leaver is not offered or given anything new', () => {
  it('an HR exit counts as having left; someone given access again after it does not', async () => {
    const file = (u, exitDate) => EmployeeProfile.collection.insertOne({ user: u._id, name: u.name, status: 'exited', exitDate, employeeCode: `E${n += 1}` });
    await file(leaver, day(-5));
    await file(mate2, day(-5));
    await User.updateOne({ _id: leaver._id }, { $set: { 'staff.addedAt': new Date(`${day(-400)}T06:00:00Z`) } });
    await User.updateOne({ _id: mate2._id }, { $set: { 'staff.addedAt': new Date(`${day(-1)}T06:00:00Z`) } });
    const offered = (await userRepository.findChatUsers()).map((u) => u.name);
    expect(offered).not.toContain('Leaver One');
    expect(offered).toContain('Mate Two');
    await expect(give(admin, [leaver])).rejects.toMatchObject({ statusCode: 400 });
  });

  it('a head who has left is no team head, and a leaver cannot be named as a replacement', async () => {
    const headOne = await person('Head One', 'operations', { isHead: true });
    expect(await userRepository.findTeamHeads(['operations'])).toHaveLength(1);
    await leaves(headOne);
    expect(await userRepository.findTeamHeads(['operations'])).toHaveLength(0);
    await expect(recordDeparture(admin, { userId: id(leaver), lastDay: day(5), resignedOn: TODAY, successorId: id(headOne) }, req))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it('a new date waiting for a head who has left waits for the admin', async () => {
    const headOne = await person('Head One', 'operations', { isHead: true });
    const t = await give(headOne, [mate], { late: true });
    await tasks.askNewDate(mate, t.id, { rev: (await raw(t)).rev, reason: 'other', note: 'Parts came late', dueOn: day(1) }, req);
    expect((await tasks.getTask(mate, t.id)).lateRequest.waitingOn).toMatch(/Head One/);
    await leaves(headOne);
    expect((await tasks.getTask(mate, t.id)).lateRequest.waitingOn).toBe('the admin');
  });

  it('the next copy of a repeating task leaves them out', async () => {
    const t = await give(admin, [leaver, mate], { repeat: { every: 1, unit: 'day' } });
    await leaves(leaver);
    await move(mate, t, { status: 'done' });
    const copy = await StaffTask.findOne({ repeatOf: t.id }).lean();
    expect(names(copy)).toEqual(['Mate One']);
    expect(copy.history[0].to).toBe('Mate One');
    expect(names(await raw(t))).toEqual(['Leaver One', 'Mate One']);
  });
});
