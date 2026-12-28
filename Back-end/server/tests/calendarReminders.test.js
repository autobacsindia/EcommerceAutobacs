/** Sales calendar reminders and messages: once each, to the right people, with no customer details. */
import { jest } from '@jest/globals';

const pops = [];
const real = await import('../services/pushService.js');
jest.unstable_mockModule('../services/pushService.js', () => ({
  ...real, sendToUsers: async (to, message) => { if (to.length) pops.push({ to: to.map((t) => String(t.userId)).sort(), ...message, url: to[0].url }); return to.length; },
}));
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: CalendarEvent } = await import('../models/CalendarEvent.js');
const { default: WorkspaceNotification } = await import('../models/WorkspaceNotification.js');
const { runCalendarReminders } = await import('../services/salesCalendar/reminders.js');
const { whenIdle } = await import('../services/salesCalendar/notify.js');
const { helpers, dayFrom } = await import('./helpers/calendarStaff.js');
const { call, seller, head, make } = helpers(app, User);

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
beforeEach(() => { pops.length = 0; });
afterEach(async () => { await whenIdle(); await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});
const reminders = () => pops.filter((p) => p.title.startsWith('Reminder'));
const start = (day, hhmm) => new Date(`${day}T${hhmm}:00+05:30`).getTime();

it('goes out once at the chosen time, however many sweeps run at once', async () => {
  const anjali = await seller('Anjali');
  const day = dayFrom(2);
  await make(anjali, { day, startTime: '15:30', reminderMin: 30, customer: { name: 'Arun', phone: '9876543210' } }).expect(201);
  await runCalendarReminders(new Date(start(day, '14:59')));
  expect(reminders()).toHaveLength(0);
  const due = new Date(start(day, '15:00'));
  await Promise.all([runCalendarReminders(due), runCalendarReminders(due), runCalendarReminders(due)]);
  await runCalendarReminders(new Date(start(day, '15:05')));
  expect(reminders()).toHaveLength(1);
  expect(reminders()[0]).toMatchObject({ to: [anjali.id], title: 'Reminder: Visit Kochi centre' });
  expect(reminders()[0].body).toMatch(/3:30 pm/);
  expect(JSON.stringify(pops)).not.toMatch(/Arun|98765/);
  const lines = await WorkspaceNotification.find({ kind: 'calendar_reminder' }).lean();
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({ path: expect.stringMatching(/^\/calendar\/event\/[a-f0-9]{24}$/), group: 'calendar' });
});

it('follows the event: moved, edited after sending, done, deleted, or no reminder', async () => {
  const anjali = await seller('Anjali');
  const [day, later] = [dayFrom(2), dayFrom(5)];
  const e = (await make(anjali, { day, startTime: '15:30' })).body.event;
  await call(anjali, 'patch', `/events/${e.id}`, { rev: 0, day: later }).expect(200);
  await runCalendarReminders(new Date(start(day, '15:21')));
  expect(reminders()).toHaveLength(0);
  await runCalendarReminders(new Date(start(later, '15:21')));
  expect(reminders()).toHaveLength(1);
  await call(anjali, 'patch', `/events/${e.id}`, { rev: 1, title: 'Typo fixed' }).expect(200);
  await runCalendarReminders(new Date(start(later, '15:22')));
  expect(reminders()).toHaveLength(1);

  const done = (await make(anjali, { day })).body.event;
  await call(anjali, 'post', `/events/${done.id}/done`, { rev: 0, done: true }).expect(200);
  const gone = (await make(anjali, { day })).body.event;
  await call(anjali, 'delete', `/events/${gone.id}?rev=0`).expect(200);
  await make(anjali, { day, reminderMin: null });
  await make(anjali, { day: dayFrom(-1) }); // already over
  await runCalendarReminders(new Date(start(day, '15:25')));
  expect(reminders()).toHaveLength(1);
});

it('an all-day event counts from 10 am; one missed by hours is dropped, not sent late', async () => {
  const anjali = await seller('Anjali');
  const day = dayFrom(3);
  await make(anjali, { day, startTime: '', reminderMin: 60 });
  await make(anjali, { day, startTime: '16:00', title: 'Missed' });
  expect((await runCalendarReminders(new Date(start(day, '09:00')))).sent).toBe(1);
  expect(await runCalendarReminders(new Date(start(day, '20:00')))).toEqual({ sent: 0, dropped: 1 });
  expect(await CalendarEvent.countDocuments({ remindAt: { $ne: null } })).toBe(0);
});

it('a team event reminds everyone still in GTM; a leaver hears nothing', async () => {
  const [anjali, rahul, boss] = [await seller('Anjali'), await seller('Rahul'), await head('Boss')];
  const day = dayFrom(2);
  await make(boss, { day, wholeTeam: true, startTime: '15:30' }).expect(201);
  await User.updateOne({ _id: rahul.id }, { $set: { role: 'customer', 'staff.active': false } });
  await runCalendarReminders(new Date(start(day, '15:20')));
  expect(reminders()[0].to).toEqual([anjali.id, boss.id].sort());
});

it('tells people when someone else adds them or moves it, never the person who did it', async () => {
  const [anjali, rahul, boss] = [await seller('Anjali'), await seller('Rahul'), await head('Boss')];
  const e = (await make(boss, { assigneeIds: [anjali.id, boss.id] })).body.event;
  await whenIdle();
  expect(pops.map((p) => [p.title, p.to])).toEqual([['Boss added you to: Visit Kochi centre', [anjali.id]]]);
  expect(pops[0].url).toBe(`/team/calendar?event=${e.id}`);
  pops.length = 0;
  await call(boss, 'patch', `/events/${e.id}`, { rev: 0, assigneeIds: [anjali.id, rahul.id], startTime: '16:00' }).expect(200);
  await whenIdle();
  expect(pops.map((p) => [p.title.split(':')[0], p.to]).sort()).toEqual([['Boss added you to', [rahul.id]], ['New time', [anjali.id]]].sort());
});
