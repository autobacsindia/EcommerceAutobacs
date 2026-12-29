/**
 * Return request rules, form side.
 *
 * The SERVER decides every return: which lines are eligible, the window, the
 * evidence, and the refund (services behind POST /returns and /returns/estimate).
 * These helpers mirror the website's form (components/orders/ReturnRequestModal.tsx,
 * lib/orderFulfilment.ts) only so the app never lets a customer build a request
 * the server would refuse after they have already recorded a video.
 *
 * Pure functions, no React, so they are unit-tested.
 */

export const RETURN_REASONS = [
  { value: 'wrong_item', label: 'Wrong item shipped', fault: 'ours', description: 'The item received differs from what was ordered' },
  { value: 'transit_damage', label: 'Damaged in transit', fault: 'ours', description: 'It arrived damaged (a video of the parcel and the damage is needed)' },
  { value: 'manufacturing_defect', label: 'Manufacturing defect', fault: 'ours', description: 'A genuine defect in the product as supplied' },
  { value: 'missing_part', label: 'Missing part', fault: 'ours', description: 'Something that should be in the box is not' },
  { value: 'wrong_fitment_info', label: 'App or website said it fits, but it does not', fault: 'ours', description: 'Our fitment information for your car was wrong' },
  { value: 'ordered_wrong', label: 'I ordered the wrong model or size', fault: 'customer', description: 'Unused and in its box. The pickup cost is deducted' },
  { value: 'changed_mind', label: 'I changed my mind', fault: 'customer', description: 'Unused and in its box. The pickup cost is deducted' },
] as const;

/** Days from delivery: the customer's own reason, and a fault on our side. */
export const RETURN_WINDOW_DAYS = 4;
export const RETURN_WINDOW_DAYS_OURS = 7;

const MB = 1024 * 1024;
export const RETURN_VIDEO_MAX_MB = 100;
export const VIDEO_MAX_BYTES = RETURN_VIDEO_MAX_MB * MB;
export const PHOTO_MAX_BYTES = 10 * MB;
export const MAX_PHOTOS = 5;
export const DESCRIPTION_MAX = 2000;

const VIDEO_LINK_HOSTS = [
  'drive.google.com', 'photos.google.com', 'photos.app.goo.gl',
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be',
];

const DAY_MS = 24 * 60 * 60 * 1000;

export const reasonFault = (value: string): 'ours' | 'customer' | undefined =>
  RETURN_REASONS.find((r) => r.value === value)?.fault;

