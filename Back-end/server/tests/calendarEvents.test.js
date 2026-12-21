/**
 * Sales calendar events (/api/v1/staff/calendar): who sees, changes and assigns what,
 * by role and by guessing an id; dates and times; two people editing at once; a double
 * tap; someone who has left.
 */
import { jest } from '@jest/globals';

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: CalendarEvent } = await import('../models/CalendarEvent.js');
const { helpers, dayFrom } = await import('./helpers/calendarStaff.js');
const { whenIdle } = await import('../services/salesCalendar/notify.js');
const { call, seller, head, marketer, member, admin, customer, feed, make } = helpers(app, User);

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); await CalendarEvent.syncIndexes(); });
afterEach(async () => { await whenIdle(); await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});
const titles = (res) => res.body.items.map((i) => i.title);

describe('who gets in', () => {
  it('no login 401, customer and other teams 403', async () => {
    await call(null, 'get', `/?from=${dayFrom(0)}&to=${dayFrom(1)}`).expect(401);
    await feed(await customer()).expect(403);
    await feed(await member('accounts')).expect(403);
    await make(await member('procurement')).expect(403);
  });
});

describe('who sees what', () => {
  it('a seller sees their own and team events, not a colleague’s: not in the list, not by id', async () => {
    const [anjali, rahul, boss] = [await seller('Anjali'), await seller('Rahul'), await head('Boss')];
    const mine = (await make(anjali, { title: 'Anjali only', customer: { name: 'Arun', phone: '9876543210' } }).expect(201)).body.event;
    await make(boss, { title: 'Team review', wholeTeam: true }).expect(201);

    expect(titles(await feed(anjali).expect(200)).sort()).toEqual(['Anjali only', 'Team review']);
    const his = await feed(rahul).expect(200);
    expect(titles(his)).toEqual(['Team review']);
    expect(his.body.people).toEqual([]);
    // Asking for her calendar by id changes nothing.
    expect(titles(await feed(rahul, `?from=${dayFrom(0)}&to=${dayFrom(9)}&people=${anjali.id}`))).toEqual(['Team review']);
    await call(rahul, 'get', `/events/${mine.id}`).expect(404);
    await call(rahul, 'patch', `/events/${mine.id}`, { rev: 0, title: 'Hacked' }).expect(404);
    await call(rahul, 'post', `/events/${mine.id}/done`, { rev: 0, done: true }).expect(404);
    await call(rahul, 'delete', `/events/${mine.id}?rev=0`).expect(404);
    expect(titles(await feed(boss))).toEqual(expect.arrayContaining(['Anjali only', 'Team review']));
  });

  it('Marketing sees meetings without customer or notes, never follow-ups; its own in full', async () => {
    const [anjali, mira] = [await seller('Anjali'), await marketer('Mira')];
    const meet = (await make(anjali, { title: 'Meet a customer', description: 'call 9876543210', customer: { name: 'Arun', phone: '9876543210' } })).body.event;
    const fu = (await make(anjali, { title: 'Call back', category: 'follow_up' })).body.event;
    const res = await feed(mira).expect(200);
    expect(titles(res)).toEqual(['Meet a customer']);
    expect(JSON.stringify(res.body)).not.toMatch(/Arun|9876543210/);
    const one = await call(mira, 'get', `/events/${meet.id}`).expect(200);
    expect(JSON.stringify(one.body)).not.toMatch(/Arun|9876543210/);
    expect(one.body.event).toMatchObject({ detailsHidden: true, can: { edit: false, work: false } });
    await call(mira, 'get', `/events/${fu.id}`).expect(404);

    const hers = (await make(mira, { title: 'Shoot the new kits', category: 'follow_up', assigneeIds: [anjali.id], description: 'Bring keys' }).expect(201)).body.event;
    expect(hers).toMatchObject({ description: 'Bring keys', can: { edit: true } });
    expect(titles(await feed(anjali))).toContain('Shoot the new kits');
  });

  it('the head sees sales, not a marketer’s private entry; admin sees all; the people filter works', async () => {
    const [anjali, rahul, boss, mira, owner] = [await seller('Anjali'), await seller('Rahul'), await head('Boss'), await marketer('Mira'), await admin('Owner')];
    const own = (await make(mira, { title: 'Mira alone' }).expect(201)).body.event;
    await make(anjali, { title: 'A' });
    await make(rahul, { title: 'R' });
    expect(titles(await feed(boss)).sort()).toEqual(['A', 'R']);
    await call(boss, 'get', `/events/${own.id}`).expect(404);
    expect(titles(await feed(owner)).sort()).toEqual(['A', 'Mira alone', 'R']);
    const only = await feed(boss, `?from=${dayFrom(0)}&to=${dayFrom(9)}&people=${rahul.id}`);
    expect(titles(only)).toEqual(['R']);
    expect(only.body.people.map((p) => p.name)).toEqual(expect.arrayContaining(['Anjali', 'Rahul', 'Boss']));
  });
});

