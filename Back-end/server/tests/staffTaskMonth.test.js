/**
 * "My month" (services/staffTaskMonthService.js).
 *
 * What must hold:
 *   - month bounds are IST: 23:59:59 on the 31st is October, 00:00 on the 1st is November
 *   - the last day of the month counts, the 1st of the next month does not
 *   - finished late = overdue AND completed (marked late); a task due in M finished
 *     after M is overdue in M and completed in the later month
 *   - pending = due in M, open, not late yet
 *   - only the caller's own tasks (other people's never show); archived never show
 *   - pages are cursor-bounded with no repeats, and a cursor of another sort is refused
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

jest.setTimeout(120000);

const pushMock = {
  pushConfigured: () => true, publicKey: () => 'k', cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}), sendToUsers: async (r) => r.length, sendTest: async () => ({ sent: 1 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const { default: User } = await import('../models/User.js');
const { default: StaffTask } = await import('../models/StaffTask.js');
const tasks = await import('../services/staffTaskService.js');
const { listMonth, monthBounds, MONTH_PAGE_SIZE } = await import('../services/staffTaskMonthService.js');

const DUE = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
/** An IST wall-clock time as an instant: ist('2026-11-01 00:00') */
const ist = (s) => new Date(`${s.replace(' ', 'T')}:00+05:30`);
/** "Now" for these tests: 5 Dec 2026, noon IST — November is in the past. */
const NOW = ist('2026-12-05 12:00');

