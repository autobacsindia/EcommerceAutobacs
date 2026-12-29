/**
 * The rules behind the returns, supplier and enquiry screens — copied from RV
 * web (components/staff/returns/ReturnPanel + SupplierClaims,
 * components/payments/SupplierDirectory + BankCodeField,
 * components/procurement/enquiry.ts) so the phone offers exactly what the panel
 * offers and sends exactly what it sends.
 *
 * Nothing here works out money: a pickup cost or a supplier's promised amount
 * is what the person typed, sent as typed; the refund is the server's. These
 * functions decide what is SHOWN and whether a form is complete enough to
 * send — the server decides who may. Pure, tested in tests/supply.test.ts.
 */
import type {
  EnquiryFull, FaultChoices, ReturnCase, ReturnClaim, ReturnFault, ReturnLine, SupplierFull, SupplierInput,
} from '../api/supply';
import { rupees } from './format';

// ── returns ──────────────────────────────────────────────────────────────────

export const FAULT_LABEL: Record<ReturnFault, string> = { ours: 'Our fault', customer: 'Customer’s reason' };
export const DISPOSITIONS = [
  { value: 'resell', label: 'Resell' },
  { value: 'open_box', label: 'Sell as open-box' },
  { value: 'return_to_supplier', label: 'Send back to supplier' },
  { value: 'scrap', label: 'Scrap' },
] as const;
export const FAIL_ACTIONS = [
  { value: 'send_back', label: 'Goes back to the customer at their cost' },
  { value: 'hold', label: 'Is held for 30 days, then disposed of' },
] as const;
export const SETTLEMENT_LABEL: Record<string, string> = { credit_note: 'Credit note', refund: 'Refund to us', free_replacement: 'Free replacement' };
export const CLAIM_STATUS_LABEL: Record<ReturnClaim['status'], string> = {
  open: 'Contact the supplier', accepted: 'Supplier accepted', rejected: 'Supplier rejected', promised: 'Money promised', settled: 'Settled',
};
/** The server's attachment limit per step (config/attachments MAX_ATTACHMENTS). */
export const MAX_RETURN_PHOTOS = 20;

/** The handle a fault choice is keyed by — the order line id, or the line's position (ReturnPanel). */
export const faultKey = (l: Pick<ReturnLine, 'orderItemId'>, i: number) => l.orderItemId || String(i);
/** Whose fault a line is right now: confirmed by operations, else what the customer said. */
export const faultNow = (l: Pick<ReturnLine, 'fault'>): ReturnFault => l.fault.confirmed || l.fault.claimed;

/** Check 1 starts with what the customer claimed for every line. */
export function initialFaults(lines: ReturnLine[]): FaultChoices {
  return Object.fromEntries(lines.map((l, i) => [faultKey(l, i), { confirmed: l.fault.claimed, note: '' }]));
}

export type ReviewInput = { faults: FaultChoices; dest: string; otherSupplier: string; notes: string };
export const DEST_WAREHOUSE = 'warehouse';
export const DEST_OTHER = '__other';

/** What stops an approval: a changed fault needs its reason; "another supplier" needs a name. */
export function reviewProblem(lines: ReturnLine[], i: ReviewInput): string {
  for (let n = 0; n < lines.length; n++) {
    const f = i.faults[faultKey(lines[n], n)];
    if (f && f.confirmed !== lines[n].fault.claimed && !f.note.trim()) return `${lines[n].name}: say why it is different from what the customer said.`;
  }
  if (i.dest === DEST_OTHER && !i.otherSupplier.trim()) return 'Enter the supplier’s name.';
  return '';
}

/** The approve body RV web's ReviewForm sends. */
export function reviewBody(i: ReviewInput): Record<string, unknown> {
  const supplierName = i.dest === DEST_OTHER ? i.otherSupplier.trim() : i.dest !== DEST_WAREHOUSE ? i.dest : null;
  return {
    decision: 'approve',
    faults: i.faults,
    notes: i.notes.trim() || undefined,
    destination: supplierName ? { kind: 'supplier', supplierName } : { kind: 'warehouse' },
  };
}

export type InspectionInput = {
  passed: boolean | null; notes: string; disposition: string; failAction: string;
  faults: FaultChoices; pickupCost: string; pickupReason: string; photos: number;
};

/** Is the item at the supplier (operations confirms the supplier's check, photos optional)? */
export const atSupplier = (r: Pick<ReturnCase, 'pickupMode'>) => r.pickupMode === 'supplier_direct';

/** After the inspection's own fault choices: is any line the customer's own reason (a pickup cost may come off)? */
export function anyCustomerFault(lines: ReturnLine[], faults: FaultChoices): boolean {
  return lines.some((l, i) => (faults[faultKey(l, i)]?.confirmed || faultNow(l)) === 'customer');
}