describe('who gives work to whom', () => {
  it('a seller only to themselves; head, Marketing and admin to GTM only', async () => {
    const [anjali, rahul, boss, acct] = [await seller('Anjali'), await seller('Rahul'), await head('Boss'), await member('accounts')];
    await make(anjali, { assigneeIds: [rahul.id] }).expect(403);
    await make(anjali, { wholeTeam: true }).expect(403);
    await make(boss, { assigneeIds: [acct.id] }).expect(400);
    const res = await make(boss, { assigneeIds: [anjali.id, rahul.id, anjali.id] }).expect(201);
    expect(res.body.event.people.map((p) => p.name).sort()).toEqual(['Anjali', 'Rahul']);
    // A seller cannot slip a colleague in while editing their own either.
    const own = (await make(anjali)).body.event;
    await call(anjali, 'patch', `/events/${own.id}`, { rev: 0, assigneeIds: [anjali.id, rahul.id] }).expect(403);
  });

  it('someone given an event may move it and finish it, not rewrite or delete it', async () => {
    const [anjali, boss] = [await seller('Anjali'), await head('Boss')];
    const e = (await make(boss, { assigneeIds: [anjali.id] })).body.event;
    await call(anjali, 'patch', `/events/${e.id}`, { rev: 0, title: 'Mine now' }).expect(403);
    await call(anjali, 'delete', `/events/${e.id}?rev=0`).expect(403);
    const moved = await call(anjali, 'patch', `/events/${e.id}`, { rev: 0, day: dayFrom(4), startTime: '11:00' }).expect(200);
    expect(moved.body.event).toMatchObject({ day: dayFrom(4), time: '11:00', rev: 1 });
    const done = await call(anjali, 'post', `/events/${e.id}/done`, { rev: 1, done: true, outcome: 'responded', note: 'Wants red' }).expect(200);
    expect(done.body.event).toMatchObject({ done: true, doneByName: 'Anjali', outcome: { label: 'Responded', note: 'Wants red' } });
    // The same tap again changes nothing.
    expect((await call(anjali, 'post', `/events/${e.id}/done`, { rev: 1, done: true, outcome: 'responded', note: 'Wants red' }).expect(200)).body.outcome).toBe('unchanged');
  });

  it('someone who left: marked, still visible to the head, who can hand it on; not offered for new work', async () => {
    const [anjali, rahul, boss] = [await seller('Anjali'), await seller('Rahul'), await head('Boss')];
    const e = (await make(rahul, { title: 'Rahul’s visit' })).body.event;
    await User.updateOne({ _id: rahul.id }, { $set: { role: 'customer', 'staff.active': false } });
    await make(boss, { assigneeIds: [rahul.id] }).expect(400);
    const seen = await feed(boss);
    expect(seen.body.items[0].people).toEqual([{ id: rahul.id, name: 'Rahul', left: true }]);
    expect(seen.body.people.find((p) => p.id === rahul.id)).toMatchObject({ left: true });
    // Fixing the title does not trip over the leaver.
    await call(boss, 'patch', `/events/${e.id}`, { rev: 0, title: 'Visit', assigneeIds: [rahul.id] }).expect(200);
    await call(boss, 'patch', `/events/${e.id}`, { rev: 1, assigneeIds: [anjali.id] }).expect(200);
    expect(titles(await feed(anjali))).toEqual(['Visit']);
  });
});

