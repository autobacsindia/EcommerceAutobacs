/**
 * Who approves a date change (owner, 2026-11-30): services/staffTaskService.js
 * routeApproval / mayApproveDue / mayDecideNewDate / approvalsOr.
 *
 *   a team member's request   → the head(s) of the member's own team
 *   a head's request          → the admin
 *   no team / team has no head (other than the asker) → the admin
 *   the admin may decide anything (override); nobody decides their own request;
 *   a head never decides another team's request; a decision lands once.
 *   Requests made before this (no `approverTeam`) stay with the admin.
 *
 * Both kinds of request: a far due date (dueApproval) and "I need a new date"
 * (lateRequest). Mongo is real; push is a double.
 */
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const pushes = [];
const pushMock = {
  pushConfigured: () => true,
  publicKey: () => 'k',
  cleanSubscription: (x) => x,
  subscribe: async () => ({ subscribed: true }),
  unsubscribe: async () => ({ subscribed: false }),
  sendToUsers: async (recipients, message) => { pushes.push({ recipients, message }); return recipients.length; },
  sendTest: async () => ({ sent: 1 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const { default: User } = await import('../models/User.js');
const { default: StaffTask } = await import('../models/StaffTask.js');
const tasks = await import('../services/staffTaskService.js');

const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
const DAY = 24 * 60 * 60 * 1000;
const day = (offset = 0) => tasks.todayIST(new Date(Date.now() + offset * DAY));
// Wait for the pop-ups/phone pushes actually in flight, not a guessed sleep.
const settle = () => tasks.whenPopUpsSent();
const status = (code, fn, message) => expect(fn()).rejects.toMatchObject({ statusCode: code, ...(message && { message: expect.stringMatching(message) }) });
const approveTitle = /approve a due date/;
const toldToApprove = (u) => pushes.some((p) => approveTitle.test(p.message.title) && p.recipients.some((r) => r.userId === String(u._id)));

let n = 0;
const person = (role, staff, name) => {
  n += 1;
  return User.create({
    name: name || `${role} ${n}`, email: `tap${n}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
};
/** A task with a far due date (10 days: over the 9-day limit), set by `actor`. */
const far = (actor, over = {}) => tasks.createTask(actor, { title: 'Count the stock', dueOn: day(10), ...over }, req).then((r) => r.task);
const decide = (actor, t, decision = 'approve', note = '') => tasks.decideDueApproval(actor, t.id, { rev: t.rev, decision, note }, req);
const approvals = async (u, opts = {}) => (await tasks.listTasks(u, { view: 'approvals', ...opts })).tasks.map((t) => t.title);

let admin, rahul, priya, arun, bala, sam, mia;
beforeAll(async () => { await StaffTask.init(); });
beforeEach(async () => {
  await tasks.whenPopUpsSent(); pushes.length = 0;
  admin = await person('admin', null, 'Owner');
  rahul = await person('staff', { team: 'sales', isHead: true }, 'Rahul');
  sam = await person('staff', { team: 'sales' }, 'Sam');
  priya = await person('staff', { team: 'procurement', isHead: true }, 'Priya');
  arun = await person('staff', { team: 'procurement' }, 'Arun');
  bala = await person('staff', { team: 'procurement' }, 'Bala');
  mia = await person('staff', { team: 'marketing' }, 'Mia'); // marketing has no head
});

describe('routeApproval', () => {
  it('a member goes to their own team head', async () => {
    expect(await tasks.routeApproval(sam)).toEqual({ approverTeam: 'sales', approverName: 'Rahul' });
  });
  it('a head goes to the admin', async () => {
    expect(await tasks.routeApproval(rahul)).toEqual({ approverTeam: null, approverName: '' });
  });
  it('a team with no head goes to the admin', async () => {
    expect(await tasks.routeApproval(mia)).toEqual({ approverTeam: null, approverName: '' });
  });
  it('no team (the admin, a former member) goes to the admin', async () => {
    expect(await tasks.routeApproval(admin)).toEqual({ approverTeam: null, approverName: '' });
    expect(await tasks.routeApproval({ _id: sam._id, role: 'customer', staff: { team: 'sales', active: false } })).toEqual({ approverTeam: null, approverName: '' });
  });
  it('an inactive head does not count', async () => {
    await User.updateOne({ _id: rahul._id }, { $set: { 'staff.active': false } });
    expect((await tasks.routeApproval(sam)).approverTeam).toBeNull();
  });
  it('two heads in one team: either may decide, both are named', async () => {
    await person('staff', { team: 'sales', isHead: true }, 'Ravi');
    const r = await tasks.routeApproval(sam);
    expect(r.approverTeam).toBe('sales');
    expect(r.approverName.split(', ').sort()).toEqual(['Rahul', 'Ravi']);
  });
});

describe('a far due date', () => {
  it('a member\'s request waits for their head, who is told; the label names them', async () => {
    const t = await far(sam);
    expect(t.dueApproval).toMatchObject({ status: 'pending', waitingOn: 'Rahul (GTM head)' });
    await settle();
    expect(toldToApprove(rahul)).toBe(true);
    expect(toldToApprove(admin)).toBe(false);
    expect(await approvals(rahul)).toEqual(['Count the stock']);
    expect(await approvals(admin)).toEqual([]);
    expect(await approvals(admin, { scope: 'all' })).toEqual(['Count the stock']);
    expect((await decide(rahul, t)).dueApproval).toMatchObject({ status: 'approved', decidedBy: { name: 'Rahul' }, waitingOn: null });
  });

  it('a head\'s request waits for the admin; the head can\'t approve it, nor can another head', async () => {
    const t = await far(rahul, { assigneeId: String(rahul._id) });
    expect(t.dueApproval).toMatchObject({ status: 'pending', waitingOn: 'the admin' });
    await settle();
    expect(toldToApprove(admin)).toBe(true);
    await status(403, () => decide(rahul, t), /someone else/);
    expect(await approvals(admin)).toEqual(['Count the stock']);
    expect(await approvals(rahul)).toEqual([]);
    expect((await decide(admin, t)).dueApproval.status).toBe('approved');
  });

  it('a team with no head waits for the admin', async () => {
    const t = await far(mia);
    expect(t.dueApproval.waitingOn).toBe('the admin');
    await settle();
    expect(toldToApprove(admin)).toBe(true);
    expect(await approvals(admin)).toEqual(['Count the stock']);
  });

  it('a head can\'t approve another team\'s request, even on a task of their own team', async () => {
    // Sam (sales) sets a far date on a task for Arun (procurement): Rahul decides it, not Priya.
    const t = await far(sam, { assigneeId: String(arun._id) });
    expect(t.dueApproval.waitingOn).toBe('Rahul (GTM head)');
    const seenByPriya = await tasks.getTask(priya, t.id);
    expect(seenByPriya.can.approveDue).toBe(false);
    await status(403, () => decide(priya, seenByPriya), /waiting for Rahul/);
    expect(await approvals(priya)).toEqual([]);
    // Rahul can open it to decide (not his team's task) — and decides it.
    const seenByRahul = await tasks.getTask(rahul, t.id);
    expect(seenByRahul.can).toMatchObject({ approveDue: true, edit: false });
    expect((await decide(rahul, seenByRahul)).dueApproval.status).toBe('approved');
  });

  it('a member decides nothing, not even a teammate\'s', async () => {
    const t = await far(arun);
    const seen = await tasks.getTask(bala, t.id);
    await status(403, () => decide(bala, seen), /waiting for Priya/);
    expect(await approvals(bala)).toEqual([]);
    expect((await tasks.summaryFor(bala)).approvals).toBe(0);
  });

  it('the admin may decide a head\'s queue (override)', async () => {
    const t = await far(sam);
    expect((await tasks.getTask(admin, t.id)).can.approveDue).toBe(true);
    const done = await decide(admin, t, 'reject', 'Needed this week');
    expect(done.dueApproval).toMatchObject({ status: 'rejected', decidedBy: { name: 'Owner' } });
    expect(await approvals(rahul)).toEqual([]);
  });

  it('a double approve lands once', async () => {
    const t = await far(sam);
    const both = await Promise.allSettled([decide(rahul, t), decide(admin, t)]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(both.find((r) => r.status === 'rejected').reason.statusCode).toBe(409);
    await status(409, () => decide(rahul, t));
    const stored = await StaffTask.findById(t.id).lean();
    expect(stored.history.filter((h) => h.action === 'due_approval')).toHaveLength(2); // asked + one decision
  });

  it('a request made before this (no approverTeam) stays with the admin', async () => {
    const t = await far(sam);
    await StaffTask.updateOne({ _id: t.id }, { $unset: { 'dueApproval.approverTeam': 1, 'dueApproval.approverName': 1 } });
    const old = await tasks.getTask(admin, t.id);
    expect(old.dueApproval.waitingOn).toBe('the admin');
    expect((await tasks.getTask(rahul, t.id)).can.approveDue).toBe(false);
    expect(await approvals(rahul)).toEqual([]);
    expect(await approvals(admin)).toEqual(['Count the stock']);
  });

  it('the badge counts what each person decides', async () => {
    await far(sam, { title: 'sam far' });
    await far(rahul, { title: 'rahul far', assigneeId: String(rahul._id) });
    expect((await tasks.summaryFor(rahul)).approvals).toBe(1);
    expect((await tasks.summaryFor(admin)).approvals).toBe(1);
    expect((await tasks.summaryFor(sam)).approvals).toBe(0);
  });
});

describe('"I need a new date"', () => {
  const goLate = async (t) => {
    await StaffTask.updateOne({ _id: t.id }, { $set: { dueOn: day(-1), dueTime: null, rank: day(-1) } });
    return tasks.getTask(admin, t.id);
  };
  const ask = (actor, t) => tasks.askNewDate(actor, t.id, { rev: t.rev, reason: 'more_work', note: 'Was on the Hilux delivery', dueOn: day(2) }, req);
  const decideNew = (actor, t, decision = 'approve') => tasks.decideNewDate(actor, t.id, { rev: t.rev, decision }, req);
  const make = (actor, over) => tasks.createTask(actor, { title: 'Send quote', dueOn: day(1), ...over }, req).then((r) => r.task);

  it('a member\'s ask goes to their head — not whoever gave the task', async () => {
    const t = await goLate(await make(rahul, { assigneeId: String(arun._id) }));
    const asked = await ask(arun, t);
    expect(asked.lateRequest.waitingOn).toBe('Priya (Procurement head)');
    const seen = await tasks.getTask(rahul, t.id);
    await status(403, () => decideNew(rahul, seen), /waiting for Priya/);
    expect(await approvals(rahul)).toEqual([]);
    expect(await approvals(priya)).toEqual(['Send quote']);
    expect((await decideNew(priya, asked)).lateRequest.status).toBe('approved');
  });

  it('a head\'s ask goes to the admin; a double decision lands once', async () => {
    const t = await goLate(await make(admin, { assigneeId: String(priya._id) }));
    const asked = await ask(priya, t);
    expect(asked.lateRequest.waitingOn).toBe('the admin');
    await status(403, () => decideNew(priya, asked), /someone else/);
    expect(await approvals(admin)).toEqual(['Send quote']);
    expect((await decideNew(admin, asked)).lateRequest.status).toBe('approved');
    await status(409, () => decideNew(admin, asked));
  });
});
