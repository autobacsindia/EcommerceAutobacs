/**
 * Demo data for the GTM pages (EXPO_PUBLIC_WS_MOCK=1), in memory. Nothing is sent
 * anywhere. Totals and quotes are fixed demo figures, the way the server's are its own.
 */
import { ApiError } from './http';
import type { GtmApi } from './gtm';
import type { CallRow } from '../lib/calls';
import type { PersonActivity } from '../lib/salesActivity';
import type { RescueRow } from '../lib/followUps';
import type { SalesCoupon } from '../lib/salesCoupons';
import { addDays, istDate } from '../lib/dates';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

const week = () => Array.from({ length: 7 }, (_, i) => {
  const day = addDays(istDate(), i - 6);
  return { day, followUps: [12, 15, 9, 20, 18, 0, 7][i], messages: [8, 10, 6, 14, 11, 0, 4][i], calls: [5, 7, 3, 9, 6, 0, 2][i] };
});

const person = (id: string, name: string, head: boolean, f: number): PersonActivity => ({
  id, name, head,
  totals: { followUps: f, messages: Math.round(f * 0.7), calls: Math.round(f * 0.4) },
  daysAtTarget: Math.min(5, Math.floor(f / 15)), workdays: 6, averagePerWorkday: Math.round((f / 6) * 10) / 10,
  days: week(),
});

const calls: CallRow[] = [
  {
    id: 'c1', phone: '+919800000301', customerName: 'Nikhil R', leadId: 'w1', status: 'missed', durationSec: 0, startedAt: ago(1),
    agent: { id: 'u-me', name: 'You' }, agentPhone: null, usualAgent: { id: 'u-me', name: 'You' },
    callback: { needed: true, owner: { id: 'u-me', name: 'You' }, doneAt: null, doneByName: '', how: null },
    hasRecording: false, canPlay: false, canMarkCalledBack: true,
  },
  {
    id: 'c2', phone: '+919800000302', customerName: '', leadId: null, status: 'missed', durationSec: 0, startedAt: ago(3),
    agent: null, agentPhone: null, usualAgent: null,
    callback: { needed: true, owner: null, doneAt: null, doneByName: '', how: null },
    hasRecording: false, canPlay: false, canMarkCalledBack: true,
  },
  {
    id: 'c3', phone: '+919800000303', customerName: 'Sreeja P', leadId: 'w2', status: 'answered', durationSec: 245, startedAt: ago(5),
    agent: { id: 'u2', name: 'Divya' }, agentPhone: null, usualAgent: null,
    callback: { needed: false, owner: null, doneAt: null, doneByName: '', how: null },
    hasRecording: true, canPlay: true, canMarkCalledBack: false,
  },
];

const rescue: RescueRow[] = [
  {
    leadId: 'r1', name: 'Arjun Nair', phoneEnd: '4410', phone: '+919800004410', amount: 24850, attempts: 2, reason: 'Payment failed', lastAt: ago(20),
    items: [{ name: 'Bushranger roof rack', variant: 'Large', quantity: 1 }, { name: 'LED light bar', variant: null, quantity: 2 }],
    followingUp: { name: 'You', mine: true }, rescue: null, canSend: true, blocked: null,
  },
  {
    leadId: 'r2', name: 'Liya Thomas', phoneEnd: '8820', phone: null, amount: 6400, attempts: 1, reason: 'Payment expired', lastAt: ago(52),
    items: [{ name: 'Seat cover set', variant: 'Black', quantity: 1 }],
    followingUp: { name: 'Divya', mine: false },
    rescue: { state: 'ready', at: ago(30), byName: 'Divya', total: 6400, sends: 1, nextAt: ago(-48), message: { status: 'delivered', words: 'Delivered', error: null, at: ago(30) } },
    canSend: false, blocked: 'Divya sent a link less than 3 days ago.',
  },
];

let coupons: SalesCoupon[] = [
  {
    id: 'sc1', code: 'GTM-ANU-7Q2K', type: 'percentage', value: 8, expiresAt: ago(-24 * 10), createdAt: ago(26), status: 'unused', order: null,
    products: [{ id: 'p1', name: 'Bushranger roof rack', slug: 'bushranger-roof-rack' }],
  },
  {
    id: 'sc2', code: 'GTM-ANU-3MZ8', type: 'fixed', value: 500, expiresAt: null, createdAt: ago(120), status: 'used',
    order: { id: 'o1', number: 'AB-10422', total: 18400, paymentStatus: 'paid' },
    products: [{ id: 'p2', name: 'LED light bar', slug: 'led-light-bar' }, { id: 'p3', name: 'Seat cover set', slug: 'seat-cover-set' }],
  },
];

let target = { dailyFollowUps: 15, dailyNewLeads: 5, updatedAt: ago(200), updatedByName: 'Admin' };