describe('repeats and clashes', () => {
  it('a double tap, even at the same instant, makes one event', async () => {
    const anjali = await seller('Anjali');
    const body = { clientId: 'form-12345678' };
    const both = await Promise.all([make(anjali, body), make(anjali, body), make(anjali, body)]);
    expect(both.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(new Set(both.map((r) => r.body.event.id)).size).toBe(1);
    expect(await CalendarEvent.countDocuments()).toBe(1);
    // Another person's form with the same id is another event.
    await make(await seller('Rahul'), body).expect(201);
  });

  it('two people save at once: one wins, the other gets 409 with the winner’s version', async () => {
    const [anjali, boss] = [await seller('Anjali'), await head('Boss')];
    const e = (await make(anjali)).body.event;
    const res = await Promise.all([
      call(anjali, 'patch', `/events/${e.id}`, { rev: 0, title: 'From Anjali' }),
      call(boss, 'patch', `/events/${e.id}`, { rev: 0, title: 'From Boss' }),
    ]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    const [won, lost] = res[0].status === 200 ? res : [res[1], res[0]];
    expect(lost.body).toMatchObject({ outcome: 'changed', event: { title: won.body.event.title, rev: 1 } });
  });

  it('deleted: gone from the list and by id, kept in the database', async () => {
    const anjali = await seller('Anjali');
    const e = (await make(anjali)).body.event;
    await call(anjali, 'delete', `/events/${e.id}?rev=9`).expect(409);
    await call(anjali, 'delete', `/events/${e.id}?rev=0`).expect(200);
    expect(titles(await feed(anjali))).toEqual([]);
    await call(anjali, 'patch', `/events/${e.id}`, { rev: 1, title: 'x' }).expect(404);
    expect((await CalendarEvent.findById(e.id).lean()).deletedAt).toBeInstanceOf(Date);
  });
});

describe('dates and input', () => {
  it('keeps the India day and time exactly, around midnight and at month ends', async () => {
    const anjali = await seller('Anjali');
    for (const [day, startTime] of [['2026-12-31', '23:55'], ['2027-01-01', '00:05'], ['2027-02-28', '']]) {
      const { event } = (await make(anjali, { title: day, day, startTime }).expect(201)).body;
      expect(event).toMatchObject({ day, time: startTime || null });
      expect(titles(await feed(anjali, `?from=${day}&to=${day}`))).toEqual([day]);
    }
  });

  it.each([
    [{ title: '   ' }], [{ title: 'x'.repeat(121) }], [{ title: { $gt: '' } }], [{ day: '2027-02-30' }], [{ day: '1999-01-01' }],
    [{ startTime: '25:00' }], [{ startTime: '15:00', endTime: '14:00' }], [{ startTime: '', endTime: '14:00' }],
    [{ category: 'party' }], [{ colour: 'red; x' }], [{ reminderMin: 7 }], [{ assigneeIds: 'me' }], [{ customer: { phone: 'abc' } }],
  ])('refuses %j', async (over) => {
    await make(await seller('Anjali'), over).expect(400);
  });

  it('refuses a missing, backwards or too long range', async () => {
    const anjali = await seller('Anjali');
    await feed(anjali, '').expect(400);
    await feed(anjali, '?from=2026-12-10&to=2026-12-01').expect(400);
    await feed(anjali, '?from=2026-01-01&to=2026-12-01').expect(400);
    await feed(anjali, '?from=2026-11-30&to=2027-01-10').expect(200); // six full weeks
  });
});
