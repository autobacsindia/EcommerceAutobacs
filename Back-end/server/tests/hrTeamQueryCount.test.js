/**
 * Measurement guard for the team views and reminders: the number of database
 * queries must NOT grow with team size (no per-person reads / N+1).
 */
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const dbHandler = await import('./db-handler.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: AttendancePunch } = await import('../models/hr/AttendancePunch.js');
const { todaySummary } = await import('../services/hr/team/today.js');
const { teamCalendar } = await import('../services/hr/team/calendar.js');
const { sendClockReminders } = await import('../services/hr/notify/reminders.js');
const { istDate } = await import('../services/hr/attendance/time.js');

const CREATOR = new mongoose.Types.ObjectId();
const HR = { _id: new mongoose.Types.ObjectId(), role: 'admin' };
let seq = 0;

async function addPeople(count) {
  const today = istDate(new Date());
  const docs = Array.from({ length: count }, () => {
    seq += 1;
    return {
      name: `P${String(seq).padStart(4, '0')}`, user: new mongoose.Types.ObjectId(), team: 'sales',
      employeeCode: `QC-${seq}`, status: 'active', createdBy: CREATOR,
    };
  });
  const rows = await EmployeeProfile.insertMany(docs);
  await AttendancePunch.insertMany(rows.map((r, i) => ({
    employee: r._id, clientPunchId: `q-${seq}-${i}`, type: 'in', at: new Date(), receivedAt: new Date(), date: today,
  })));
}

async function countQueries(fn) {
  let n = 0;
  mongoose.set('debug', () => { n += 1; });
  try { await fn(); } finally { mongoose.set('debug', false); }
  return n;
}

beforeAll(async () => { await dbHandler.connect(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

test('today / calendar / reminders: same query count for 5 and 60 people', async () => {
  await addPeople(5);
  const small = {
    today: await countQueries(() => todaySummary(HR)),
    calendar: await countQueries(() => teamCalendar(HR, { from: '2026-12-01', to: '2026-12-31' })),
    reminders: await countQueries(() => sendClockReminders(new Date('2026-12-01T03:00:00Z'))),
  };
  await addPeople(55);
  const big = {
    today: await countQueries(() => todaySummary(HR)),
    calendar: await countQueries(() => teamCalendar(HR, { from: '2026-12-01', to: '2026-12-31' })),
    reminders: await countQueries(() => sendClockReminders(new Date('2026-12-01T03:00:00Z'))),
  };
  expect(big).toEqual(small);
  expect(small.today).toBeLessThanOrEqual(8);
});
