/**
 * The records the sales calendar shows but does not own: lead follow-ups, dues, tasks.
 * One copy only — changed on the calendar, changed on the lead, and the other way round.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: MetaLead } = await import('../models/MetaLead.js');
const { default: SalesRep } = await import('../models/SalesRep.js');
const { default: Order } = await import('../models/Order.js');
const { default: StaffTask } = await import('../models/StaffTask.js');
const { default: CalendarEvent } = await import('../models/CalendarEvent.js');
const { helpers, dayFrom, workDay } = await import('./helpers/calendarStaff.js');
const { call, seller, head, marketer, admin, feed, make } = helpers(app, User);

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});

const at = (day, hhmm) => new Date(`${day}T${hhmm}:00+05:30`);
let k = 0;
const metaLead = (who, over = {}) => {
  k += 1;
  return MetaLead.create({
    sheetKey: `k${k}`, tab: 'Fortuner', sortAt: new Date(), name: 'Arun Das', phone: '9876543210', phoneKey: '9876543210', product: 'Body kit',
    ...(who && { followingUpBy: who.user._id, followingUpName: who.user.name, followingUpAt: new Date(), nextFollowUpAt: at(workDay(3), '10:30') }), ...over,
  });
};
const siteLead = async (who, over = {}) => {
  k += 1;
  // One sales profile per person (unique index), so a second lead reuses it.
  const rep = who && ((await SalesRep.findOne({ user: who.user._id })) || await SalesRep.create({ name: who.user.name, user: who.user._id }));
  return Lead.create({
    name: 'Nisha R', phone: '9876500001', identityKey: `phone:${k}`, primarySource: 'consultation', status: 'contacted',
    sources: [{ type: 'consultation', snapshot: {} }],
    ...(rep && { assignedRep: rep._id, assignedAt: new Date(), nextFollowUpAt: at(workDay(4), '12:00'), nextFollowUpSetAt: new Date() }), ...over,
  });
};
const dueOrder = (who, over = {}) => Order.create({
  user: new mongoose.Types.ObjectId(), salesUser: who.user._id,
  items: [{ product: new mongoose.Types.ObjectId(), name: 'Seat cover', quantity: 1, price: 18400 }],
  shippingAddress: { fullName: 'Star Motors', phone: '9876500000', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001', country: 'India' },
  subtotal: 18400, totalAmount: 18400, status: 'shipped', paymentStatus: 'pending',
  payLater: { approvedAt: new Date(), dispatchedAt: new Date(), dueAt: at(dayFrom(3), '23:30') }, ...over,
});
const keys = (res) => res.body.items.map((i) => i.key).sort();

describe('leads', () => {
  it('shows each lead on its day to its holder and the head only; never a phone number in the month', async () => {
    const [anjali, rahul, boss, mira] = [await seller('Anjali'), await seller('Rahul'), await head('Boss'), await marketer('Mira')];
    const m = await metaLead(anjali);
    const l = await siteLead(anjali, { followUpStatus: 'no_response' });
    await metaLead(null); // nobody holds it: no date, not on a calendar
    await siteLead(anjali, { nextFollowUpSetAt: null }); // the stale-lead sweep's date, not a promise
    await siteLead(anjali, { status: 'won' });
    const mine = await feed(anjali).expect(200);
    expect(keys(mine)).toEqual([`lead:${l._id}`, `meta:${m._id}`]);
    expect(mine.body.items.find((i) => i.kind === 'meta')).toMatchObject({ day: workDay(3), time: '10:30', category: 'lead', title: 'Arun Das · Body kit' });
    expect(mine.body.items.find((i) => i.kind === 'lead')).toMatchObject({ category: 'follow_up', lastStatus: 'No response' });
    expect(JSON.stringify(mine.body)).not.toMatch(/98765/);
    expect(keys(await feed(rahul))).toEqual([]);
    expect(keys(await feed(mira))).toEqual([]);
    expect(keys(await feed(boss))).toEqual(keys(mine));
    expect(keys(await feed(boss, `?from=${dayFrom(0)}&to=${dayFrom(20)}&people=${rahul.id}`))).toEqual([]);
  });

  it('opening one: the holder sees the phone, a colleague does not, Marketing is refused', async () => {
    const [anjali, rahul, mira] = [await seller('Anjali'), await seller('Rahul'), await marketer('Mira')];
    const m = await metaLead(anjali);
    const l = await siteLead(anjali);
    for (const [kind, id] of [['meta', m._id], ['lead', l._id]]) {
      const mine = await call(anjali, 'get', `/leads/${kind}/${id}`).expect(200);
      expect(mine.body.event.customer.phone).toMatch(/^98765/);
      expect(mine.body.event.can.work).toBe(true);
      const his = await call(rahul, 'get', `/leads/${kind}/${id}`).expect(200); // the lead sheet shows it too
      expect(JSON.stringify(his.body)).not.toMatch(/98765/);
      expect(his.body.event.can.work).toBe(false);
      await call(mira, 'get', `/leads/${kind}/${id}`).expect(403);
    }
  });

  it('saving a follow-up on the lead moves it on the calendar (one record)', async () => {
    const anjali = await seller('Anjali');
    const m = await metaLead(anjali);
    const next = workDay(8);
    await call(anjali, 'post', `/api/v1/staff/meta-leads/${m._id}/follow-ups`, { status: 'responded', nextAt: at(next, '16:00').toISOString() }).expect(200);
    const res = await feed(anjali);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ day: next, time: '16:00', category: 'follow_up' });
  });

  it('planning a follow-up for a lead moves the lead’s own date and makes no calendar copy', async () => {
    const [anjali, rahul] = [await seller('Anjali'), await seller('Rahul')];
    const m = await metaLead(anjali);
    const l = await siteLead(anjali);
    const day = workDay(6);
    for (const [kind, doc, Model] of [['meta', m, MetaLead], ['lead', l, Lead]]) {
      const body = { title: 'Talk price', category: 'follow_up', day, startTime: '11:15', lead: { kind, id: String(doc._id) } };
      const res = await make(anjali, body).expect(200);
      expect(res.body).toMatchObject({ outcome: 'planned', movedToOfficeHours: false, event: { day, time: '11:15' } });
      await make(anjali, body).expect(200); // the same tap again
      expect((await Model.findById(doc._id).lean()).nextFollowUpAt).toEqual(at(day, '11:15'));
      await make(rahul, body).expect(403);
    }
    expect((await Lead.findById(l._id).lean()).activities.filter((a) => /Talk price/.test(a.notes))).toHaveLength(1);
    expect(await CalendarEvent.countDocuments()).toBe(0);
    // Outside office hours: moved, and the answer says so.
    const night = await make(anjali, { title: 'Late', category: 'follow_up', day, startTime: '22:00', lead: { kind: 'lead', id: String(l._id) } }).expect(200);
    expect(night.body.movedToOfficeHours).toBe(true);
    // A lead nobody holds cannot be planned.
    const free = await metaLead(null);
    await make(anjali, { title: 'Free', category: 'follow_up', day, startTime: '11:00', lead: { kind: 'meta', id: String(free._id) } }).expect(409);
  });

  it('a website lead can be moved with a reason; not by a colleague, and not without one', async () => {
    const [anjali, rahul] = [await seller('Anjali'), await seller('Rahul')];
    const l = await siteLead(anjali);
    const path = `/api/v1/staff/leads/${l._id}/next-follow-up`;
    const nextAt = at(workDay(7), '14:00').toISOString();
    await call(anjali, 'post', path, { nextAt }).expect(400);
    await call(rahul, 'post', path, { nextAt, reason: 'Because I can' }).expect(403);
    await call(anjali, 'post', path, { nextAt, reason: 'Customer is travelling' }).expect(200);
    const saved = await Lead.findById(l._id).lean();
    expect(saved.nextFollowUpAt.toISOString()).toBe(nextAt);
    expect(saved.lastContactedAt).toBeNull(); // moving it is not a call
  });

  it('search finds leads by name, own first', async () => {
    const [anjali, rahul, mira] = [await seller('Anjali'), await seller('Rahul'), await marketer('Mira')];
    await metaLead(rahul, { name: 'Arun One' });
    await metaLead(anjali, { name: 'Arun Two' });
    const res = await call(anjali, 'get', '/customers?q=arun').expect(200);
    expect(res.body.customers.map((c) => [c.name, c.canPlan])).toEqual([['Arun Two', true], ['Arun One', false]]);
    expect((await call(mira, 'get', '/customers?q=arun').expect(200)).body.customers).toEqual([]);
  });
});

describe('dues', () => {
  it('the seller’s own, on the India day; the head and admin see all; Marketing and colleagues none', async () => {
    const [anjali, rahul, boss, mira, owner] = [await seller('Anjali'), await seller('Rahul'), await head('Boss'), await marketer('Mira'), await admin('Owner')];
    const o = await dueOrder(anjali);
    await dueOrder(anjali, { paymentStatus: 'paid' });
    const mine = await feed(anjali).expect(200);
    expect(mine.body.items).toHaveLength(1);
    expect(mine.body.items[0]).toMatchObject({ key: `due:${o._id}`, day: dayFrom(3), time: null, category: 'due', order: { amount: 18400 } });
    for (const who of [rahul, mira]) expect(keys(await feed(who))).toEqual([]);
    for (const who of [boss, owner]) expect(keys(await feed(who))).toEqual([`due:${o._id}`]);
  });

  it('shows no figure once part of the order was cancelled, and cannot be changed here', async () => {
    const anjali = await seller('Anjali');
    const o = await dueOrder(anjali);
    await Order.collection.updateOne({ _id: o._id }, { $set: { cancellations: [{ amount: 100 }] } });
    expect((await feed(anjali)).body.items[0].order.amount).toBeNull();
    await call(anjali, 'patch', `/events/${o._id}`, { rev: 0, day: dayFrom(9) }).expect(404);
  });
});

describe('tasks and failures', () => {
  it('the viewer’s own open tasks only, even for the head', async () => {
    const [anjali, boss] = [await seller('Anjali'), await head('Boss')];
    await call(anjali, 'post', '/api/v1/staff/tasks', { title: 'Send price list', dueOn: dayFrom(2), dueTime: '17:00', assigneeIds: [anjali.id] }).expect(201);
    const mine = await feed(anjali);
    expect(mine.body.items[0]).toMatchObject({ kind: 'task', title: 'Send price list', day: dayFrom(2), time: '17:00', category: 'task' });
    expect(keys(await feed(boss))).toEqual([]);
    expect(await StaffTask.countDocuments()).toBe(1);
  });

  it('one source failing leaves the rest on screen and says what is missing', async () => {
    const anjali = await seller('Anjali');
    await make(anjali, { title: 'Still here' });
    const spy = jest.spyOn(MetaLead, 'find').mockImplementation(() => { throw new Error('down'); });
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await feed(anjali).expect(200);
    spy.mockRestore(); quiet.mockRestore();
    expect(res.body.missing).toEqual(['meta']);
    expect(res.body.items.map((i) => i.title)).toEqual(['Still here']);
  });
});