/** What stops an inspection from being saved (ReturnPanel `ready`, in words). */
export function inspectionProblem(r: Pick<ReturnCase, 'pickupMode' | 'lines'>, i: InspectionInput): string {
  if (i.passed === null) return 'Choose passed or failed.';
  if (!i.notes.trim()) return 'Write what you found.';
  if (i.passed && !i.disposition) return 'Choose what happens to the item.';
  if (!i.passed && !i.failAction) return 'Choose what happens to the failed item.';
  for (let n = 0; n < r.lines.length; n++) {
    const f = i.faults[faultKey(r.lines[n], n)];
    if (f && f.confirmed !== faultNow(r.lines[n]) && !f.note.trim()) return `${r.lines[n].name}: say why the fault changed.`;
  }
  if (!atSupplier(r) && i.photos < 1) return 'Take at least one photo of the item.';
  const cost = i.pickupCost.trim();
  if (cost && !/^\d+(\.\d{1,2})?$/.test(cost)) return 'Enter the pickup cost in rupees, like 250.';
  if (Number(cost) > 0 && !i.pickupReason.trim()) return 'Say what the pickup cost was for (courier + AWB, or the receipt).';
  return '';
}

/** The inspection body RV web's InspectionForm sends (the pickup cost is the amount typed — never worked out here). */
export function inspectionBody(r: Pick<ReturnCase, 'lines'>, i: InspectionInput): Record<string, unknown> {
  // Only the choices that differ from what is already recorded are sent, as the web's `faults` state holds.
  const changed = Object.fromEntries(Object.entries(i.faults).filter(([key, f]) => {
    const n = r.lines.findIndex((l, idx) => faultKey(l, idx) === key);
    return n >= 0 && f.confirmed !== faultNow(r.lines[n]);
  }));
  const takesCost = i.passed === true && anyCustomerFault(r.lines, i.faults);
  return {
    passed: i.passed,
    notes: i.notes.trim(),
    disposition: (i.passed && i.disposition) || undefined,
    failAction: (i.passed === false && i.failAction) || undefined,
    faults: Object.keys(changed).length ? changed : undefined,
    pickupCostRupees: (takesCost && Number(i.pickupCost)) || undefined,
    pickupCostReason: (takesCost && i.pickupReason.trim()) || undefined,
  };
}

/** Which claim forms the web shows for this person and this claim (SupplierClaims.tsx). */
export function claimForms(r: Pick<ReturnCase, 'can' | 'destination'>, c: ReturnClaim) {
  const proc = r.can.supplierClaims;
  const replacement = c.settlement?.kind === 'free_replacement';
  return {
    answer: proc && c.status === 'open',
    shipBack: proc && ['open', 'accepted', 'promised'].includes(c.status) && !c.shipBack?.trackingNumber && r.destination !== 'supplier',
    settlement: proc && c.status === 'accepted',
    /** Accounts confirms money; procurement confirms a free replacement arrived. */
    received: c.status === 'promised' && (r.can.supplierMoney || (replacement && proc)),
    replacement,
  };
}

/** May a claim be opened here (procurement, after a passed inspection, none yet)? */
export const canOpenClaim = (r: Pick<ReturnCase, 'can' | 'inspection' | 'supplierClaims'>) =>
  r.can.supplierClaims && r.inspection?.passed === true && r.supplierClaims.length === 0;

export type SettlementKind = 'credit_note' | 'refund' | 'free_replacement';
export function settlementProblem(kind: SettlementKind, amount: string): string {
  if (kind === 'free_replacement') return '';
  return /^\d+(\.\d{1,2})?$/.test(amount.trim()) && Number(amount) > 0 ? '' : 'Enter the amount the supplier promised, in rupees.';
}
export function settlementBody(kind: SettlementKind, amount: string, reference: string): Record<string, unknown> {
  return { kind, amountRupees: (kind !== 'free_replacement' && Number(amount)) || undefined, reference: reference.trim() || undefined };
}

export type ReceivedInput = { method: 'bank' | 'deducted'; utr: string; prRef: string; note: string };
export function receivedProblem(replacement: boolean, i: ReceivedInput): string {
  if (replacement) return i.note.trim() ? '' : 'Say how the replacement arrived.';
  if (i.method === 'bank') return i.utr.trim() ? '' : 'Enter the bank reference (UTR).';
  return i.prRef.trim() ? '' : 'Enter the supplier payment it was taken off (PR-0000).';
}
export function receivedBody(replacement: boolean, i: ReceivedInput): Record<string, unknown> {
  if (replacement) return { note: i.note.trim() };
  return { method: i.method, utr: (i.method === 'bank' && i.utr.trim()) || undefined, deductedFromRef: (i.method === 'deducted' && i.prRef.trim()) || undefined };
}

