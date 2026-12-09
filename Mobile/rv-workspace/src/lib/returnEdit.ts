/**
 * Editing a return staff already raised — RV web's EditReturnForm, the pure parts:
 * what changed, what stops a save, and the exact PATCH body. There is deliberately
 * no price or refund field: the server reprices the refund from the order. The one
 * money-shaped field is the pickup COST (operations, when the server's
 * `can.editPickupCost` says so) — typed, sent as typed, with a required reason; what
 * the refund becomes is the server's sum. Tested in tests/returnEdit.test.ts.
 */
import type { ReturnCase } from '../api/supply';

/** lib/constants.ts RETURN_REASON_OPTIONS (the server re-checks; these only shape the form). */
export const RETURN_REASON_OPTIONS = [
  { value: 'wrong_item', label: 'Wrong item shipped', fault: 'ours' },
  { value: 'transit_damage', label: 'Damaged in transit', fault: 'ours' },
  { value: 'manufacturing_defect', label: 'Manufacturing defect', fault: 'ours' },
  { value: 'missing_part', label: 'Missing part', fault: 'ours' },
  { value: 'wrong_fitment_info', label: 'Website said it fits, but it does not', fault: 'ours' },
  { value: 'installer_damage', label: 'Damaged by our installer', fault: 'ours' },
  { value: 'ordered_wrong', label: 'Ordered the wrong model or size', fault: 'customer' },
  { value: 'changed_mind', label: 'Changed their mind', fault: 'customer' },
] as const;
const faultOf = (reason: string) => RETURN_REASON_OPTIONS.find((o) => o.value === reason)?.fault;