export function createMockGtmApi(): GtmApi {
  return {
    async myDay() {
      await wait();
      return {
        day: istDate(), followUps: 9, messages: 6, calls: 4, target: target.dailyFollowUps, left: Math.max(0, target.dailyFollowUps - 9),
        taken: 3, takenTarget: target.dailyNewLeads, takenLeft: Math.max(0, target.dailyNewLeads - 3), overdue: 2,
        streak: 3, streakCapped: false, badges: [{ key: 'early', label: 'Early bird', hint: 'First follow-up before 10 am' }], week: week(),
      };
    },
    async noteCallTap() { await wait(50); },
    async teamActivity(from, to) {
      await wait();
      return { from, to, target: target.dailyFollowUps, people: [person('u1', 'Anoop', true, 88), person('u2', 'Divya', false, 64), person('u3', 'Rahul', false, 41)] };
    },
    async target() { await wait(); return target; },
    async setTarget(field, value) {
      await wait();
      target = { ...target, [field]: value, updatedAt: new Date().toISOString(), updatedByName: 'You' };
      return target;
    },
    async metrics(days) {
      await wait();
      return {
        days,
        definitions: { replyTime: 'Office minutes from a customer message to our first reply.', closing: 'Customers responded to who paid for an order.' },
        people: [
          { userId: 'u1', name: 'Anoop', replyTime: { replies: 120, avgOfficeMinutes: 18 }, closing: { responded: 60, chats: 40, leads: 12, metaLeads: 8, closed: 9, ratePercent: 15 } },
          { userId: 'u2', name: 'Divya', replyTime: { replies: 84, avgOfficeMinutes: 72 }, closing: { responded: 41, chats: 30, leads: 6, metaLeads: 5, closed: 4, ratePercent: 9.8 } },
        ],
      };
    },

    async callSummary() { await wait(); return { toCallBack: 2, missedToday: 2, answeredToday: 1, seesAll: true }; },
    async callPeople() { await wait(); return [{ userId: 'u1', name: 'Anoop', head: true }, { userId: 'u2', name: 'Divya', head: false }]; },
    async calls(opts) {
      await wait();
      let rows = opts.view === 'callback' ? calls.filter((c) => c.callback.needed) : calls;
      if (opts.view === 'calls' && opts.status) rows = rows.filter((c) => c.status === opts.status);
      if (opts.agent) rows = rows.filter((c) => c.agent?.id === opts.agent);
      return { calls: rows, nextCursor: null, seesAll: true };
    },
    async calledBack(id) {
      await wait();
      const c = calls.find((x) => x.id === id);
      if (!c) throw new ApiError('Call not found.', 404);
      c.callback = { ...c.callback, needed: false, doneAt: new Date().toISOString(), doneByName: 'You', how: 'button' };
      c.canMarkCalledBack = false;
      return c;
    },

    async rescueList() { await wait(); return { rows: rescue, nextCursor: null, templateReady: true, canSend: true, lookbackDays: 30, gapDays: 3 }; },
    async rescueQuote(leadId) {
      await wait();
      if (leadId !== 'r1') throw new ApiError('Someone already sent a link.', 409);
      return {
        total: 25350, previousTotal: 24850, changed: true, note: 'Prices from the catalogue now. Delivery is added at checkout.',
        lines: [{ name: 'Bushranger roof rack', variant: 'Large', quantity: 1, price: 19950 }, { name: 'LED light bar', variant: null, quantity: 2, price: 2700 }],
      };
    },
    async rescueSend(leadId, expectedTotal) {
      await wait(500);
      const r = rescue.find((x) => x.leadId === leadId);
      if (!r) throw new ApiError('Not found.', 404);
      r.rescue = { state: 'ready', at: new Date().toISOString(), byName: 'You', total: expectedTotal, sends: 1, nextAt: null, message: { status: 'sent', words: 'Sent', error: null, at: new Date().toISOString() } };
      r.canSend = false;
      r.blocked = 'You just sent a link.';
      return { outcome: 'sent', message: 'Sent on WhatsApp (demo).', total: expectedTotal };
    },

    async coupons() { await wait(); return { coupons, nextCursor: null, rules: { maxPercent: 10, maxProducts: 20, maxExpiryDays: 180 } }; },
    async makeCoupon(body) {
      await wait(400);
      const c: SalesCoupon = {
        id: `sc${coupons.length + 1}`, code: `GTM-DEMO-${coupons.length + 1}X`, type: body.type, value: body.value,
        expiresAt: body.expiresAt ?? null, createdAt: new Date().toISOString(), status: 'unused', order: null,
        products: body.productIds.map((id) => ({ id, name: `Product ${id}`, slug: id })),
      };
      coupons = [c, ...coupons];
      return c;
    },
  };
}
