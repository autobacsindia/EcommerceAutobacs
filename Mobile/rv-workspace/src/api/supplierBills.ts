/**
 * "We owe suppliers": supplier bills we pay later — RV web's supplierBillsApi.ts.
 *   GET  /supplier-bills?show=&due=&supplier=&cursor= · /by-supplier · /:id · /:id/files/:fileId
 *   POST /supplier-bills (multipart, clientId stored once)      procurement and the admin
 *   PUT  /supplier-bills/:id (multipart: rev, fields, reason)   can.edit
 *   POST /supplier-bills/:id/cancel { reason }                  can.cancel
 * Paying one is an ordinary supplier payment (POST /payment-requests/supplier with
 * supplierBillId): accounts approves it, then the admin pays. Every paid, waiting, owed
 * and overdue figure is the server's.
 */
import { cleanMoneyText, isMoney } from '../lib/payEdit';
import { rupees } from '../lib/format';
import type { Http } from './http';
import type { RaisedPayment } from './money';
import { formOf } from './payDesk';
import { withQuery } from './query';
import type { Frame } from './types';

export type SupplierBill = {
  id: string; number: string; supplier: { id: string; name: string }; billNumber: string; billDate: string; dueDate: string; dueInDays: number | null;
  /** null until the bill's amount is known; such a bill cannot be paid yet. */
  amount: number | null; paid: number; waiting: number; owed: number | null; leftToAsk: number | null;
  state: 'unpaid' | 'part_paid' | 'paid' | 'cancelled'; stateLabel: string; overdue: boolean; description: string;
  order: { id: string; number: string } | null; files: { id: string; name: string; contentType: string }[];
  payments: { id: string; number: string; statusLabel: string; amount: number; credit?: number }[];
  createdByName: string; createdAt: string; rev: number; history?: { at: string; byName: string; action: string; note: string }[];
  can: { pay: boolean; edit: boolean; cancel: boolean };
};
export type BillPage = { bills: SupplierBill[]; nextCursor: string | null; summary?: { count: number; capped: boolean; owed: number | null } };
export type OwedBySupplier = {
  suppliers: { id: string; name: string; bills: number; owed: number; noAmountBills: number; overdueBills: number; overdue: number; nextDue: string }[];
  total: { owed: number; overdue: number };
};
export const BILL_VIEWS = [
  { value: 'owed', label: 'Still owed' }, { value: 'overdue', label: 'Overdue' }, { value: 'week', label: 'Due this week' }, { value: 'paid', label: 'Paid' }, { value: 'cancelled', label: 'Cancelled' },
] as const;
export type BillView = (typeof BILL_VIEWS)[number]['value'];
export const billParams = (view: BillView, supplier: string) => ({
  show: view === 'paid' || view === 'cancelled' ? view : '', due: view === 'overdue' || view === 'week' ? view : '', supplier,
});

export function billDue(b: Pick<SupplierBill, 'dueInDays' | 'state'>): string {
  if (b.state === 'paid' || b.state === 'cancelled' || b.dueInDays == null) return '';
  if (b.dueInDays < 0) return `${-b.dueInDays} day${b.dueInDays === -1 ? '' : 's'} overdue`;
  return b.dueInDays === 0 ? 'Due today' : `Due in ${b.dueInDays} day${b.dueInDays === 1 ? '' : 's'}`;
}