const VIDEO_LINK_HOSTS = ['drive.google.com', 'photos.google.com', 'photos.app.goo.gl', 'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'];
/** Would the server take this as a video link? A form guard only — the API decides. */
export function isAllowedVideoLink(link: string): boolean {
  const m = /^https:\/\/([^/?#@:\s]+)(?::443)?(?:[/?#]|$)/i.exec(link.trim());
  return !!m && VIDEO_LINK_HOSTS.includes(m[1].toLowerCase());
}

/** An uploaded file's reference (src/files/returnUpload.ts). */
export type EvidenceRef = { publicId: string; provider?: string; name: string };
/** A return holds up to five customer photos (the server's cap). */
export const MAX_EDIT_PHOTOS = 5;

export type LineEdit = { quantity: number; reason: string; remove: boolean };
export type ReturnEdit = {
  description: string;
  lines: Record<string, LineEdit>;
  /** Indexes of the customer's photos that stay. */
  keep: number[];
  videoLink: string;
  /** Photos uploaded in this edit, and a newly uploaded video (it replaces the old one or the link). */
  added: EvidenceRef[];
  video: EvidenceRef | null;
  unused: boolean;
  pickup: string;
  pickupReason: string;
};

const lineKey = (l: ReturnCase['lines'][number], i: number) => l.key ?? l.orderItemId ?? String(i);

export function initialEdit(r: ReturnCase): ReturnEdit {
  return {
    description: r.problemDescription,
    lines: Object.fromEntries(r.lines.map((l, i) => [lineKey(l, i), { quantity: l.quantity, reason: l.reason ?? '', remove: false }])),
    keep: r.evidence.images.map((_, i) => i),
    videoLink: '', added: [], video: null, unused: false,
    pickup: String(r.refundDetail?.pickupDeduction || 0), pickupReason: '',
  };
}

export type ReturnEditBody = {
  updatedAt: string;
  description?: string;
  lines?: { key: string; quantity?: number; reason?: string; remove?: boolean }[];
  unusedDeclared?: boolean;
  evidence?: {
    keepImages?: number[];
    newImages?: { publicId: string; provider?: string }[];
    video?: { publicId: string; provider?: string; resourceType: 'video' };
    videoLink?: string;
  };
  pickupCost?: { rupees: number; reason: string };
};

export type EditPlan = {
  /** '' when it can be saved; otherwise the first thing to fix. */
  problem: string;
  anyChange: boolean;
  /** A reason was changed to one of the customer's own: the "unused, in its box" tick is needed. */
  newCustomerReason: boolean;
  /** Lines taken off, for the "are you sure" question. */
  removed: string[];
  body: ReturnEditBody;
};

/** Only what changed goes in the body (as RV web), always with the `updatedAt` the return was read with. */
export function editPlan(r: ReturnCase, e: ReturnEdit): EditPlan {
  const keyed = r.lines.map((l, i) => ({ l, key: lineKey(l, i), edit: e.lines[lineKey(l, i)] }));
  const staying = keyed.filter((x) => !x.edit?.remove);
  const newCustomerReason = keyed.some(({ l, edit }) => !!edit && !edit.remove && edit.reason !== (l.reason ?? '') && faultOf(edit.reason) === 'customer');
  const lineChanges = keyed.flatMap(({ l, key, edit }) => {
    if (!edit) return [];
    if (edit.remove) return [{ key, remove: true }];
    const c: { key: string; quantity?: number; reason?: string } = { key };
    if (edit.quantity !== l.quantity) c.quantity = edit.quantity;
    if (edit.reason !== (l.reason ?? '')) c.reason = edit.reason;
    return c.quantity != null || c.reason != null ? [c] : [];
  });
  const link = e.videoLink.trim();
  const photosChanged = e.added.length > 0 || e.keep.length !== r.evidence.images.length;
  const linkChanged = !e.video && !!link && link !== (r.evidence.videoLink || '');
  const evidenceChanged = photosChanged || !!e.video || linkChanged;
  const textChanged = e.description.trim() !== r.problemDescription;
  const current = r.refundDetail?.pickupDeduction || 0;
  const pickupNum = Number(e.pickup);
  const pickupValid = /^\d+(\.\d{1,2})?$/.test(e.pickup.trim());
  const pickupChanged = !!r.can.editPickupCost && pickupValid && Math.round(pickupNum * 100) !== Math.round(current * 100);
  const anyChange = textChanged || lineChanges.length > 0 || evidenceChanged || pickupChanged;

  let problem = '';
  if (!r.updatedAt) problem = 'Pull down to read this return again before editing.';
  else if (!e.description.trim()) problem = 'Describe the problem in a line or two.';
  else if (!staying.length) problem = 'At least one item has to stay on the return.';
  else if (keyed.some(({ l, edit }) => edit && !edit.remove && !(Number.isInteger(edit.quantity) && edit.quantity >= 1 && edit.quantity <= l.quantity))) problem = 'The quantity can only go down.';
  else if (r.evidence.images.length > 0 && e.keep.length + e.added.length === 0) problem = 'Keep at least one of the customer’s photos.';
  else if (e.keep.length + e.added.length > MAX_EDIT_PHOTOS) problem = `A return holds up to ${MAX_EDIT_PHOTOS} photos.`;
  else if (!e.video && link && !isAllowedVideoLink(link)) problem = 'Only Google Drive or YouTube links starting with https://.';
  else if (newCustomerReason && !e.unused) problem = 'Tick that the customer confirms it is unused, not installed, and in its original box.';
  else if (r.can.editPickupCost && !pickupValid) problem = 'Enter the pickup cost in rupees (0 for none).';
  else if (pickupChanged && e.pickupReason.trim().length < 3) problem = 'Say why the pickup cost is changing.';
  else if (!anyChange) problem = 'Nothing has changed yet.';

  return {
    problem, anyChange, newCustomerReason,
    removed: keyed.filter((x) => x.edit?.remove).map((x) => x.l.name),
    body: {
      updatedAt: r.updatedAt ?? '',
      ...(textChanged && { description: e.description.trim() }),
      ...(lineChanges.length > 0 && { lines: lineChanges }),
      ...(newCustomerReason && { unusedDeclared: e.unused }),
      ...(evidenceChanged && {
        evidence: {
          ...(photosChanged && { keepImages: e.keep, newImages: e.added.map(({ publicId, provider }) => ({ publicId, provider })) }),
          ...(e.video && { video: { publicId: e.video.publicId, provider: e.video.provider, resourceType: 'video' as const } }),
          ...(linkChanged && { videoLink: link }),
        },
      }),
      ...(pickupChanged && { pickupCost: { rupees: pickupNum, reason: e.pickupReason.trim() } }),
    },
  };
}