/** "This is the second failed pickup…" — the web's own warning. */
export const pickupFailWarning = (attempts: number) => (attempts >= 1
  ? 'This is the second failed pickup — the return will be cancelled and the customer emailed.'
  : 'After two failed pickups the return is cancelled automatically.');

// ── suppliers ────────────────────────────────────────────────────────────────

export type BankCodeKind = 'ifsc' | 'swift';
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const SWIFT_RE = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
export const cleanCode = (v: string) => v.replace(/\s+/g, '').toUpperCase();

export function bankCodeProblem(kind: BankCodeKind, value: string): string {
  const v = cleanCode(value);
  if (!v) return '';
  if (kind === 'ifsc') return IFSC_RE.test(v) ? '' : 'An IFSC is 11 characters, like HDFC0001234.';
  return SWIFT_RE.test(v) ? '' : 'A SWIFT code is 8 or 11 letters and digits, like KASITHBK.';
}
export const kindOf = (p: { swift?: string }): BankCodeKind => (p.swift ? 'swift' : 'ifsc');

export const EMPTY_SUPPLIER: SupplierInput = {
  name: '', contactPerson: '', phone: '', email: '', gstin: '', address: '', notes: '',
  payment: { method: 'bank', upiId: '', accountName: '', accountNumber: '', ifsc: '', swift: '', bankName: '' },
};

export function supplierToInput(s: SupplierFull): SupplierInput {
  return {
    name: s.name, contactPerson: s.contactPerson, phone: s.phone, email: s.email, gstin: s.gstin, address: s.address, notes: s.notes,
    ...(s.shipsFromCity === undefined ? {} : { shipsFromCity: s.shipsFromCity }),
    payment: {
      method: s.payment.method, upiId: s.payment.upiId, accountName: s.payment.accountName, accountNumber: s.payment.accountNumber,
      ifsc: s.payment.ifsc, swift: s.payment.swift || '', bankName: s.payment.bankName,
    },
  };
}

const codePayload = (kind: BankCodeKind, v: SupplierInput) =>
  (kind === 'swift' ? { ifsc: '', swift: cleanCode(v.payment.swift) } : { ifsc: cleanCode(v.payment.ifsc), swift: '' });

/** Is this edit changing WHERE the supplier is paid? (Adding the first details to an "add later" supplier is not.) */
export function bankEdited(before: SupplierFull | null | undefined, v: SupplierInput, kind: BankCodeKind): boolean {
  if (!before || before.payment.method === 'none') return false;
  const code = codePayload(kind, v);
  return v.payment.method !== before.payment.method
    || v.payment.upiId !== before.payment.upiId
    || v.payment.accountNumber !== before.payment.accountNumber
    || (v.payment.method === 'bank' && (code.ifsc !== before.payment.ifsc || code.swift !== (before.payment.swift || '')));
}

/** What the form itself refuses (the web's `required` fields + the bank code check); the server checks everything again. */
export function supplierProblem(v: SupplierInput, kind: BankCodeKind): string {
  if (v.name.trim().length < 2) return 'Enter the supplier’s name.';
  if (v.payment.method === 'bank') {
    if (!v.payment.accountName.trim()) return 'Enter the account holder’s name.';
    if (!v.payment.accountNumber.replace(/\s+/g, '')) return 'Enter the account number.';
    const code = kind === 'swift' ? v.payment.swift : v.payment.ifsc;
    if (!cleanCode(code)) return kind === 'swift' ? 'Enter the SWIFT code.' : 'Enter the IFSC.';
    return bankCodeProblem(kind, code);
  }
  return '';
}

/** The body RV web's SupplierForm sends. */
export function supplierBody(v: SupplierInput, kind: BankCodeKind): SupplierInput {
  const bank = v.payment.method === 'bank';
  return {
    ...v,
    gstin: v.gstin.trim().toUpperCase(),
    payment: { ...v.payment, accountNumber: v.payment.accountNumber.replace(/\s+/g, ''), ...(bank ? codePayload(kind, v) : { ifsc: '', swift: '' }) },
  };
}

// ── supplier enquiries: the WhatsApp message (components/procurement/enquiry.ts) ──

