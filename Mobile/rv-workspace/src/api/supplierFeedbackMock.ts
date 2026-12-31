/** Demo-mode supplier ratings (EXPO_PUBLIC_WS_MOCK=1): in memory only, nothing is sent. */
import type { FeedbackEntry, FeedbackInput, FeedbackOptions, FeedbackVersion, PastOrderDetail, SupplierFeedbackApi, SupplierRating } from './supplierFeedback';

const wait = () => new Promise((r) => setTimeout(r, 250));
const OPTIONS: FeedbackOptions = {
  criteria: [['quality', 'Product quality'], ['accuracy', 'Delivery accuracy'], ['packaging', 'Packaging'], ['delivery', 'Delivery time'], ['service', 'Overall service']].map(([key, label]) => ({ key, label })),
  problems: [['damaged', 'Damaged product'], ['wrong_product', 'Wrong product'], ['late', 'Delivered late']].map(([key, label]) => ({ key, label })),
};
const all = (n: number) => Object.fromEntries(OPTIONS.criteria.map((c) => [c.key, n]));
const mean = (xs: number[]) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;
const version = (v: FeedbackInput, at: string, reason = ''): FeedbackVersion => ({
  scores: OPTIONS.criteria.map((c) => ({ ...c, score: v.scores[c.key] ?? null })), score: mean(Object.values(v.scores).filter((s): s is number => s != null)),
  problems: OPTIONS.problems.filter((p) => v.problems.includes(p.key)), comment: v.comment, byName: 'Demo Staff', at, reason,
});
const SUPPLIERS = [{ id: 's1', name: 'Om Auto Parts', active: true }, { id: 's2', name: 'Speedline Accessories', active: true }];

export function createMockSupplierFeedbackApi(): SupplierFeedbackApi {
  const item = (name: string, returnReasons: string[] = []) => ({ itemId: 'i1', name, what: '', outcome: returnReasons.length ? 'Returned' : 'Delivered', ready: true, returnReasons });
  const orders: Omit<PastOrderDetail, 'suppliers'>[] = [
    { id: 'o1', orderNumber: 'DEMO1042', date: '2026-12-12T06:00:00Z', status: 'delivered', unlinked: [] },
    { id: 'o2', orderNumber: 'DEMO1039', date: '2026-12-08T06:00:00Z', status: 'delivered', unlinked: [{ name: 'Demo corner shop', items: [item('Seat cover')] }] },
  ];
  const bought: Record<string, string[]> = { o1: ['s1', 's2'], o2: ['s1'] };
  const make = (orderId: string, supplierId: string, v: FeedbackInput): FeedbackEntry => {
    const at = new Date().toISOString();
    return {
      ...version(v, at), id: `${orderId}:${supplierId}`, supplierId, supplierName: SUPPLIERS.find((s) => s.id === supplierId)!.name, orderId,
      orderNumber: orders.find((o) => o.id === orderId)!.orderNumber, orderDate: orders.find((o) => o.id === orderId)!.date, items: ['Roof rack'], createdAt: at, rev: 0, earlier: [], can: { correct: true },
    };
  };
  let entries = [make('o2', 's1', { scores: { ...all(4), packaging: 2 }, problems: ['damaged'], comment: 'Box was crushed on one side' })];
  const rating = (id: string): SupplierRating => {
    const own = entries.filter((e) => e.supplierId === id);
    return {
      count: own.length, overall: own.length ? mean(own.map((e) => e.score)) : null, band: own.length ? 'few' : 'none', bandLabel: own.length ? 'Too few ratings to judge' : 'No ratings yet',
      lowCount: own.filter((e) => e.score < 3).length, problemOrders: own.filter((e) => e.problems.length).length, lastAt: own[0]?.at ?? null,
      criteria: OPTIONS.criteria.map((c) => { const xs = own.map((e) => e.scores.find((s) => s.key === c.key)?.score).filter((s): s is number => s != null); return { ...c, average: xs.length ? mean(xs) : null, count: xs.length }; }),
    };
  };
  const detail = (id: string): PastOrderDetail => ({
    ...orders.find((o) => o.id === id)!,
    suppliers: bought[id].map((sid) => { const feedback = entries.find((e) => e.id === `${id}:${sid}`) ?? null; return { supplierId: sid, name: SUPPLIERS.find((s) => s.id === sid)!.name, ready: true, items: [item(sid === 's1' ? 'Roof rack' : 'Fog lamps')], feedback, can: { give: !feedback } }; }),
  });
  const view = (id: string) => ({ ...SUPPLIERS.find((s) => s.id === id)!, rating: rating(id) });
  return {
    async suppliers(o) { await wait(); return { suppliers: SUPPLIERS.map((s) => view(s.id)).filter((s) => (!o.q || s.name.toLowerCase().includes(o.q.toLowerCase())) && (!o.rating || s.rating.band === o.rating)), nextAfter: null }; },
    async supplier(id) { await wait(); return { supplier: view(id), entries: entries.filter((e) => e.supplierId === id), nextAfter: null, options: OPTIONS }; },
    async orders(which) {
      await wait();
      const keep = (o: PastOrderDetail) => (which === 'waiting' ? o.suppliers.some((s) => !s.feedback) : which === 'done' ? o.suppliers.some((s) => s.feedback) : which === 'unlinked' ? o.unlinked.length > 0 : true);
      return { orders: orders.map((o) => detail(o.id)).filter(keep), nextAfter: null };
    },
    async order(id) { await wait(); return { order: detail(id), options: OPTIONS }; },
    async give(orderId, supplierId, body) { await wait(); const e = make(orderId, supplierId, body); entries = [e, ...entries]; return e; },
    async correct(e, body, reason) {
      await wait();
      entries = entries.map((x) => (x.id === e.id ? { ...x, ...version(body, new Date().toISOString(), reason), rev: x.rev + 1, earlier: [{ scores: x.scores, score: x.score, problems: x.problems, comment: x.comment, byName: x.byName, at: x.at, reason: x.reason }, ...x.earlier] } : x));
      return entries.find((x) => x.id === e.id)!;
    },
  };
}