let n = 0;
const person = (role, staff, name) => {
  n += 1;
  return User.create({
    name, email: `month${n}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
};

let admin; let arun; let priya;
beforeAll(async () => { await StaffTask.syncIndexes(); });
beforeEach(async () => {
  admin = await person('admin', null, 'Admin');
  arun = await person('staff', { team: 'sales' }, 'Arun');
  priya = await person('staff', { team: 'sales' }, 'Priya');
});

/** A task given by `by` to `to`, then put in the state the test needs (dates are set directly: the form refuses past ones). */
async function task({ by = admin, to = arun, title = 'Job', dueOn = null, dueTime = null, doneAt = null, priority = 'normal', archived = false } = {}) {
  const { task: t } = await tasks.createTask(by, { dueOn: DUE, title, priority, assigneeIds: [String(to._id)] }, req);
  const status = doneAt ? 'done' : 'in_progress';
  const set = { dueOn, dueTime, status, completedAt: doneAt, archivedAt: archived ? new Date() : null };
  await StaffTask.updateOne({ _id: t.id }, { $set: { ...set, ...placeOf(set) } });
  return t.id;
}
const { placeOf } = tasks;
const month = (actor, m, opts = {}) => listMonth(actor, { month: m, ...opts }, { now: NOW });
const ids = (r) => r.tasks.map((t) => t.id).sort();

describe('month bounds', () => {
  it('are IST midnights, December rolls into the next year', () => {
    expect(monthBounds('2026-11')).toMatchObject({ firstDay: '2026-11-01', nextFirstDay: '2026-12-01', start: ist('2026-11-01 00:00'), end: ist('2026-12-01 00:00') });
    expect(monthBounds('2026-12')).toMatchObject({ nextFirstDay: '2027-01-01', end: ist('2027-01-01 00:00') });
    expect(() => monthBounds('2026-13')).toThrow();
  });

  it('puts a task finished at 23:59 on 31 Oct in October and one at 00:00 on 1 Nov in November', async () => {
    const oct = await task({ dueOn: '2026-10-31', doneAt: new Date(ist('2026-11-01 00:00').getTime() - 1000) });
    const nov = await task({ dueOn: '2026-11-01', doneAt: ist('2026-11-01 00:00') });
    expect(ids(await month(arun, '2026-11', { group: 'completed' }))).toEqual([nov]);
    expect(ids(await month(arun, '2026-10', { group: 'completed' }))).toEqual([oct]);
  });

  it('counts the last day of the month, never the 1st of the next', async () => {
    const last = await task({ dueOn: '2026-11-30', dueTime: '23:30' });
    const next = await task({ dueOn: '2026-12-01' });
    const r = await month(arun, '2026-11');
    expect(ids(r)).toEqual([last]);
    expect(r.counts).toMatchObject({ all: 1, overdue: 1, pending: 0 });
    expect(ids(await month(arun, '2026-12'))).toEqual([next]);
  });
});

describe('groups', () => {
  it('a task finished late is overdue AND completed, and marked late', async () => {
    const late = await task({ dueOn: '2026-11-10', doneAt: ist('2026-11-11 00:00') }); // untimed: late from the next day
    const onTime = await task({ dueOn: '2026-11-10', doneAt: ist('2026-11-10 23:59') });
    const timedLate = await task({ dueOn: '2026-11-12', dueTime: '10:00', doneAt: ist('2026-11-12 10:00') });
    const r = await month(arun, '2026-11');
    expect(r.counts).toMatchObject({ all: 3, completed: 3, overdue: 2, pending: 0, finishedLate: 2 });
    const byId = Object.fromEntries(r.tasks.map((t) => [t.id, t.month]));
    expect(byId[late]).toEqual({ late: true, completed: true, overdue: true, pending: false });
    expect(byId[onTime]).toEqual({ late: false, completed: true, overdue: false, pending: false });
    expect(byId[timedLate].late).toBe(true);
    expect(ids(await month(arun, '2026-11', { group: 'overdue' }))).toEqual([late, timedLate].sort());
    expect(ids(await month(arun, '2026-11', { timing: 'onTime' }))).toEqual([onTime]);
  });

  it('due in November, finished in December: overdue in November, completed in December', async () => {
    const id = await task({ dueOn: '2026-11-28', doneAt: ist('2026-12-02 09:00') });
    const nov = await month(arun, '2026-11');
    expect(nov.counts).toMatchObject({ overdue: 1, completed: 0 });
    expect(nov.tasks[0]).toMatchObject({ id, month: { overdue: true, completed: false, late: true } });
    const dec = await month(arun, '2026-12');
    expect(dec.counts).toMatchObject({ completed: 1, finishedLate: 1, overdue: 0 });
  });

  it('finished early, before the month began: in no group of the due month', async () => {
    await task({ dueOn: '2026-11-05', doneAt: ist('2026-10-30 10:00') });
    expect((await month(arun, '2026-11')).counts.all).toBe(0);
  });

  it('open and not late yet is pending; open past its date is overdue', async () => {
    const pending = await task({ dueOn: '2026-12-20' });
    const overdue = await task({ dueOn: '2026-12-01' });
    const r = await month(arun, '2026-12');
    expect(r.counts).toMatchObject({ pending: 1, overdue: 1 });
    expect(ids(await month(arun, '2026-12', { group: 'pending' }))).toEqual([pending]);
    expect(ids(await month(arun, '2026-12', { group: 'overdue' }))).toEqual([overdue]);
  });

  it('filters by priority and status', async () => {
    const urgent = await task({ dueOn: '2026-11-03', priority: 'urgent' });
    await task({ dueOn: '2026-11-04', priority: 'low', doneAt: ist('2026-11-02 10:00') });
    expect(ids(await month(arun, '2026-11', { priority: 'urgent' }))).toEqual([urgent]);
    expect(ids(await month(arun, '2026-11', { status: 'in_progress' }))).toEqual([urgent]);
    await expect(month(arun, '2026-11', { status: 'nope' })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('whose tasks', () => {
  it('never shows other people\'s tasks, the admin\'s view included', async () => {
    const mine = await task({ dueOn: '2026-11-10' });
    const hers = await task({ to: priya, dueOn: '2026-11-10' });
    expect(ids(await month(arun, '2026-11'))).toEqual([mine]);
    expect(ids(await month(priya, '2026-11'))).toEqual([hers]);
    // The admin gave both, but neither is the admin's own work.
    expect((await month(admin, '2026-11')).tasks).toHaveLength(0);
    // "Assigned by me": what the admin gave out.
    expect(ids(await month(admin, '2026-11', { who: 'byMe' }))).toEqual([mine, hers].sort());
    expect((await month(arun, '2026-11', { who: 'byMe' })).tasks).toHaveLength(0);
  });

  it('leaves deleted (archived) tasks out', async () => {
    await task({ dueOn: '2026-11-10', archived: true });
    expect((await month(arun, '2026-11')).counts.all).toBe(0);
  });
});

describe('pages', () => {
  it('pages by cursor with no repeats, and refuses a cursor from another sort', async () => {
    const first = await task({ dueOn: '2026-11-15' });
    const src = await StaffTask.findById(first).lean();
    const top = (await StaffTask.findOne().sort({ number: -1 }).lean()).number;
    // One more than a page, all due the same day: the tie-break on _id carries the order.
    const copies = Array.from({ length: MONTH_PAGE_SIZE }, (_, i) => ({ ...src, _id: new mongoose.Types.ObjectId(), number: top + i + 1 }));
    await StaffTask.collection.insertMany(copies);
    const p1 = await month(arun, '2026-11');
    expect(p1.tasks).toHaveLength(MONTH_PAGE_SIZE);
    expect(p1.counts.all).toBe(MONTH_PAGE_SIZE + 1);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await month(arun, '2026-11', { cursor: p1.nextCursor });
    expect(p2.tasks).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect(p2.counts).toBeUndefined();
    expect(new Set([...ids(p1), ...ids(p2)]).size).toBe(MONTH_PAGE_SIZE + 1);
    await expect(month(arun, '2026-11', { cursor: p1.nextCursor, sort: 'title' })).rejects.toMatchObject({ statusCode: 400 });
    // Sorted by number, newest first, across the page break too.
    const n1 = await month(arun, '2026-11', { sort: 'number' });
    const n2 = await month(arun, '2026-11', { sort: 'number', cursor: n1.nextCursor });
    const numbers = [...n1.tasks, ...n2.tasks].map((t) => t.number);
    expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
  });

  it('refuses a month out of range', async () => {
    await expect(month(arun, '2019-01')).rejects.toMatchObject({ statusCode: 400 });
    await expect(month(arun, '2030-01')).rejects.toMatchObject({ statusCode: 400 });
  });

  it('reads the month through the person\'s list index, not a collection scan', async () => {
    await task({ dueOn: '2026-11-10' });
    const { monthBounds: mb } = await import('../services/staffTaskMonthService.js');
    const b = mb('2026-11');
    const plan = await StaffTask.find({
      $or: [
        { 'assignees.user': arun._id, bucket: 'open', rank: { $gte: b.firstDay, $lt: b.nextFirstDay } },
        { 'assignees.user': arun._id, bucket: 'done', rank: { $lte: placeOf({ status: 'done', completedAt: b.start }).rank } },
      ],
    }).explain('queryPlanner');
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).not.toContain('COLLSCAN');
  });
});
