/**
 * Demo data for the every-team pages (EXPO_PUBLIC_WS_MOCK=1): made-up delays,
 * payments, points and reviews, in memory. Nothing is sent anywhere. Amounts
 * are fixed demo figures, never worked out here.
 */
import { createMockPayDeskApi, mockAddPayRow, mockPayRows } from './payDeskMock';
import type { DelayItem, GoogleReview, TeamsApi } from './teams';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

export function createMockTeamsApi(): TeamsApi {
  const payDesk = createMockPayDeskApi();
  let reviews: GoogleReview[] = [
    { id: 'g1', status: 'pending', submittedBy: { name: 'Rahul (GTM)' }, customerName: 'Karthik Rao', orderNumber: 'AB-10418', claimedStars: 5, createdAt: ago(5), version: 1 },
    { id: 'g2', status: 'verified', submittedBy: { name: 'Rahul (GTM)' }, customerName: 'Meera S', orderNumber: 'AB-10377', claimedStars: 5, stars: 5, points: 20, createdAt: ago(80), version: 2 },
  ];

  const count = (b: DelayItem['bucket']) => delays.filter((d) => d.bucket === b).length;
  const page = () => ({ summary: { late: count('late'), today: count('today'), pending: count('pending'), noReason: 1, noEta: 1 }, nextCursor: null, items: delays });
  let delays: DelayItem[] = [
    { key: 'd1', kind: 'parcel', bucket: 'late', title: 'AB-10402 · parcel to Pune', subtitle: 'Customer: Anil P', stageLabel: 'Out for delivery', dueAt: ago(26), minutesLate: 540, reason: null, order: { id: 'o2', number: 'AB-10402' }, shipmentId: 's1', etaDay: ago(48).slice(0, 10) },
    { key: 'd2', kind: 'task', bucket: 'today', title: 'T-118 · Call back Mr. Iyer', stageLabel: 'Task', dueAt: ago(-4), reason: null, task: { id: 't1', number: 118, rev: 1 } },
    { key: 'd3', kind: 'order_step', bucket: 'pending', title: 'AB-10431 · stock check', stageLabel: 'Stock check', dueAt: ago(-20), reason: null, order: { id: 'o1', number: 'AB-10431' }, flags: { noEta: true } },
  ];

  return {
    async delays() { await wait(); return page(); },
    async personDelays() { await wait(); return page(); },
    async finishTask(t) { await wait(); delays = delays.filter((d) => d.task?.id !== t.id); },
    async delayPeople() {
      await wait();
      return {
        totals: { late: 3, today: 1, pending: 4, noReason: 2, outside: 1 }, nextCursor: null, asOf: ago(0),
        people: [
          { key: 'p1', id: 'u1', name: 'Demo Staff', teamLabel: 'Operations', late: 2, today: 1, pending: 3, noReason: 1, minutesLate: 1020 },
          { key: 'p2', id: 'u2', name: 'Demo Procurement', teamLabel: 'Procurement', late: 1, today: 0, pending: 1, noReason: 1, minutesLate: 180 },
        ],
      };
    },

    async myPayments(tab) {
      await wait();
      const rows = mockPayRows().filter((p) => tab === 'all'
        || ((tab === 'open' || tab === 'to_approve') && p.status === 'submitted')
        || (tab === 'open' && (p.status === 'approved' || p.status === 'on_hold'))
        || (tab === 'to_pay' && (p.status === 'approved' || p.status === 'on_hold'))
        || (tab === 'on_hold' && p.status === 'on_hold')
        || (tab === 'paid' && p.status === 'paid')
        || (tab === 'declined' && p.status === 'declined'));
      return { requests: rows, nextCursor: null };
    },
    async cancelPayment(id) {
      await wait();
      await payDesk.act({ id }, 'cancel');
    },
    async expenseOptions() {
      await wait();
      return {
        categories: [
          { value: 'courier', label: 'Courier' },
          { value: 'fuel', label: 'Fuel' },
          { value: 'tools', label: 'Tools & supplies', noteRequired: true },
          { value: 'custom', label: 'Custom payment' },
        ],
        baseCurrency: 'INR',
        reimbursement: {
          types: [{ value: 'fuel', label: 'Fuel' }, { value: 'food', label: 'Food' }, { value: 'transport', label: 'Transportation' }, { value: 'other', label: 'Others' }],
          fuelRatePerKm: 4.5, maxKm: 500, billRequiredAbove: 500, maxAgeDays: 45, lastPayee: { name: 'Demo Staff', method: 'upi', upiId: 'demo@upi', phone: '' },
        },
        custom: { modes: [{ value: 'upi', label: 'UPI' }, { value: 'cash', label: 'Cash' }, { value: 'other', label: 'Other' }], maxRows: 30, maxRoundOff: 0.99, gstRates: [0, 5, 12, 18, 28], labels: ['Office repair'] },
      };
    },
    async raiseExpense(input) {
      await wait(400);
      const n = mockPayRows().length;
      const number = `PR-2026-0${420 + n}`;
      const id = `pr-new-${n + 1}`;
      mockAddPayRow({
        id, number, kind: 'expense', status: 'submitted', requestedBy: 'Demo Staff', teamLabel: 'Demo team',
        // Demo only: the real amount of a fuel claim is the server's (km × its rate).
        amount: input.reimbursement?.type === 'fuel' ? Math.round(Number(input.reimbursement.km) * 450) / 100 : input.amount ? Number(input.amount) : 0,
        categoryLabel: input.reimbursement ? 'Reimbursement' : input.category, description: input.description,
        payee: { name: input.payee.name, method: input.payee.method, upiId: input.payee.upiId }, createdAt: new Date().toISOString(),
      });
      return { id, number };
    },

    async roavPoints() {
      await wait();
      return {
        month: new Date().toISOString().slice(0, 7), status: 'open', points: 142, slab: 'Silver', payout: 2840,
        next: { name: 'Gold', minPoints: 200, pointsToGo: 58 },
        slabs: [{ name: 'Bronze', minPoints: 50, ratePerPoint: 15 }, { name: 'Silver', minPoints: 120, ratePerPoint: 20 }, { name: 'Gold', minPoints: 200, ratePerPoint: 25 }],
        policy: {
          rating: { minCount: 5, highAvg: 4.5, highMultiplier: 1.1, lowAvg: 3, lowMultiplier: 0.9 },
          returnRateThresholdPercent: 10, returnPenaltyMultiplier: 0.9, perOrderBonus: 5, perOrderBonusMinValue: 5000,
          discountKeep: [{ maxPercent: 0, keep: 1 }, { maxPercent: 5, keep: 0.85 }, { maxPercent: null, keep: 0.5 }], returnWindowDays: 30,
        },
        statement: { orders: 9, returnedOrders: 1, returnRate: 11.1, returnFactor: 0.9, ratingCount: 3, ratingAvg: 4.7, ratingFactor: 1, ledgerPoints: 158, finalPoints: 142 },
        bonusOrders: 7, ratingsExcluded: 1,
      };
    },
    async teamPoints(month) {
      await wait();
      return {
        month: month ?? new Date().toISOString().slice(0, 7), status: 'open', totalPoints: 318, totalSales: 7, totalSalesValue: 458849,
        people: [{ name: 'Divya', role: 'GTM head', points: 176, isMe: false, level: 'Silver', sales: 4, salesValue: 312500 }, { name: 'Demo Staff', role: 'GTM executive', points: 142, isMe: true, level: 'Silver', sales: 3, salesValue: 146349 }],
      };
    },
    async roavOrders() {
      await wait();
      return {
        nextCursor: null, ratingDetails: true,
        pending: [{ order: 'o9', orderNumber: 'AB-10431', date: ago(4), customerName: 'Nikhil R' }],
        orders: [
          {
            order: 'o18', orderNumber: 'AB-10418', date: ago(30), customerName: 'Karthik Rao', valueExGst: 38135, points: 38, status: 'counted', discountPercent: 3, discountKeep: 0.85,
            basePoints: 33, bonusPoints: 5, portions: [{ from: 0, to: 25000, multiplier: 1 }, { from: 25000, to: 38135, multiplier: 1.2 }], rating: { stars: 5, comment: 'Quick', counted: true },
            lines: [{ _id: 'x1', type: 'earn', component: 'core', points: 33, reason: null, eventAt: ago(30) }, { _id: 'x2', type: 'earn', component: 'order', points: 5, reason: null, eventAt: ago(30) }],
          },
          {
            order: 'o77', orderNumber: 'AB-10377', date: ago(100), customerName: 'Meera S', valueExGst: 12500, points: 0, status: 'reversed', isB2B: true, basePoints: 0, bonusPoints: 0,
            lines: [{ _id: 'y1', type: 'earn', component: 'core', points: 12, reason: null, eventAt: ago(100) }, { _id: 'y2', type: 'reverse', component: 'core', points: -12, reason: 'return', eventAt: ago(20) }],
          },
        ],
      };
    },
    async roavTotals() { await wait(); return { points: 158, bonusPoints: 35, reviewPoints: 20, reversedPoints: -12, orders: 8, reversedOrders: 1, orderValue: 214500, pendingOrders: 1, pendingCapped: false }; },
    async roavRatings() { await wait(); return { visible: true, ratings: [{ orderNumber: 'AB-10418', customerName: 'Karthik Rao', stars: 5, comment: 'Quick', at: ago(10), counted: true }] }; },
    async roavReviews() { await wait(); return { points: 20, rows: [{ id: 'rv1', type: 'earn', points: 20, reason: null, at: ago(12), stars: 5, customerName: 'Joseph M', orderNumber: 'AB-10422', earnMonth: null }] }; },

    async reviewPolicy() {
      await wait();
      return { canSubmit: true, canReview: true, maxPoints: 25, suggestedByStars: { 5: 20, 4: 10 } };
    },
    async reviews({ status }) {
      await wait();
      return { reviews: reviews.filter((r) => status === 'all' || r.status === status), nextCursor: null };
    },
    async submitReview(form) {
      await wait();
      const review: GoogleReview = { id: `g-${reviews.length + 1}`, status: 'pending', customerName: form.customerName || form.customerPhone, orderNumber: form.orderRef || null, claimedStars: form.claimedStars, createdAt: new Date().toISOString(), version: 1, submittedBy: { name: 'Demo Staff' }, mine: true };
      reviews = [review, ...reviews];
      return review;
    },
    async verifyReview(r, { stars, points }) {
      await wait();
      reviews = reviews.map((x) => (x.id === r.id ? { ...x, status: 'verified', stars, points, version: x.version + 1 } : x));
    },
    async rejectReview(r, reason) {
      await wait();
      reviews = reviews.map((x) => (x.id === r.id ? { ...x, status: 'rejected', reason, version: x.version + 1 } : x));
    },
  };
}
