/** Demo-mode subscriptions and dues (EXPO_PUBLIC_WS_MOCK=1): in memory only, nothing is sent. */
import type { Due, DuesApi } from './dues';

const wait = () => new Promise((r) => setTimeout(r, 250));
const base: Due = {
  id: 'sd-1', number: 'SD-0012', name: 'Demo hosting', purpose: 'Runs the demo website', team: 'developer', teamLabel: 'Developer', kind: 'monthly', kindLabel: 'Monthly subscription',
  amount: 20, variableAmount: false, currency: 'USD', approxInr: 1760, dueDate: '2026-12-31', dueInDays: 2, overdue: false,
  payment: { method: 'card', methodLabel: 'Card', cardLast4: '4007', autoDebit: true }, billingUrl: '', notes: '', files: [],
  status: 'verified', statusLabel: 'Verified', rejectReason: '', verifiedByName: 'Demo Accounts', verifiedAt: '2026-12-01T06:00:00Z', addedByName: 'Demo Staff', archived: false, rev: 1,
  createdAt: '2026-11-30T06:00:00Z', current: null, cycles: [], history: [], can: { edit: true, delete: true, verify: false, reject: true, markPaid: true },
};

export function createMockDuesApi(): DuesApi {
  let rows: Due[] = [base, { ...base, id: 'sd-2', number: 'SD-0013', name: 'Office internet', purpose: 'Office Wi-Fi', currency: 'INR', amount: 1500, approxInr: null, status: 'pending', statusLabel: 'Waiting for check', can: { ...base.can, verify: true } }];
  const put = (id: string, over: Partial<Due>): Due => {
    rows = rows.map((r) => (r.id === id ? { ...r, ...over, rev: r.rev + 1 } : r));
    return rows.find((r) => r.id === id)!;
  };
  return {
    async list(params) { await wait(); return { items: rows.filter((r) => !r.archived && (!params.status || r.status === params.status) && (!params.q || r.name.toLowerCase().includes(params.q.toLowerCase()))), nextCursor: null, summary: { count: rows.length, capped: false } }; },
    async options() {
      await wait();
      return {
        kinds: [{ value: 'monthly', label: 'Monthly subscription' }, { value: 'yearly', label: 'Yearly subscription' }, { value: 'one_time', label: 'One-time purchase' }],
        methods: [{ value: 'card', label: 'Card' }, { value: 'upi', label: 'UPI' }, { value: 'bank_transfer', label: 'Bank transfer' }],
        currencies: [{ code: 'INR', label: 'Rupees', approxInrPerUnit: null }, { code: 'USD', label: 'US dollars', approxInrPerUnit: 88 }], teams: [], team: 'developer',
        paidVia: [{ value: 'card', label: 'Card' }, { value: 'upi', label: 'UPI' }, { value: 'bank', label: 'Bank transfer' }, { value: 'auto_debit', label: 'Auto-debit' }],
      };
    },
    async monthly() { await wait(); return [{ month: '2026-12', bills: 2, rupees: 3260, unpriced: 0 }]; },
    async get(id) { await wait(); const r = rows.find((x) => x.id === id); if (!r) throw new Error('This item was not found.'); return r; },
    async save(id, fields) {
      await wait();
      const f = Object.fromEntries(fields);
      const over: Partial<Due> = { ...(f.name && { name: f.name }), ...(f.purpose && { purpose: f.purpose }), ...(f.amount && { amount: Number(f.amount) }), ...(f.currency && { currency: f.currency }), ...(f.dueDate && { dueDate: f.dueDate }) };
      if (id) return put(id, over);
      const row: Due = { ...base, ...over, id: `sd-${rows.length + 1}`, number: `SD-00${12 + rows.length}`, status: 'pending', statusLabel: 'Waiting for check', rev: 1 };
      rows = [row, ...rows];
      return row;
    },
    async markPaid(id, fields) {
      await wait();
      const s = rows.find((x) => x.id === id)!;
      const f = Object.fromEntries(fields);
      return put(id, {
        can: { ...s.can, markPaid: false },
        current: { id: 'c1', dueDate: s.dueDate, amount: Number(f.amount || s.amount), currency: s.currency, estimate: s.amount, rupees: f.rupees ? Number(f.rupees) : null, state: 'waiting', stateLabel: 'Waiting for accounts', expense: { id: 'pr-1', number: 'PR-2026-0401' }, alreadyPaid: f.alreadyPaid === 'true', paidViaLabel: f.paidVia || '', paidOn: f.paidOn || '', amountReason: '', rejectReason: '', note: '', paidByName: 'Demo Staff', paidAt: new Date().toISOString(), invoices: [] },
      });
    },
    async act(s, action, reason) {
      await wait();
      if (action === 'archive') return put(s.id, { archived: true });
      return put(s.id, action === 'verify' ? { status: 'verified', statusLabel: 'Verified' } : { status: 'rejected', statusLabel: 'Rejected', rejectReason: reason });
    },
  };
}
