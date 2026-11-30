/**
 * Staff task index usage — every list, the bell count and the duplicate checks
 * must each be ONE index range, never a collection scan, and must not walk other
 * people's rows. Measured with explain() on a realistic spread of tasks.
 *
 * Why this is pinned: the planner will not use a partial index unless the query
 * restates its filter (the gatewayPaymentId trap — tests/paymentIndexUsage.test.js),
 * and the clientId duplicate checks run on EVERY create and comment.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import * as dbHandler from './db-handler.js';
import StaffTask from '../models/StaffTask.js';
import StaffTaskComment from '../models/StaffTaskComment.js';
import staffTaskRepository from '../repositories/staffTaskRepository.js';

jest.setTimeout(120000);

function chosenIndex(explain) {
  const plan = JSON.stringify(explain.queryPlanner.winningPlan);
  if (plan.includes('COLLSCAN')) return 'COLLSCAN';
  return (plan.match(/"indexName":"([^"]+)"/) || [])[1] || 'UNKNOWN';
}
const stats = (explain) => ({
  index: chosenIndex(explain),
  keys: explain.executionStats.totalKeysExamined,
  docs: explain.executionStats.totalDocsExamined,
  returned: explain.executionStats.nReturned,
});

const PEOPLE = 40;
const PER_PERSON = 100;
const people = Array.from({ length: PEOPLE }, () => new mongoose.Types.ObjectId());
const teams = ['sales', 'procurement', 'accounts', 'operations'];
const ymd = (offset) => new Date(Date.UTC(2026, 9, 27 + offset)).toISOString().slice(0, 10);
const TODAY = ymd(0);
let busyTask;
// Half of procurement's tasks are filed in one list of its space; the rest are "Other tasks".
const LIST = new mongoose.Types.ObjectId();

beforeAll(async () => {
  await dbHandler.connect();
  await StaffTask.syncIndexes();
  await StaffTaskComment.syncIndexes();
});

// tests/setup.js empties every collection after each test, so seed before each.
beforeEach(async () => {
  const docs = [];
  let number = 0;
  for (let p = 0; p < PEOPLE; p += 1) {
    for (let i = 0; i < PER_PERSON; i += 1) {
      number += 1;
      const done = i % 4 === 0;
      const dueOn = i % 5 === 0 ? null : ymd((i % 30) - 10);
      docs.push({
        number, title: `t${number}`, assignee: people[p], team: teams[p % 4],
        // As every task is stored since phase 4 (the backfill filled in the older ones).
        assignees: [{ user: people[p], name: '' }], teams: [teams[p % 4]],
        createdBy: people[(p + 1) % PEOPLE], status: done ? 'done' : 'todo', priority: 'normal', dueOn,
        bucket: done ? 'done' : 'open', rank: done ? `d${String(9e12 - number).padStart(13, '0')}` : dueOn || '9999-12-31',
        clientId: `client-${number}`,
        ...(p % 4 === 1 && i % 2 ? { list: LIST } : {}),
      });
    }
  }
  await StaffTask.insertMany(docs);
  busyTask = (await StaffTask.findOne({ number: 1 }).lean())._id;
  await StaffTaskComment.insertMany(Array.from({ length: 2000 }, (_, i) => ({
    task: i < 500 ? busyTask : new mongoose.Types.ObjectId(), by: people[i % PEOPLE], text: `c${i}`, clientId: `cmt-${i}`,
  })));
});

afterAll(async () => { await dbHandler.closeDatabase(); });

const listExplain = (query, opts = {}) => {
  const range = opts.range ? { rank: opts.range } : {};
  return StaffTask.find({ ...query, ...range }).sort({ rank: 1, _id: 1 }).limit(51).explain('executionStats');
};

describe('lists are one index range', () => {
  it('my tasks', async () => {
    const s = stats(await listExplain({ 'assignees.user': people[3], bucket: 'open' }));
    expect(s.index).toBe('staff_task_assignees');
    expect(s.keys).toBeLessThanOrEqual(s.returned + 1);
  });

  it('my overdue tasks (the bell filter)', async () => {
    const s = stats(await listExplain({ 'assignees.user': people[3], bucket: 'open' }, { range: { $lt: TODAY } }));
    expect(s.index).toBe('staff_task_assignees');
    expect(s.keys).toBeLessThanOrEqual(s.returned + 1);
  });

  it('given by me', async () => {
    const s = stats(await listExplain({ createdBy: people[3], bucket: 'open' }));
    expect(s.index).toBe('staff_task_creator');
    expect(s.keys).toBeLessThanOrEqual(s.returned + 1);
  });

  it('a head\'s team', async () => {
    const s = stats(await listExplain({ teams: 'procurement', bucket: 'open' }));
    expect(s.index).toBe('staff_task_teams');
    expect(s.keys).toBeLessThanOrEqual(s.returned + 1);
  });

  it('one list of a team\'s space', async () => {
    const s = stats(await listExplain({ teams: 'procurement', list: LIST, bucket: 'open' }));
    expect(s.index).toBe('staff_task_team_list');
    expect(s.returned).toBeGreaterThan(0);
    expect(s.keys).toBeLessThanOrEqual(s.returned + 1);
  });

  it('a space\'s "Other tasks" (no list)', async () => {
    const s = stats(await listExplain({ teams: 'procurement', list: null, bucket: 'open' }));
    expect(s.index).toBe('staff_task_team_list');
    expect(s.returned).toBeGreaterThan(0);
    expect(s.keys).toBeLessThanOrEqual(s.returned + 1);
  });

  it('the admin\'s everything', async () => {
    const s = stats(await listExplain({ bucket: 'done' }));
    expect(s.index).toBe('staff_task_all');
    expect(s.keys).toBeLessThanOrEqual(s.returned + 1);
  });

  it('a later page starts where the last one stopped', async () => {
    const first = await StaffTask.find({ 'assignees.user': people[5], bucket: 'open' }).sort({ rank: 1, _id: 1 }).limit(20).lean();
    const last = first[first.length - 1];
    const s = stats(await staffTaskRepository.page({ 'assignees.user': people[5], bucket: 'open' }, { after: { rank: last.rank, id: last._id }, limit: 21 })
      .explain('executionStats'));
    expect(s.index).toBe('staff_task_assignees');
    expect(s.docs).toBeLessThanOrEqual(s.returned + 2);
  });
});

describe('the bell count', () => {
  it('counts on the assignee index without fetching documents', async () => {
    const explain = await StaffTask.find({ 'assignees.user': people[7], bucket: 'open', rank: { $lt: ymd(1) } }).explain('executionStats');
    const s = stats(explain);
    expect(s.index).toBe('staff_task_assignees');
    expect(s.keys).toBeLessThanOrEqual(s.returned + 1);
    expect(await staffTaskRepository.countDueBefore(people[7], ymd(1))).toBe(s.returned);
  });
});

describe('the overdue filter (a due time makes it "before today, or today up to now")', () => {
  it('stays on the assignee index', async () => {
    const s = stats(await StaffTask.find({ 'assignees.user': people[7], bucket: 'open', rank: { $lte: `${TODAY} 12:00`, $ne: TODAY } })
      .sort({ rank: 1, _id: 1 }).explain('executionStats'));
    expect(s.index).toBe('staff_task_assignees');
    expect(s.docs).toBeLessThanOrEqual(s.returned + 1);
  });
});

describe('duplicate checks (every create and comment)', () => {
  it('a create\'s clientId lookup reads one key', async () => {
    const s = stats(await staffTaskRepository.model
      .findOne(staffTaskRepository.clientIdFilter(people[2], 'client-150')).explain('executionStats'));
    expect(s.index).toBe('staff_task_client_id');
    expect(s.keys).toBeLessThanOrEqual(1);
    expect((await staffTaskRepository.findByClientId(people[2], 'client-150')).number).toBe(150);
  });

  it('a comment\'s clientId lookup reads one key', async () => {
    const s = stats(await staffTaskRepository.commentModel
      .findOne(staffTaskRepository.commentClientIdFilter(people[4], 'cmt-4')).explain('executionStats'));
    expect(s.index).toBe('staff_task_comment_client_id');
    expect(s.keys).toBeLessThanOrEqual(1);
    expect((await staffTaskRepository.findCommentByClientId(people[4], 'cmt-4')).text).toBe('c4');
  });

  it('a task\'s comments page on the task index', async () => {
    const s = stats(await StaffTaskComment.find({ task: busyTask }).sort({ _id: -1 }).limit(51).explain('executionStats'));
    expect(s.index).toBe('staff_task_comment_task');
    expect(s.keys).toBeLessThanOrEqual(51);
  });
});


describe('the copies of a task given to several people', () => {
  // Measured before the index: COLLSCAN, 4,003 docs examined to return 3.
  it('are found on the group index, reading only that group', async () => {
    const group = new mongoose.Types.ObjectId();
    await StaffTask.insertMany([0, 1, 2].map((i) => ({
      number: 900000 + i, title: 'g', assignee: people[i], assignees: [{ user: people[i], name: '' }], createdBy: people[9], status: 'todo', priority: 'normal',
      bucket: 'open', rank: '9999-12-31', group, groupSize: 3,
    })));
    const s = stats(await staffTaskRepository.findGroup(group).explain('executionStats'));
    expect(s.index).toBe('staff_task_group');
    expect(s.keys).toBeLessThanOrEqual(3);
    expect(s.returned).toBe(3);
  });
});

describe('list pages send counts, not checklists', () => {
  it('a page of 50 tasks with five steps each reads about half the bytes', async () => {
    const step = (i) => ({ _id: new mongoose.Types.ObjectId(), text: `Step number ${i} of the job`, done: i % 2 === 0, key: `k-${i}-123456789` });
    await StaffTask.updateMany({ assignee: people[11] }, { $set: { checklist: [0, 1, 2, 3, 4].map(step) } });
    const query = { assignee: people[11], bucket: 'open' };
    const full = await StaffTask.find(query).sort({ rank: 1, _id: 1 }).limit(50).select('-history -clientId').lean();
    const rows = await staffTaskRepository.page(query, { limit: 50 });
    const bytes = (docs) => docs.reduce((n, d) => n + mongoose.mongo.BSON.calculateObjectSize(d), 0);
    expect(rows.every((r) => r.checklist === undefined && r.checklistTotal === 5 && r.checklistDone === 3)).toBe(true);
    expect(bytes(rows)).toBeLessThan(bytes(full) * 0.6);
  });
});

describe('search', () => {
  // Measured (4,000 tasks): a T-number reads 1 key; words in a person's list read only that
  // person's open tasks (52 keys for a page of 51); the admin's all-teams search reads every open
  // task (1,800 here) — fine at today's size, the one to revisit if open tasks reach the thousands.
  it('a T-number is one key on the unique number index', async () => {
    const s = stats(await StaffTask.find({ 'assignees.user': people[3], bucket: 'open', number: 350 }).explain('executionStats'));
    expect(s.index).toBe('staff_task_number');
    expect(s.keys).toBeLessThanOrEqual(1);
  });

  it('words in my list stay inside my rows', async () => {
    const s = stats(await StaffTask.find({ 'assignees.user': people[3], bucket: 'open', title: { $regex: 't3', $options: 'i' } })
      .sort({ rank: 1, _id: 1 }).limit(51).explain('executionStats'));
    expect(s.index).toBe('staff_task_assignees');
    expect(s.docs).toBeLessThanOrEqual(PER_PERSON);
  });
});

describe('the side menu counts', () => {
  it('a space\'s open counts per list read only that team\'s open keys, never a task', async () => {
    const ex = await StaffTask.aggregate([
      { $match: { teams: 'procurement', bucket: 'open' } },
      { $group: { _id: '$list', n: { $sum: 1 } } },
    ]).explain('executionStats');
    const inner = ex.stages ? ex.stages[0].$cursor : ex;
    const s = stats(inner);
    const open = await StaffTask.countDocuments({ teams: 'procurement', bucket: 'open' });
    // Measured: 752 keys for 750 open tasks, 0 documents — finished tasks are skipped
    // per list inside the index, and the list id comes from the key itself.
    expect(s.index).toBe('staff_task_team_list');
    expect(s.docs).toBe(0);
    expect(s.keys).toBeLessThanOrEqual(open + 3);
  });
});

describe('due dates waiting for approval (services/taskDueRules.js)', () => {
  // A few of the 4,000 tasks wait for a manager: the list and the header count
  // must read those few, never walk every open task.
  const pendingQuery = (extra = {}) => ({
    bucket: 'open', 'dueApproval.status': 'pending', 'dueApproval.requestedBy': { $ne: people[0] }, ...extra,
  });
  beforeEach(async () => {
    const open = await StaffTask.find({ bucket: 'open' }).select('_id assignee').limit(4000).lean();
    const waiting = open.filter((_, i) => i % 100 === 0);
    await StaffTask.updateMany({ _id: { $in: waiting.map((t) => t._id) } }, {
      $set: { dueApproval: { status: 'pending', dueOn: TODAY, requestedBy: people[1], requestedAt: new Date() } },
    });
  });

  it('a head\'s list reads only their team\'s waiting tasks', async () => {
    const s = stats(await listExplain(pendingQuery({ teams: 'procurement' })));
    expect(s.index).toBe('staff_task_due_approval');
    expect(s.docs).toBeLessThanOrEqual(s.returned + 1);
  });

  it('the admin\'s list (every team) reads only waiting tasks', async () => {
    const s = stats(await listExplain(pendingQuery()));
    expect(s.index).toBe('staff_task_due_approval');
    expect(s.keys).toBeLessThan(60);
    expect(s.returned).toBeGreaterThan(0);
  });

  it('the header count is covered by the same index', async () => {
    const ex = await StaffTask.find(pendingQuery({ teams: 'procurement' })).limit(100).explain('executionStats');
    expect(stats(ex).index).toBe('staff_task_due_approval');
    expect(stats(ex).keys).toBeLessThan(30);
  });
});

describe('the Approve dates list: far dates and new dates asked for (one $or)', () => {
  // The real query (services/staffTaskService.js approvalsOr): each branch must
  // ride its own partial index, so the list reads the few waiting tasks and never
  // walks every open one — the $or is where a planner would fall back to a scan.
  let approvalsOr;
  const actor = (role, staff) => ({ _id: people[0], role, ...(staff && { staff: { active: true, ...staff } }) });
  beforeAll(async () => { ({ approvalsOr } = await import('../services/staffTaskService.js')); });
  beforeEach(async () => {
    const open = await StaffTask.find({ bucket: 'open' }).select('_id').limit(4000).lean();
    const far = open.filter((_, i) => i % 100 === 0);
    const asked = open.filter((_, i) => i % 100 === 50);
    await StaffTask.updateMany({ _id: { $in: far.map((t) => t._id) } }, {
      $set: { dueApproval: { status: 'pending', dueOn: TODAY, requestedBy: people[1], requestedAt: new Date() } },
    });
    await StaffTask.updateMany({ _id: { $in: asked.map((t) => t._id) } }, {
      $set: { lateRequest: { status: 'pending', late: true, reason: 'other', note: 'late', fromDue: TODAY, dueOn: ymd(2), requestedBy: people[2], requestedAt: new Date() } },
    });
  });
  const explainFor = (u, scope) => listExplain({ bucket: 'open', $or: approvalsOr(u, undefined, scope) });
  const planText = (ex) => JSON.stringify(ex.queryPlanner.winningPlan);

  it('a member decides nothing (owner, 2026-11-30): no query at all', () => {
    expect(approvalsOr(actor('staff', { team: 'sales' }))).toEqual([]);
  });

  for (const [who, u, scope] of [
    ['a head (requests routed to their team)', () => actor('staff', { team: 'procurement', isHead: true })],
    ['the admin (the heads\' requests)', () => actor('admin')],
    ['the admin, All (everyone)', () => actor('admin'), 'all'],
  ]) {
    it(`${who}: only the waiting tasks' keys, never a scan`, async () => {
      const ex = await explainFor(u(), scope);
      const s = stats(ex);
      expect(planText(ex)).not.toContain('COLLSCAN');
      expect(planText(ex)).not.toContain('staff_task_all');
      // ~60 of 3,000 open tasks wait (30 far dates, 30 new dates). Reading a few keys per
      // waiting task is fine; reading anywhere near the open tasks is the regression.
      // The admin reads each waiting task once per $or branch (~2 each), hence 200 not 100.
      expect(s.keys).toBeLessThan(200);
      expect(s.docs).toBeLessThan(200);
    });
  }

  it('each branch rides a partial index of waiting tasks only', async () => {
    const plan = planText(await explainFor(actor('staff', { team: 'procurement', isHead: true })));
    expect(plan).toContain('staff_task_due_approval');
    expect(plan).toMatch(/staff_task_new_date_(giver|team)/);
  });
});
