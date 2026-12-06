/**
 * The supplier enquiry form's pure parts (RV web: components/procurement/EnquiryForm.tsx):
 * the draft, what stops a save, and the exact body the server gets. Rupees go as
 * typed (the server converts to paise); nothing is priced on the phone.
 * Tested in tests/enquiryForm.test.ts.
 */
import type { EnquiryFull } from '../api/supply';
import { istDate } from './dates';
import { parseRupees } from './pricing';

export const UNITS = ['pcs', 'sets', 'pairs', 'boxes', 'litres', 'kg', 'metres'] as const;
export type Unit = (typeof UNITS)[number];
/** The server's own limits (supplierEnquiryService MAX_ITEMS / MAX_SUPPLIERS). */
export const MAX_ENQUIRY_ITEMS = 30;
export const MAX_ENQUIRY_SUPPLIERS = 20;

export type ItemDraft = {
  /** Tells rows apart in the form only; never sent. */
  key: string;
  /** A saved item's id: sent on an edit so the server keeps its quotes and photos. */
  id?: string;
  productId: string | null;
  name: string; brand: string; partNo: string; fitment: string;
  /** Text while typing; a whole number ≥ 1 to save. */
  qty: string;
  unit: Unit;
  /** Rupees as typed, per unit before GST. Optional. */
  target: string;
  note: string;
};
export type PickedSupplier = { id: string; name: string; phone: string };
export type EnquiryDraft = {
  items: ItemDraft[];
  suppliers: PickedSupplier[];
  /** 'YYYY-MM-DD' (India date) or ''. */
  neededBy: string;
  deliverTo: string;
  notes: string;
  showTargetPrice: boolean;
};

let seq = 0;
export const blankItem = (over: Partial<ItemDraft> = {}): ItemDraft => {
  seq += 1;
  return { key: `new${seq}`, productId: null, name: '', brand: '', partNo: '', fitment: '', qty: '1', unit: 'pcs', target: '', note: '', ...over };
};

/** 45000 paise → "450"; 45050 → "450.50"; null → "". */
export const rupeesText = (paise: number | null | undefined): string =>
  (paise == null ? '' : paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));

export const EMPTY_ENQUIRY = (): EnquiryDraft => ({ items: [blankItem()], suppliers: [], neededBy: '', deliverTo: '', notes: '', showTargetPrice: false });

/** A saved enquiry → the form (the edit screen). */
export function draftFrom(e: EnquiryFull): EnquiryDraft {
  return {
    items: e.items.map((i) => ({
      key: i.id, id: i.id, productId: i.productId ?? null, name: i.name, brand: i.brand, partNo: i.partNo, fitment: i.fitment,
      qty: String(i.qty), unit: (UNITS as readonly string[]).includes(i.unit) ? (i.unit as Unit) : 'pcs', target: rupeesText(i.targetPaise), note: i.note,
    })),
    suppliers: e.suppliers.map((s) => ({ id: s.supplierId, name: s.name, phone: s.phone })),
    neededBy: e.neededBy ? istDate(new Date(e.neededBy)) : '',
    deliverTo: e.deliverTo, notes: e.notes, showTargetPrice: e.showTargetPrice,
  };
}

const named = (d: EnquiryDraft) => d.items.filter((i) => i.name.trim());

/** The first thing that stops a save, in the web form's words; '' when it can go. The server checks everything again. */
export function enquiryProblem(d: EnquiryDraft): string {
  const items = named(d);
  if (!items.length) return 'Add at least one item.';
  const short = items.find((i) => i.name.trim().length < 2);
  if (short) return 'Each item needs a name of 2 letters or more.';
  const badTarget = items.find((i) => i.target.trim() && !((parseRupees(i.target) ?? 0) > 0));
  if (badTarget) return `${badTarget.name.trim()}: the target price should be in rupees, e.g. 450 or 450.50.`;
  const badQty = items.find((i) => !(/^\d+$/.test(i.qty.trim()) && Number(i.qty) >= 1 && Number(i.qty) <= 100000));
  if (badQty) return `${badQty.name.trim()}: enter the quantity (1 or more).`;
  if (!d.suppliers.length) return 'Pick at least one supplier.';
  if (d.suppliers.length > MAX_ENQUIRY_SUPPLIERS) return `At most ${MAX_ENQUIRY_SUPPLIERS} suppliers in one enquiry.`;
  return '';
}

/** A new enquiry carries `formKey` (a second press saves one); an edit carries the `updatedAt` it was read with. */
export type EnquiryGuard = { formKey: string } | { updatedAt: string };

export type EnquiryBody = {
  items: { id?: string; productId: string | null; name: string; brand: string; partNo: string; fitment: string; qty: number; unit: Unit; target: string; note: string }[];
  supplierIds: string[];
  neededBy: string; deliverTo: string; notes: string; showTargetPrice: boolean;
  formKey?: string; updatedAt?: string;
};

/** Exactly what RV web sends: POST /supplier-enquiries (+formKey) or PUT /supplier-enquiries/:id (+updatedAt). */
export function enquiryBody(d: EnquiryDraft, guard: EnquiryGuard): EnquiryBody {
  return {
    items: named(d).map((i) => ({
      ...(i.id ? { id: i.id } : {}),
      productId: i.productId, name: i.name, brand: i.brand, partNo: i.partNo, fitment: i.fitment,
      qty: Number(i.qty), unit: i.unit, target: i.target, note: i.note,
    })),
    supplierIds: d.suppliers.map((s) => s.id),
    neededBy: d.neededBy, deliverTo: d.deliverTo, notes: d.notes, showTargetPrice: d.showTargetPrice,
    ...guard,
  };
}

/** The server takes a key of 8–64 letters, digits, "_" or "-" and silently ignores anything else. */
export const validFormKey = (k: string): boolean => /^[A-Za-z0-9_-]{8,64}$/.test(k);
