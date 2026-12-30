/**
 * Raising a return for a customer — RV web's RaiseReturnDialog, the pure parts:
 * which reasons are still open, what stops the form, and the exact POST body.
 * The server re-checks every rule (windows, quantities, the evidence itself, by
 * its bytes); these only shape the form. Tested in tests/returnRaise.test.ts.
 */
import { kindOf, type PickedFile } from './attachments';
import { isAllowedVideoLink, RETURN_REASON_OPTIONS, type EvidenceRef } from './returnEdit';

export type { EvidenceRef };

/** GET /staff/returns/orders/:orderId/options */
export type RaiseOptions = {
  orderId: string;
  orderNumber: string;
  customer: string;
  paid: boolean;
  repeatReturns: number;
  lines: {
    itemId: string; name: string; unitPrice: number; quantity: number; returnableQuantity: number;
    deliveredAt: string | null; windowEnds: { ours: string; customer: string } | null; returnableForCustomerReason: boolean;
    /** Why this item can't come back at all; null when it can. Absent from an older server. */
    blockedReason?: string | null;
  }[];
};
export type RaiseLine = RaiseOptions['lines'][number];

/** The server's caps (returnEvidence.js / returnsUploadTargets.js). */
export const RETURN_MAX_PHOTOS = 5;
export const RETURN_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const RETURN_VIDEO_MAX_MB = 100;
export const RETURN_VIDEO_MAX_BYTES = RETURN_VIDEO_MAX_MB * 1024 * 1024;
export const RETURN_DESCRIPTION_MAX = 2000;

/** The video types the server signs an upload for (returnsUploadTargets VIDEO_TYPES). */
const VIDEO_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/x-m4v', 'video/3gpp', 'video/mpeg', 'video/ogg', 'video/avi', 'video/x-msvideo']);
const VIDEO_BY_EXT: Record<string, string> = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', m4v: 'video/x-m4v', '3gp': 'video/3gpp', mpeg: 'video/mpeg', mpg: 'video/mpeg', ogv: 'video/ogg', avi: 'video/x-msvideo' };

/** The content type to ask an upload target for, or '' when the server would not take this file. */
export function evidenceContentType(kind: 'photo' | 'video', file: PickedFile): string {
  const type = String(file.mimeType || '').toLowerCase();
  if (kind === 'photo') return kindOf(file) === 'photo' ? (type === 'image/png' || type === 'image/webp' ? type : 'image/jpeg') : '';
  if (VIDEO_TYPES.has(type)) return type;
  const ext = String(file.name || file.uri || '').toLowerCase().split(/[?#]/)[0].split('.').pop() || '';
  return VIDEO_BY_EXT[ext] || '';
}

/** The server's slot for a file: 'video', or 'photo0'…'photo4'. */
export const evidenceSlot = (kind: 'photo' | 'video', index: number) => (kind === 'video' ? 'video' : `photo${index}`);

/** Why this file cannot be uploaded ('' = fine) — RV web's words. */
export function evidenceProblem(kind: 'photo' | 'video', file: PickedFile): string {
  if (!evidenceContentType(kind, file)) return kind === 'video' ? 'That is not a video the server takes (MP4, MOV or WEBM).' : 'That is not a photo (JPG, PNG or WebP).';
  const size = file.size ?? 0;
  if (kind === 'video' && size > RETURN_VIDEO_MAX_BYTES) {
    return `That video is over ${RETURN_VIDEO_MAX_MB}MB. Ask the customer for a Google Drive or YouTube link and paste it below.`;
  }
  if (kind === 'photo' && size > RETURN_PHOTO_MAX_BYTES) return 'That photo is too large (max 10MB).';
  return '';
}

export const faultOfReason = (reason: string) => RETURN_REASON_OPTIONS.find((o) => o.value === reason)?.fault;

/** Is this reason still open for the line? `closed`: its window has passed; `blocked`: the product is not returnable for the customer's own reason. */
export function reasonState(line: RaiseLine, reason: string, now: number): { closed: boolean; blocked: boolean } {
  const fault = faultOfReason(reason) ?? 'ours';
  const closed = !line.windowEnds || !(new Date(line.windowEnds[fault]).getTime() >= now);
  return { closed, blocked: fault === 'customer' && !line.returnableForCustomerReason };
}

export type RaiseDraft = {
  picked: Record<string, { quantity: number; reason: string }>;
  description: string;
  unused: boolean;
  photos: EvidenceRef[];
  video: EvidenceRef | null;
  videoLink: string;
};

export const EMPTY_RAISE: RaiseDraft = { picked: {}, description: '', unused: false, photos: [], video: null, videoLink: '' };

const anyCustomerReason = (d: RaiseDraft) => Object.values(d.picked).some((p) => faultOfReason(p.reason) === 'customer');

/** The first thing to fix ('' = ready) — the same conditions as RV web's `ready`. */
export function raiseProblem(o: RaiseOptions, d: RaiseDraft, uploading: boolean, now: number): string {
  const chosen = Object.entries(d.picked);
  if (!chosen.length) return 'Choose the item that is coming back.';
  for (const [itemId, p] of chosen) {
    const line = o.lines.find((l) => l.itemId === itemId);
    if (!line || !(Number.isInteger(p.quantity) && p.quantity >= 1 && p.quantity <= line.returnableQuantity)) return 'Check how many are coming back.';
    if (!p.reason) return `Choose why ${line.name} is coming back.`;
    const s = reasonState(line, p.reason, now);
    if (s.closed) return `The return window for that reason has closed for ${line.name}.`;
    if (s.blocked) return `${line.name} cannot come back for the customer’s own reason.`;
  }
  if (!d.description.trim()) return 'Write what is wrong, in the customer’s words.';
  if (!d.photos.length) return 'Add at least one photo the customer sent.';
  const link = d.videoLink.trim();
  if (!d.video && !link) return 'Add the customer’s unboxing video, or paste their Google Drive / YouTube link.';
  if (!d.video && !isAllowedVideoLink(link)) return 'Only Google Drive or YouTube links starting with https://.';
  if (anyCustomerReason(d) && !d.unused) return 'Tick that the customer confirms it is unused, not installed, and in its original box.';
  if (uploading) return 'Wait for the upload to finish.';
  return '';
}

export type RaiseBody = {
  orderId: string;
  items: { itemId: string; quantity: number; reason: string }[];
  description: string;
  unusedDeclared?: boolean;
  images: { publicId: string; provider?: string }[];
  video?: { publicId: string; provider?: string; resourceType: 'video' };
  videoLink?: string;
};

/** POST /staff/returns — exactly RV web's body. No price or amount: the server works out the refund. */
export function raiseBody(orderId: string, d: RaiseDraft): RaiseBody {
  const link = d.videoLink.trim();
  return {
    orderId,
    items: Object.entries(d.picked).map(([itemId, p]) => ({ itemId, quantity: p.quantity, reason: p.reason })),
    description: d.description,
    ...(anyCustomerReason(d) && { unusedDeclared: d.unused }),
    images: d.photos.map(({ publicId, provider }) => ({ publicId, provider })),
    ...(d.video && { video: { publicId: d.video.publicId, provider: d.video.provider, resourceType: 'video' as const } }),
    ...(!d.video && link && { videoLink: link }),
  };
}