const BRAND_NAME = 'Autobacs India';
const SUPPORT_PHONE_DISPLAY = '+91 98954 13505'; // same as the website's lib/contactInfo.ts
const COMPANY_WEBSITE = 'autobacsindia.com';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "7 Dec 2026" in India time. */
export function dateIST(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() + 330 * 60_000);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The number as wa.me wants it; '' when it cannot be a phone number — then there is no link. */
export function waNumber(phone: string): string {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) return `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : '';
}

/** WhatsApp formatting markers in typed text would bold/strike half the message: neutralise them. */
const plain = (s: string) => s.replace(/[*_~`]/g, (c) => (c === '*' ? '∗' : c === '_' ? '‗' : c === '~' ? '∼' : 'ʼ'));
const SINGULAR: Record<string, string> = { pcs: 'pc', sets: 'set', pairs: 'pair', boxes: 'box', litres: 'litre', kg: 'kg', metres: 'metre' };
export const unitLabel = (qty: number, unit: string) => (qty === 1 ? SINGULAR[unit] ?? unit : unit);
const linkable = (url?: string) => (url && /^https?:\/\//i.test(url) ? url : '');

/** The enquiry as one WhatsApp message — the same text RV web builds. A person presses send in WhatsApp. */
export function enquiryMessage(
  e: Pick<EnquiryFull, 'ref' | 'createdAt' | 'neededBy' | 'deliverTo' | 'notes' | 'showTargetPrice' | 'contactName' | 'items'>,
  supplierName?: string,
): string {
  const lines: string[] = [];
  lines.push(`*${BRAND_NAME.toUpperCase()}*`, '_Price & availability enquiry_', '');
  lines.push(`Ref: *${e.ref}*`, `Date: ${dateIST(e.createdAt)}`, '');
  lines.push(supplierName ? `Dear ${plain(supplierName)},` : 'Dear Sir/Madam,');
  lines.push('Please send us your best quote for the items below.', '');
  lines.push('*REQUIREMENT*');
  e.items.forEach((it, i) => {
    lines.push(`*${i + 1}. ${plain(it.name)}*`);
    const id = [it.brand && `Brand: ${plain(it.brand)}`, it.partNo && `Part no: ${plain(it.partNo)}`].filter(Boolean).join(' · ');
    if (id) lines.push(`   ${id}`);
    if (it.fitment) lines.push(`   Fits: ${plain(it.fitment)}`);
    lines.push(`   Qty: *${it.qty} ${unitLabel(it.qty, it.unit)}*`);
    if (e.showTargetPrice && it.targetPaise) lines.push(`   Target price: ${rupees(it.targetPaise / 100)} + GST per ${unitLabel(1, it.unit)}`);
    if (it.note) lines.push(`   Specs: ${plain(it.note)}`);
    const image = linkable(it.image);
    if (image) lines.push(`   Photo: ${image}`);
    const n = it.photos?.length || 0;
    if (n) lines.push(`   📷 ${n === 1 ? '1 photo' : `${n} photos`} sent with this message`);
  });
  lines.push('');
  if (e.neededBy) lines.push(`Needed by: *${dateIST(e.neededBy)}*`);
  if (e.deliverTo) lines.push(`Deliver to: ${plain(e.deliverTo)}`);
  if (e.neededBy || e.deliverTo) lines.push('');
  if (e.notes) lines.push('*REMARKS*', plain(e.notes), '');
  lines.push('*PLEASE QUOTE* (for each item)');
  lines.push('• Unit price (₹)', '• GST % — included or extra', '• Stock availability', '• Delivery / dispatch time', '');
  lines.push('Thank you,');
  lines.push(e.contactName ? `${plain(e.contactName)} · Procurement, ${BRAND_NAME}` : `Procurement, ${BRAND_NAME}`);
  lines.push(`📞 ${SUPPORT_PHONE_DISPLAY}`, `🌐 ${COMPANY_WEBSITE}`);
  return lines.join('\n');
}

/** wa.me link with the message typed in; '' when the supplier has no usable number. */
export function whatsappLink(phone: string, message: string): string {
  const n = waNumber(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(message)}` : '';
}

export const ENQUIRY_STATUS_LABEL: Record<EnquiryFull['status'], string> = { sent: 'Waiting for replies', replied: 'Replies in', closed: 'Closed' };
export const AVAILABLE_LABEL: Record<string, string> = { yes: 'In stock', partial: 'Part in stock', no: 'Not in stock' };

/** Photos one enquiry item can carry (server supplierEnquiryService MAX_PHOTOS_PER_ITEM). */
export const ENQUIRY_PHOTOS_MAX = 3;

/** An item's uploaded photos as files the app can show: private, streamed by our API. */
export const itemPhotoFiles = (enquiryId: string, item: Pick<EnquiryFull['items'][number], 'photos'>) => (item.photos ?? []).map((p) => ({
  id: p.id, url: `/api/v1/supplier-enquiries/${encodeURIComponent(enquiryId)}/photos/${encodeURIComponent(p.id)}`,
  name: p.name || 'Photo', mime: p.contentType || 'image/jpeg', size: 0, kind: 'image',
}));
