/** Demo-mode bills we owe suppliers (EXPO_PUBLIC_WS_MOCK=1): in memory only, nothing is sent. */
import type { SupplierBill, SupplierBillsApi } from './supplierBills';

const wait = () => new Promise((r) => setTimeout(r, 250));
const base: SupplierBill = {
  id: 'sb-1', number: 'SB-0007', supplier: { id: 'sup-1', name: 'Demo Auto Parts' }, billNumber: '4471', billDate: '2026-12-10', dueDate: '2026-12-31', dueInDays: 2,
  amount: 12000, paid: 2000, waiting: 0, owed: 10000, leftToAsk: 10000, state: 'part_paid', stateLabel: 'Part paid', overdue: false, description: '20 floor mats', order: null, files: [],
  payments: [], createdByName: 'Demo Procurement', createdAt: '2026-12-10T06:00:00Z', rev: 1, history: [], can: { pay: true, edit: true, cancel: false },
};

export function createMockSupplierBillsApi(): SupplierBillsApi {
  let rows: SupplierBill[] = [base, { ...base, id: 'sb-2', number: 'SB-0008', billNumber: '', dueDate: '', dueInDays: null, amount: null, owed: null, leftToAsk: null, paid: 0, state: 'unpaid', stateLabel: 'Not paid', can: { pay: true, edit: true, cancel: true } }];
  const put = (id: string, over: Partial<SupplierBill>) => { rows = rows.map((r) => (r.id === id ? { ...r, ...over, rev: r.rev + 1 } : r)); return rows.find((r) => r.id === id)!; };
  const fromFields = (f: Record<string, string>): Partial<SupplierBill> => ({
    ...('amount' in f && { amount: f.amount ? Number(f.amount) : null, owed: f.amount ? Number(f.amount) : null, leftToAsk: f.amount ? Number(f.amount) : null }),
    ...('billNumber' in f && { billNumber: f.billNumber, description: f.description, dueDate: f.dueDate, billDate: f.billDate }),
  });
  return {
    async list(view) { await wait(); const bills = rows.filter((r) => (view === 'paid' || view === 'cancelled' ? r.state === view : view === 'overdue' ? r.overdue : r.state !== 'cancelled')); return { bills, nextCursor: null, summary: { count: bills.length, capped: false, owed: 10000 } }; },
    async owed() { await wait(); return { suppliers: [{ id: 'sup-1', name: 'Demo Auto Parts', bills: 2, owed: 10000, noAmountBills: 1, overdueBills: 0, overdue: 0, nextDue: '2026-12-31' }], total: { owed: 10000, overdue: 0 } }; },
    async get(id) { await wait(); const r = rows.find((x) => x.id === id); if (!r) throw new Error('This bill was not found.'); return r; },
    async save(id, fields) {
      await wait();
      const over = fromFields(Object.fromEntries(fields));
      if (id) return put(id, over);
      const row = { ...base, paid: 0, ...over, id: `sb-${rows.length + 1}`, number: `SB-00${7 + rows.length}`, state: 'unpaid' as const, stateLabel: 'Not paid', rev: 1 };
      rows = [row, ...rows];
      return row;
    },
    async setAmount(b, amount) { await wait(); return put(b.id, fromFields({ amount })); },
    async cancel(id) { await wait(); return put(id, { state: 'cancelled', stateLabel: 'Cancelled', can: { pay: false, edit: false, cancel: false } }); },
    async pay(fields) {
      await wait();
      const f = Object.fromEntries(fields);
      const b = rows.find((r) => r.id === f.supplierBillId)!;
      put(b.id, { waiting: b.waiting + Number(f.amount), leftToAsk: (b.leftToAsk ?? 0) - Number(f.amount) });
      return { id: 'pr-1', number: 'PR-2026-0499', status: 'submitted' };
    },
  };
}
