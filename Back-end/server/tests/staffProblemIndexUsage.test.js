/**
 * The problem lists must read about one page through an index, not scan every
 * problem. Measured with explain() on 4,000 problems across teams and statuses
 * (first run: a department filter read 84 docs for a 20-row page; {team, _id} made it 21),
 * using the service's own filters (visibleFilter) the way listProblems builds them.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import * as dbHandler from './db-handler.js';
import StaffProblem from '../models/StaffProblem.js';
import { visibleFilter } from '../services/staffProblemService.js';

jest.setTimeout(120000);

const PAGE = 20;
const TEAMS = ['sales', 'procurement', 'accounts', 'operations'];
const STATUSES = ['open', 'trying', 'resolved'];
const stats = (e) => ({
  plan: JSON.stringify(e.queryPlanner.winningPlan),
  keys: e.executionStats.totalKeysExamined,
  docs: e.executionStats.totalDocsExamined,
});

const people = Array.from({ length: 40 }, () => new mongoose.Types.ObjectId());
const me = people[0];
const member = { _id: me, role: 'staff', staff: { team: 'operations', isHead: false, active: true } };
const head = { _id: me, role: 'staff', staff: { team: 'operations', isHead: true, active: true } };
const admin = { _id: new mongoose.Types.ObjectId(), role: 'admin' };

const explain = (and, sort = { _id: -1 }) => {
  const parts = and.filter((f) => Object.keys(f).length);
  return StaffProblem.find(parts.length ? { $and: parts } : {}).sort(sort).limit(PAGE + 1).explain('executionStats');
};

beforeAll(async () => {
  await dbHandler.connect();
  await StaffProblem.syncIndexes();
});
// tests/setup.js clears the database after every test, so each one seeds its own.
beforeEach(async () => {
  await StaffProblem.insertMany(Array.from({ length: 4000 }, (_, i) => ({
    title: `P${i}`, by: people[i % people.length], team: TEAMS[i % TEAMS.length], status: STATUSES[i % STATUSES.length],
  })));
});
afterAll(async () => { await dbHandler.closeDatabase(); });

test.each([
  ['member, my problems', () => [visibleFilter(member), { by: me }]],
  ['member, solved by the team', () => [visibleFilter(member), { status: 'resolved' }]],
  ['head, my team', () => [visibleFilter(head)]],
  ['admin, everything', () => [visibleFilter(admin)]],
  ['admin, one department', () => [visibleFilter(admin), { team: 'sales' }]],
])('%s reads about one page, through an index', async (_name, and) => {
  const s = stats(await explain(and()));
  console.log(_name, s.keys, s.docs);
  expect(s.plan).not.toContain('COLLSCAN');
  expect(s.docs).toBeLessThanOrEqual(PAGE * 2);
});

test('admin, recently updated, walks the updatedAt index without a sort', async () => {
  const s = stats(await explain([visibleFilter(admin)], { updatedAt: -1, _id: -1 }));
  expect(s.plan).not.toContain('COLLSCAN');
  expect(s.plan).not.toContain('"stage":"SORT"');
  expect(s.docs).toBeLessThanOrEqual(PAGE * 2);
});
