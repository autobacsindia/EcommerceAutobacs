/**
 * Demo data for everyone's Roav Points (EXPO_PUBLIC_WS_MOCK=1), in memory.
 * The totals are fixed demo figures, the way the server's are its own.
 */
import type { IncentiveEntry, IncentivesApi } from './incentives';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const month = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7);

const entries = (): IncentiveEntry[] => [
  { _id: 'e1', type: 'earn', status: 'earned', month: month(), monthStatus: 'open', person: { earnerKey: 'u1', name: 'Anoop' }, order: 'o1', orderNumber: 'AB-10418', component: 'core', points: 38.14, reason: null, eventAt: ago(30), inputs: { valueExGst: 38135 } },
  { _id: 'e2', type: 'earn', status: 'earned', month: month(), monthStatus: 'open', person: { earnerKey: 'u2', name: 'Divya' }, order: null, orderNumber: '', component: 'review', points: 5, reason: null, eventAt: ago(50), inputs: { customerName: 'Meera S' } },
  { _id: 'e3', type: 'reverse', status: 'reversed', month: month(), monthStatus: 'open', person: { earnerKey: 'u1', name: 'Anoop' }, order: 'o3', orderNumber: 'AB-10377', component: 'core', points: -12.5, reason: 'return', eventAt: ago(90), inputs: { valueExGst: 12500 } },
];

export function createMockIncentivesApi(): IncentivesApi {
  return {
    async entries(f) {
      await wait();
      return { entries: entries().filter((e) => (!f.person || e.person.earnerKey === f.person) && (!f.status || e.status === f.status)), nextCursor: null };
    },
    async entriesTotals(f) {
      await wait();
      return {
        from: f.from, to: f.to,
        totals: { entries: 3, points: 30.64, earnedPoints: 43.14, reversedPoints: -12.5, orders: 2, orderValue: 50635 },
        byPerson: [
          { earnerKey: 'u1', name: 'Anoop', points: 25.64, earnedPoints: 38.14, reversedPoints: -12.5, entries: 2, orders: 2 },
          { earnerKey: 'u2', name: 'Divya', points: 5, earnedPoints: 5, reversedPoints: 0, entries: 1, orders: 0 },
        ],
        people: [{ earnerKey: 'u1', name: 'Anoop' }, { earnerKey: 'u2', name: 'Divya' }],
      };
    },
    async month(m) {
      await wait();
      return {
        month: m, status: m < month() ? 'approved' : 'open', rulesVersion: 3, totalPayout: 3340,
        champion: m < month() ? { name: 'Anoop', finalPoints: 142, payout: 2840 } : null,
        history: m < month() ? [{ action: 'approved', at: ago(200), byName: 'Admin' }] : [],
        statements: [
          { earnerKey: 'u1', name: 'Anoop', orders: 12, returnedOrders: 1, ratingCount: 6, ratingAvg: 4.8, ledgerPoints: 148, returnFactor: 0.96, ratingFactor: 1, finalPoints: 142, slab: 'Silver', payout: 2840, next: { name: 'Gold', pointsToGo: 58 } },
          { earnerKey: 'u2', name: 'Divya', orders: 4, returnedOrders: 0, ratingCount: 0, ratingAvg: null, ledgerPoints: 50, returnFactor: 1, ratingFactor: 1, finalPoints: 50, slab: null, payout: 500, next: { name: 'Crank', pointsToGo: 10 } },
        ],
      };
    },
    async statementRows(earnerKey) {
      await wait();
      return { rows: entries().filter((e) => e.person.earnerKey === earnerKey), nextCursor: null };
    },
  };
}
