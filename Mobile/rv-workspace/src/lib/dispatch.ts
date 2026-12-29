/**
 * Packing and dispatch rules, the same as RV web's WorkOrderPanel (ShipForm,
 * OwnStockForm, the parcel "Edit dispatch details" form) and its delivery-partner
 * helpers (Front-end/web/src/lib/deliveryPartners.ts). Pure — tested in
 * tests/dispatch.test.ts.
 *
 * The phone only decides what to OFFER. Which items may ship, whether a supplier
 * balance holds them, and whether a second press would make a second parcel are
 * all decided by the server (teamWorkflowService shipWithProof / dispatchOwnStock:
 * compare-and-set, so a double press makes ONE parcel and the loser is refused).
 */
import type { ParcelProof, SupplierPart, WorkOrder } from '../api/types';

export const OTHER_PARTNER = 'OTHER';
/** Proofs in one upload (lib/attachments MAX_ATTACHMENTS) and on one parcel in all (MAX_ATTACHMENTS_PER_RECORD). */
export const MAX_PROOFS_PER_UPLOAD = 20;
export const MAX_PROOFS_PER_PARCEL = 50;
export const MAX_TRACKING = 80;
export const MAX_PARTNER_NAME = 60;
export const MAX_PARTNER_URL = 500;

/** GET /orders/tracking/carriers — one courier the dispatch forms offer. */
export type DeliveryPartnerOption = { code: string; name: string; custom?: boolean; deliveryPartner?: boolean };
/** What a form holds: a partner code, plus the typed name and page for "Other". */
export type PartnerValue = { code: string; name: string; url: string };
export const EMPTY_PARTNER: PartnerValue = { code: '', name: '', url: '' };

type Line = WorkOrder['lines'][number];
type Parcel = WorkOrder['parcels'][number];

/** The dispatch partners in the server's order, "Other" always last and always there. */
export function partnerOptions(carriers: DeliveryPartnerOption[] | null | undefined): DeliveryPartnerOption[] {
  const partners = (carriers ?? []).filter((c) => c.deliveryPartner);
  return partners.some((c) => c.code === OTHER_PARTNER)
    ? partners
    : [...partners, { code: OTHER_PARTNER, name: 'Other courier', custom: true, deliveryPartner: true }];
}

/**
 * An absolute http(s) link, or null. No URL parsing (React Native's URL is
 * partial): a plain shape check — the server checks the link again on save.
 */
export function safeHttpUrl(value: string | null | undefined): string | null {
  const raw = (value ?? '').trim();
  if (!raw || raw.length > MAX_PARTNER_URL) return null;
  return /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[^\s]*)?$/i.test(raw) ? raw : null;
}

/** Why the partner can't be sent yet, or '' when it can. `required`: one must be chosen. */
export function partnerProblem(v: PartnerValue, { required = false } = {}): string {
  if (!v.code) return required ? 'Choose the delivery partner.' : '';
  if (v.code !== OTHER_PARTNER) return '';
  if (!v.name.trim()) return 'Enter the delivery partner’s name.';
  if (v.url.trim() && !safeHttpUrl(v.url)) return 'The tracking page must be a web link starting with http:// or https://';
  return '';
}

/**
 * The partner's multipart fields, as RV web's appendPartner sends them:
 * courierCode, courierName (always, so an older server still records who carries
 * it) and, for "Other", its tracking page.
 */
export function partnerFields(v: PartnerValue, options: DeliveryPartnerOption[]): [string, string][] {
  if (!v.code) return [];
  const isOther = v.code === OTHER_PARTNER;
  const name = isOther ? v.name.trim() : options.find((o) => o.code === v.code)?.name || v.name.trim();
  const out: [string, string][] = [['courierCode', v.code]];
  if (name) out.push(['courierName', name]);
  if (isOther && v.url.trim()) out.push(['courierUrl', v.url.trim()]);
  return out;
}

/** A parcel already recorded, as the edit form's starting partner (RV web partnerFromParcel). */
export function partnerFromParcel(
  parcel: Pick<Parcel, 'courier' | 'courierCode' | 'courierUrl'>,
  options: DeliveryPartnerOption[],
): PartnerValue {
  const name = (parcel.courier || '').trim();
  const byCode = parcel.courierCode && options.find((o) => o.code === parcel.courierCode && o.code !== OTHER_PARTNER);
  if (byCode) return { code: byCode.code, name: byCode.name, url: '' };
  const byName = !parcel.courierCode && options.find((o) => o.code !== OTHER_PARTNER && o.name.toLowerCase() === name.toLowerCase());
  if (byName) return { code: byName.code, name: byName.name, url: '' };
  if (!name) return EMPTY_PARTNER;
  const url = parcel.courierCode === OTHER_PARTNER ? parcel.courierUrl || '' : '';
  return { code: OTHER_PARTNER, name, url };
}

/** A parcel's proofs; an older server sends only the first one's URL. */
export function proofsOf(p: Pick<Parcel, 'photos' | 'photoUrl'>): ParcelProof[] {
  return p.photos ?? (p.photoUrl ? [{ id: 'first', url: p.photoUrl, contentType: 'image/jpeg', name: '' }] : []);
}

export const isPdf = (p: Pick<ParcelProof, 'contentType'>) => p.contentType === 'application/pdf';

/** GET /payment-requests/order/:id `deals` — the parts the dispatch form needs. */
export type SupplierDealHold = { itemIds: string[]; fullyPaid: boolean };

/**
 * Items that can't go in a supplier parcel yet, with why (RV web's heldBack):
 * a supplier balance not paid, or a split item waiting for its other parts.
 * The server refuses them anyway; this only keeps them from being ticked.
 */