/** Would the server take this as a video link? A form guard only; the API decides. */
export function isAllowedVideoLink(link: string): boolean {
  try {
    const url = new URL(link.trim());
    return url.protocol === 'https:' && !url.username && !url.password && VIDEO_LINK_HOSTS.includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

// ── which lines can come back ────────────────────────────────────────────────

export interface ReturnOrderInput {
  status: string;
  /** Order-level delivery date (orders with no separate parcels). */
  deliveredAt: string | null;
  shipments: { status: string; deliveredAt: string | null; lines: { itemId: string; quantity: number }[] }[];
  items: { itemId: string | null; productId: string | null; name: string; image: string; quantity: number; custom: boolean }[];
}

export interface ExistingReturn {
  status: string;
  items: { orderItemId: string | null; productId: string | null; quantity: number }[];
}

export interface ReturnableLine {
  itemId: string;
  name: string;
  image: string;
  /** Units that can still be returned. */
  quantity: number;
  deliveredAt: string;
}

/**
 * When THIS line arrived. On an order sent in several parcels each line's window
 * runs from its own parcel; a line not yet delivered has no date (null).
 */
export function deliveredAtForItem(order: ReturnOrderInput, itemId: string): number | null {
  const times = order.shipments
    .filter((s) => s.status === 'delivered' && s.deliveredAt && s.lines.some((l) => l.itemId === itemId))
    .map((s) => new Date(s.deliveredAt as string).getTime())
    .filter((t) => Number.isFinite(t));
  if (times.length) return Math.max(...times);
  if (order.shipments.length) return null;
  const t = order.deliveredAt ? new Date(order.deliveredAt).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
}

/** Return statuses whose units are already spoken for (config/returnPolicy.js). */
const CONSUMING = ['pending', 'approved', 'courier_booked', 'received', 'refunded'];

/** Units already in an open or refunded return, per order line. */
export function returnedUnits(requests: ExistingReturn[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of requests) {
    if (!CONSUMING.includes(r.status)) continue;
    for (const i of r.items) {
      const key = i.orderItemId || (i.productId ? `product:${i.productId}` : null);
      if (key) out.set(key, (out.get(key) ?? 0) + (Number(i.quantity) || 0));
    }
  }
  return out;
}

export function statusAllowsReturn(order: ReturnOrderInput): boolean {
  const s = order.status.toLowerCase();
  return s === 'delivered' || s === 'returned' || (order.shipments.length > 0 && s === 'shipped');
}

/**
 * The lines the form may offer: delivered, inside the LONGER (our-fault) window,
 * with units not already in a return. Service lines (installation) are never
 * sent back on their own.
 */
export function returnableLines(order: ReturnOrderInput, requests: ExistingReturn[], now: number): ReturnableLine[] {
  if (!statusAllowsReturn(order)) return [];
  const used = returnedUnits(requests);
  const out: ReturnableLine[] = [];
  for (const item of order.items) {
    if (!item.itemId || item.custom) continue;
    const at = deliveredAtForItem(order, item.itemId);
    if (at === null || (now - at) / DAY_MS > RETURN_WINDOW_DAYS_OURS) continue;
    const taken = used.get(item.itemId) ?? (item.productId ? used.get(`product:${item.productId}`) : undefined) ?? 0;
    const left = Math.max(0, item.quantity - taken);
    if (left > 0) out.push({ itemId: item.itemId, name: item.name, image: item.image, quantity: left, deliveredAt: new Date(at).toISOString() });
  }
  return out;
}

// ── the form ─────────────────────────────────────────────────────────────────

export interface UploadedFile {
  publicId: string;
  provider: 'cloudinary' | 'r2';
  resourceType: 'video' | 'image';
}

export interface ReturnForm {
  /** itemId → units to return. */
  selected: Record<string, number>;
  reason: string;
  description: string;
  unusedDeclared: boolean;
  photos: UploadedFile[];
  video: UploadedFile | null;
  videoLink: string;
  policyAccepted: boolean;
}

export const EMPTY_FORM: ReturnForm = {
  selected: {}, reason: '', description: '', unusedDeclared: false, photos: [], video: null, videoLink: '', policyAccepted: false,
};

export const STEPS = ['Items', 'Reason', 'Photos and video', 'Review'] as const;

/** Is the SHORTER window (the customer's own reason) already closed for a selected line? */
export function customerReasonClosed(form: ReturnForm, lines: ReturnableLine[], now: number): boolean {
  return lines.some((l) => (form.selected[l.itemId] ?? 0) > 0 && (now - new Date(l.deliveredAt).getTime()) / DAY_MS > RETURN_WINDOW_DAYS);
}

/** Why this step cannot be left yet, or '' when it can. Same rules as the website form. */
export function stepProblem(
  step: number,
  form: ReturnForm,
  lines: ReturnableLine[],
  opts: { mustReturnEverything: boolean; now: number },
): string {
  const picked = lines.filter((l) => (form.selected[l.itemId] ?? 0) > 0);
  if (step === 1) {
    if (!picked.length) return 'Select at least one item to return.';
    if (picked.some((l) => form.selected[l.itemId] > l.quantity)) return 'You cannot return more than you received.';
    if (opts.mustReturnEverything && !lines.every((l) => form.selected[l.itemId] === l.quantity)) {
      return 'This order was paid by EMI on a debit card, so it can only be refunded in full. Every item has to be returned.';
    }
  }
  if (step === 2) {
    const fault = reasonFault(form.reason);
    if (!fault) return 'Select a reason for the return.';
    if (fault === 'customer' && customerReasonClosed(form, lines, opts.now)) {
      return `Returns for your own reason must be raised within ${RETURN_WINDOW_DAYS} days of delivery. If something is wrong with the item, pick that reason instead.`;
    }
    if (fault === 'customer' && !form.unusedDeclared) return 'Please confirm the item is unused, not installed, and in its original box.';
    if (!form.description.trim()) return 'Describe the problem.';
    if (form.description.length > DESCRIPTION_MAX) return `Description cannot be longer than ${DESCRIPTION_MAX} characters.`;
  }
  if (step === 3) {
    if (!form.photos.length) return 'Add at least one photo of the item.';
    const link = form.videoLink.trim();
    if (!form.video && !link) {
      return `The unboxing video is required. Upload it (up to ${RETURN_VIDEO_MAX_MB} MB) or paste a Google Drive or YouTube link.`;
    }
    if (!form.video && !isAllowedVideoLink(link)) return 'Paste a Google Drive or YouTube link starting with https://.';
  }
  if (step === 4 && !form.policyAccepted) return 'Please accept the return policy to continue.';
  return '';
}

/** The first step with a problem (1-4), or 0 when the whole form is ready to send. */
export function firstProblemStep(form: ReturnForm, lines: ReturnableLine[], opts: { mustReturnEverything: boolean; now: number }): number {
  for (const step of [1, 2, 3, 4]) if (stepProblem(step, form, lines, opts)) return step;
  return 0;
}

const pickedItems = (form: ReturnForm) =>
  Object.entries(form.selected)
    .filter(([, q]) => q > 0)
    .map(([itemId, quantity]) => ({ itemId, quantity, reason: form.reason }));

/** Body for POST /returns/estimate. The refund figure is the server's, never the app's. */
export function estimateBody(orderId: string, form: ReturnForm): Record<string, unknown> {
  return { orderId, items: pickedItems(form) };
}

/** Body for POST /returns. File size and format are re-read by the server from the store. */
export function returnBody(orderId: string, form: ReturnForm): Record<string, unknown> {
  const link = form.videoLink.trim();
  return {
    orderId,
    items: pickedItems(form),
    problemDescription: form.description.trim(),
    ...(reasonFault(form.reason) === 'customer' ? { unusedDeclared: true } : {}),
    ...(form.video ? { video: form.video } : {}),
    ...(!form.video && link ? { videoLink: link } : {}),
    images: form.photos,
  };
}

/** Why a picked file cannot be used, or '' when it can. The server re-checks. */
export function fileProblem(kind: 'video' | 'photo', bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (kind === 'video' && bytes > VIDEO_MAX_BYTES) {
    return `This video is over ${RETURN_VIDEO_MAX_MB} MB. Upload it to Google Drive or YouTube and paste the link instead.`;
  }
  if (kind === 'photo' && bytes > PHOTO_MAX_BYTES) return 'This photo is too large (max 10 MB).';
  return '';
}

/** What the customer sees for each return status (same words as the website). */
export function returnStatusText(status: string): string {
  switch (status) {
    case 'pending': return 'We are checking your photos';
    case 'approved': return 'Approved. We are arranging the pickup';
    case 'courier_booked': return 'Pickup booked';
    case 'received': return 'Reached us and being checked';
    case 'refunded': return 'Refunded';
    case 'rejected': return 'Not approved';
    case 'cancelled': return 'Cancelled';
    default: return 'In progress';
  }
}

// ── one return's progress (mirror of the website's components/orders/OrderReturns.tsx) ──

export interface ReturnRefund {
  status: string;
  /** The server's figure, sent only once the refund has started. Never worked out here. */
  finalAmount: number | null;
  method: string;
}

export interface ReturnProgress {
  status: string;
  refund: ReturnRefund;
  /** The check after the item reached us; null until it is done. */
  inspectionPassed: boolean | null;
}

export const RETURN_STEPS = ['Raised', 'Approved', 'Picked up', 'Checked', 'Refunded'] as const;

/**
 * A return turns `refunded` when the refund is SENT; the money has arrived only when
 * the refund itself is `completed`. An older return with no refund status counts as done.
 */
const REFUND_NOT_DONE = new Set(['pending', 'processing', 'failed']);
export const refundArrived = (r: Pick<ReturnProgress, 'status' | 'refund'>): boolean =>
  r.refund.status === 'completed' || (r.status === 'refunded' && !REFUND_NOT_DONE.has(r.refund.status));

/** The heading for a return. "Refunded" only when the money has arrived; a failed refund is never "on its way". */
export function returnHeading(r: Pick<ReturnProgress, 'status' | 'refund'>): string {
  if (r.status !== 'refunded' || refundArrived(r)) return returnStatusText(r.status);
  if (r.refund.status === 'failed') return 'Refund delayed — our team will contact you';
  if (r.refund.status === 'pending') return 'Refund being arranged';
  return 'Refund on its way';
}

/** How many of RETURN_STEPS are done (0 for a return that was refused or cancelled). */
export function returnStepsDone(r: ReturnProgress): number {
  if (r.status === 'rejected' || r.status === 'cancelled') return 0;
  if (refundArrived(r)) return 5;
  if (r.status === 'refunded' || r.inspectionPassed === true) return 4;
  if (r.status === 'received') return 3;
  if (r.status === 'approved' || r.status === 'courier_booked') return 2;
  return 1;
}

/** What to add after the refund amount, or ''. */
export function returnRefundNote(refund: ReturnRefund): string {
  if (refund.method === 'offline') return 'Paid by bank transfer.';
  if (refund.status === 'processing') return 'On its way to your original payment method (usually 5–9 business days).';
  if (refund.status === 'failed') return 'The refund did not go through. Our team will contact you to send it again.';
  return '';
}

/** Every reason a return line can carry, staff ones included (website RETURN_REASON_OPTIONS). */
const REASON_LABELS: Record<string, string> = {
  wrong_item: 'Wrong item shipped',
  transit_damage: 'Damaged in transit',
  manufacturing_defect: 'Manufacturing defect',
  missing_part: 'Missing part',
  wrong_fitment_info: 'App or website said it fits, but it does not',
  installer_damage: 'Damaged by our installer',
  ordered_wrong: 'Ordered the wrong model or size',
  changed_mind: 'Changed your mind',
};
export const returnReasonLabel = (reason: string): string => REASON_LABELS[reason] ?? reason.replace(/_/g, ' ');
