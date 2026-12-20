/**
 * The weekly scorecard reads many collections; each read must ride an index, never
 * walk a whole collection (orders, leads, hot-soup rows and tasks only grow).
 * Captures every query the scorecard makes and asks MongoDB for its plan.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const models = {
  SalesRep: (await import('../models/SalesRep.js')).default,
  Lead: (await import('../models/Lead.js')).default,
  MetaLead: (await import('../models/MetaLead.js')).default,
  SalesQuotation: (await import('../models/SalesQuotation.js')).default,
  Order: (await import('../models/Order.js')).default,
  FollowUpDelay: (await import('../models/FollowUpDelay.js')).default,
  StaffTask: (await import('../models/StaffTask.js')).default,
  GtmReplyDay: (await import('../models/GtmReplyDay.js')).default,
};
const svc = await import('../services/roleScorecardService.js');

jest.setTimeout(120000);
beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all([User, ...Object.values(models)].map((M) => M.syncIndexes()));
});
afterAll(async () => { await dbHandler.closeDatabase(); });

const stagesOf = (plan, out = []) => {
  if (!plan) return out;
  out.push(plan.stage);
  (plan.inputStages || []).forEach((p) => stagesOf(p, out));
  stagesOf(plan.inputStage, out);
  stagesOf(plan.queryPlan, out);
  return out;
};

it('every scorecard query uses an index (no COLLSCAN)', async () => {
  const ist = (d, hh) => new Date(Date.UTC(2026, 11, d, hh - 5, -30));
  const lead = { _id: new mongoose.Types.ObjectId(), name: 'A', email: 'a@x.test', role: 'staff', staff: { team: 'sales', active: true, subRole: 'lead', addedAt: ist(1, 10) } };
  await User.collection.insertOne(lead);
  await models.SalesRep.collection.insertOne({ name: 'A', user: lead._id });

  const captured = [];
  for (const [name, M] of Object.entries(models)) {
    const agg = M.aggregate.bind(M);
    jest.spyOn(M, 'aggregate').mockImplementation((pipeline) => { captured.push({ name, M, filter: pipeline[0].$match }); return agg(pipeline); });
    const find = M.find.bind(M);
    jest.spyOn(M, 'find').mockImplementation((filter, ...rest) => { captured.push({ name, M, filter }); return find(filter, ...rest); });
  }
  await svc.roleScorecard(lead, {}, ist(17, 15));
  expect(captured.length).toBeGreaterThanOrEqual(12);

  const scans = [];
  for (const { name, M, filter } of captured) {
    // eslint-disable-next-line no-await-in-loop
    const plan = await M.collection.find(filter).explain('queryPlanner');
    const stages = stagesOf(plan.queryPlanner.winningPlan);
    if (stages.includes('COLLSCAN')) scans.push(`${name}: ${JSON.stringify(filter)}`);
  }
  expect(scans).toEqual([]);
});