export function heldItems(lines: Pick<Line, 'itemId' | 'partsWaiting'>[], deals: SupplierDealHold[] | null | undefined): Map<string, string> {
  const held = new Map<string, string>();
  for (const d of deals ?? []) {
    if (d.fullyPaid) continue;
    for (const id of d.itemIds) held.set(id, 'Supplier balance not paid yet — ship once it is paid.');
  }
  for (const l of lines) if (l.partsWaiting) held.set(l.itemId, `Waiting for every supplier part — ${l.partsWaiting}`);
  return held;
}

const unshippedOf = (l: Pick<Line, 'unshipped' | 'quantity'>) => l.unshipped ?? l.quantity;

/** "From the supplier" form: lines it lists (tickable or shown as held) and the tickable ones. */
export function supplierParcelLines(lines: Line[], held: Map<string, string>): { offered: Line[]; shippable: Line[]; waiting: Line[] } {
  const offered = lines.filter((l) => (l.actions?.includes('ship') || (!!l.partsWaiting && held.has(l.itemId))) && unshippedOf(l) > 0);
  return {
    offered,
    shippable: offered.filter((l) => !held.has(l.itemId)),
    waiting: offered.filter((l) => held.has(l.itemId)),
  };
}

/** Lines bought from several suppliers with a part dispatched or still to go (RV web's filter). */
export function splitLines(lines: Line[]): Line[] {
  return lines.filter((l) => l.shipByPart && (l.supplierParts ?? []).some((p) => p.status === 'active' && (p.parcel || (p.unshipped ?? 0) > 0)));
}

/** "Part 2 · Comfort Shackles" */
export const partName = (p: Pick<SupplierPart, 'partNo' | 'what'>): string => `Part ${p.partNo ?? ''}${p.what ? ` · ${p.what}` : ''}`.replace('Part  ', 'Part ').trim();

/** Where a part stands when it cannot be dispatched here now; '' = show its dispatch form. */
export function partWaiting(line: Pick<Line, 'actions'>, p: Pick<SupplierPart, 'state' | 'paymentRef' | 'parcel'>): string {
  if (p.parcel) {
    const s = p.parcel.status;
    return [s === 'delivered' ? 'Delivered' : s === 'packed' ? 'Packed' : s === 'lost' ? 'Lost' : 'Shipped', `Parcel ${p.parcel.sequence}`, p.parcel.courier, p.parcel.trackingNumber || 'no tracking number yet'].filter(Boolean).join(' · ');
  }
  if (p.state !== 'ordered') {
    return `${p.state === 'payment_pending' ? `Supplier payment ${p.paymentRef || ''}`.trim() + ' not paid yet' : 'Not ordered from the supplier yet'}. Ship this part once it is paid.`;
  }
  return line.actions?.includes('ship_part') ? '' : 'Ordered. Waiting for the supplier to dispatch.';
}

/** "Our warehouse" form: the lines the server lets this person dispatch from stock. */
export function ownStockLines(lines: Line[]): Line[] {
  return lines.filter((l) => l.actions?.includes('dispatch_own') && unshippedOf(l) > 0);
}

/** The ship button's words: all items, some of them, or the only one. */
export function shipLabel(kind: 'supplier' | 'own', chosen: number, of: number): string {
  if (kind === 'supplier') {
    if (of > 1 && chosen === of) return 'Upload proof & ship all items';
    if (of > 1) return `Upload proof & ship ${chosen} of ${of} items`;
    return 'Upload proof & mark shipped';
  }
  if (of > 1 && chosen === of) return 'Dispatch all items';
  if (of > 1) return `Dispatch ${chosen} of ${of} items`;
  return 'Dispatch';
}

/** Why the supplier form can't be sent yet ('' = ready). Proof is required: it is the dispatch record. */
export function supplierShipProblem(o: { photos: number; chosen: number; partner: PartnerValue }): string {
  if (!o.photos) return 'Add a photo of the parcel, the courier receipt, or the supplier’s screenshot.';
  if (!o.chosen) return 'Choose at least one item in this parcel.';
  return partnerProblem(o.partner);
}

/** Why the warehouse form can't be sent yet ('' = ready). Partner and tracking are required; photos optional. */
export function ownStockProblem(o: { chosen: number; partner: PartnerValue; tracking: string }): string {
  const p = partnerProblem(o.partner, { required: true });
  if (p) return p;
  if (!o.tracking.trim()) return 'Enter the tracking number.';
  if (!o.chosen) return 'Choose at least one item in this parcel.';
  return '';
}

/** How many more proofs fit on a parcel being corrected. */
export function proofRoom(existing: number, removing: number): number {
  return Math.max(0, Math.min(MAX_PROOFS_PER_UPLOAD, MAX_PROOFS_PER_PARCEL - (existing - removing)));
}

/** The WhatsApp text RV web's "Send to customer" pre-fills (only promises a photo that exists). */
export function shippedMessage(o: Pick<WorkOrder, 'orderNumber' | 'customer'>, parcel: Pick<Parcel, 'courier' | 'trackingNumber' | 'photoUrl' | 'photos'>): string {
  const first = o.customer.name.trim().split(/\s+/)[0] || 'there';
  const hasPhoto = proofsOf(parcel).length > 0;
  return [
    `Hi ${first}, your Autobacs India order ${o.orderNumber} has been shipped${parcel.courier ? ` via ${parcel.courier}` : ''}.`,
    parcel.trackingNumber ? `Tracking number: ${parcel.trackingNumber}` : null,
    hasPhoto ? 'We have shared a photo of your parcel. Thank you for shopping with us!' : 'Thank you for shopping with us!',
  ].filter(Boolean).join('\n');
}
