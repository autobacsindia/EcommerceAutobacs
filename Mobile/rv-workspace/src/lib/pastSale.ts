/**
 * The past-sale form (RV web PastSaleForm): what is typed, the checks before it
 * is sent, and the exact body RV web sends. A past sale records what was
 * written on a paper bill — the amounts go to the server AS TYPED (strings); the
 * phone adds nothing up and suggests no total. The server checks everything
 * again, says whether the figures disagree (`amountMismatch`, `warnings`) and
 * refuses a stale edit through `version`.
 */
import type { Me } from '../api/types';
import type { PastSale } from '../api/sales';
import { istDate } from './dates';

export type PastSaleLine = { key: string; product: string | null; name: string; quantity: string; price: string };
export type PastSaleForm = {
  saleDate: string; invoiceNo: string; name: string; phone: string; email: string; city: string; state: string; vehicle: string;
  channel: string; discount: string; gstAmount: string; totalAmount: string; paymentMethod: string; legalName: string; gstin: string;
  notes: string; salesUserId: string; lines: PastSaleLine[];
};

export const MAX_PAST_SALE_LINES = 100;

/** RV web viewerOf: accounts and the admin choose the salesman and see every sale. */
export function pastSaleViewer(me: Pick<Me, 'role' | 'staff'> | null | undefined): { manage: boolean; seesAll: boolean } {
  const manage = me?.role === 'admin' || me?.staff?.team === 'accounts';
  return { manage, seesAll: manage || (me?.staff?.team === 'sales' && me.staff.isHead === true) };
}

export const blankLine = (key: string): PastSaleLine => ({ key, product: null, name: '', quantity: '1', price: '' });

export function pastSaleForm(sale?: PastSale): PastSaleForm {
  return {
    saleDate: sale?.saleDate ?? '', invoiceNo: sale?.invoiceNo ?? '', name: sale?.customer.name ?? '', phone: sale?.customer.phone ?? '',
    email: sale?.customer.email ?? '', city: sale?.customer.city ?? '', state: sale?.customer.state ?? '', vehicle: sale?.vehicle ?? '',
    channel: sale?.channel ?? '', discount: sale?.discount ? String(sale.discount) : '', gstAmount: sale?.gstAmount != null ? String(sale.gstAmount) : '',
    totalAmount: sale ? String(sale.totalAmount) : '', paymentMethod: sale?.paymentMethod ?? '', legalName: sale?.business?.legalName ?? '',
    gstin: sale?.business?.gstin ?? '', notes: sale?.notes ?? '', salesUserId: sale ? (sale.soldBy?.id ?? 'none') : '',
    lines: sale?.items.length
      ? sale.items.map((i, n) => ({ key: `s${n}`, product: i.product, name: i.name, quantity: String(i.quantity), price: String(i.price) }))
      : [blankLine('n0')],
  };
}

const used = (l: PastSaleLine) => !!(l.name.trim() || l.price.trim());

/** The first thing missing, in plain words ('' = ready to send). The server checks the rest. */
export function pastSaleProblem(f: PastSaleForm, today: string = istDate()): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.saleDate)) return 'Choose the sale date.';
  if (f.saleDate > today) return 'The sale date cannot be in the future.';
  if (f.saleDate < '2000-01-01') return 'The sale date is too old.';
  if (!f.name.trim()) return 'Enter the customer name.';
  const lines = f.lines.filter(used);
  if (!lines.length) return 'Add at least one item.';
  if (lines.some((l) => !l.name.trim())) return 'Every item needs a name.';
  if (lines.some((l) => !l.price.trim())) return 'Every item needs its price per unit.';
  if (!f.totalAmount.trim()) return 'Enter the total paid, as written on the bill.';
  if (!f.paymentMethod) return 'Choose the payment method.';
  return '';
}

/** Exactly RV web's body. `version` (the sale's updatedAt) makes the server refuse an edit of a sale someone changed meanwhile. */
export function pastSaleBody(f: PastSaleForm, o: { manage: boolean; version?: string | null; editing?: boolean; allowDuplicate?: boolean }) {
  return {
    saleDate: f.saleDate,
    invoiceNo: f.invoiceNo.trim(),
    customer: { name: f.name.trim(), phone: f.phone.trim(), email: f.email.trim(), city: f.city.trim(), state: f.state.trim() },
    business: { legalName: f.legalName.trim(), gstin: f.gstin.trim() },
    vehicle: f.vehicle.trim(),
    channel: f.channel,
    items: f.lines.filter(used).map((l) => ({ product: l.product, name: l.name.trim(), quantity: l.quantity.trim(), price: l.price.trim() })),
    discount: f.discount.trim(),
    gstAmount: f.gstAmount.trim(),
    totalAmount: f.totalAmount.trim(),
    paymentMethod: f.paymentMethod,
    notes: f.notes.trim(),
    ...(o.manage ? { salesUserId: f.salesUserId || 'none' } : {}),
    ...(o.editing ? { version: o.version } : {}),
    ...(o.allowDuplicate ? { allowDuplicate: true as const } : {}),
  };
}

/** The server's "…save it anyway" refusal on a NEW sale that looks like one already entered. */
export const offersDuplicate = (message: string, editing: boolean) => !editing && /save it anyway/i.test(message);