export type BillDraft = { supplier: { id: string; name: string } | null; billNumber: string; billDate: string; dueDate: string; amount: string; description: string; order: { id: string; number: string } | null; reason: string; files: Frame[] };
export const billDraft = (b?: SupplierBill): BillDraft => ({
  supplier: b?.supplier ?? null, billNumber: b?.billNumber ?? '', billDate: b?.billDate ?? '', dueDate: b?.dueDate ?? '',
  amount: b?.amount == null ? '' : String(b.amount), description: b?.description ?? '', order: b?.order ?? null, reason: '', files: [],
});
export function billProblem(d: BillDraft): string {
  if (!d.supplier) return 'Pick the supplier from the list (add them in Suppliers first if they are new).';
  if (d.amount.trim() && !isMoney(d.amount)) return 'Type the bill amount in rupees (or leave it empty).';
  return '';
}
/** RV web's fields: every box each time, then the version and reason (edit) or the supplier and the form's id (add). */
export function billFields(d: BillDraft, bill: SupplierBill | undefined, clientId: string): [string, string][] {
  return [
    ['billNumber', d.billNumber], ['billDate', d.billDate], ['dueDate', d.dueDate], ['amount', cleanMoneyText(d.amount)], ['description', d.description], ['orderId', d.order?.id ?? ''],
    ...(bill ? [['rev', String(bill.rev)], ['reason', d.reason.trim()]] : [['supplierId', d.supplier!.id], ['clientId', clientId]]) as [string, string][],
  ];
}

export function payBillProblem(b: Pick<SupplierBill, 'leftToAsk'>, amount: string): string {
  if (!isMoney(amount)) return 'Type the amount to pay now.';
  return Number(cleanMoneyText(amount)) > (b.leftToAsk ?? 0) ? `Only ${rupees(b.leftToAsk ?? 0)} is left to pay on this bill.` : '';
}
export function payBillFields(billId: string, d: { amount: string; description: string; useCredit: boolean }, clientId: string): [string, string][] {
  return [
    ['supplierBillId', billId], ['amount', cleanMoneyText(d.amount)],
    // The tick only: the server works the credit out.
    ...(d.useCredit ? [['useCredit', 'true']] : []) as [string, string][],
    ...(d.description.trim() ? [['description', d.description.trim()]] : []) as [string, string][],
    ['clientId', clientId],
  ];
}

export interface SupplierBillsApi {
  list(view: BillView, supplier: string, cursor: string | null): Promise<BillPage>;
  owed(): Promise<OwedBySupplier>;
  get(id: string): Promise<SupplierBill>;
  save(id: string | null, fields: [string, string][], bill: Frame[]): Promise<SupplierBill>;
  /** A bill whose amount was not known: it is saved first, then the bill can be paid. */
  setAmount(b: Pick<SupplierBill, 'id' | 'rev'>, amount: string): Promise<SupplierBill>;
  cancel(id: string, reason: string): Promise<SupplierBill>;
  pay(fields: [string, string][], bill: Frame[]): Promise<RaisedPayment>;
}
const enc = encodeURIComponent;
export const billPaths = { one: (id: string) => `/supplier-bills/${enc(id)}`, file: (id: string, fileId: string) => `/api/v1/supplier-bills/${enc(id)}/files/${enc(fileId)}` };

export function createSupplierBillsApi({ http, isWeb }: { http: Http; isWeb: boolean }): SupplierBillsApi {
  const save: SupplierBillsApi['save'] = async (id, fields, bill) =>
    (await http.upload<{ bill: SupplierBill }>(id ? billPaths.one(id) : '/supplier-bills', await formOf(fields, { bill }, isWeb), id ? 'PUT' : 'POST')).bill;
  return {
    list: (view, supplier, cursor) => http.get<BillPage>(withQuery('/supplier-bills', { ...billParams(view, supplier), cursor })),
    owed: () => http.get<OwedBySupplier>('/supplier-bills/by-supplier'),
    get: async (id) => (await http.get<{ bill: SupplierBill }>(billPaths.one(id))).bill,
    save,
    setAmount: (b, amount) => save(b.id, [['amount', cleanMoneyText(amount)], ['rev', String(b.rev)]], []),
    cancel: async (id, reason) => (await http.post<{ bill: SupplierBill }>(`${billPaths.one(id)}/cancel`, { reason: reason.trim() })).bill,
    pay: async (fields, bill) => (await http.upload<{ request: RaisedPayment }>('/payment-requests/supplier', await formOf(fields, { bill }, isWeb))).request,
  };
}
