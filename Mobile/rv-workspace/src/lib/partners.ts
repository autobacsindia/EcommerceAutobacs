/**
 * Supplier partners — the words and number formats RV web prints
 * (components/procurement/partners/api.ts). Formatting only: no price or margin
 * is ever worked out here; every figure is the server's. Pure, tested.
 */
import type {
  ApproveLinkInput, ApproveNewInput, CreateLoginInput, LoginCredentials, PartnerAccountStatus, PartnerAvailability, PartnerInventory, PartnerListing, PartnerListingStatus,
  PartnerAccount, PartnerProductForm, PartnerRoles, PartnerStockMove, PartnerStockState, PriceOverride,
} from '../api/partners';
import { rupees } from './format';

export const ACCOUNT_TABS: { value: PartnerAccountStatus; label: string }[] = [
  { value: 'approved', label: 'Active' }, { value: 'in_review', label: 'Waiting' }, { value: 'changes_requested', label: 'Asked to fix' },
  { value: 'suspended', label: 'Disabled' }, { value: 'rejected', label: 'Rejected' },
];
export const LISTING_TABS: { value: PartnerListingStatus; label: string }[] = [
  { value: 'submitted', label: 'Waiting' }, { value: 'changes_requested', label: 'Asked to fix' }, { value: 'live', label: 'Live' },
  { value: 'rejected', label: 'Rejected' }, { value: 'withdrawn', label: 'Withdrawn' },
];
export const ACCOUNT_STATUS_LABEL: Record<PartnerAccountStatus, string> = {
  in_review: 'Waiting for review', changes_requested: 'Asked to fix', approved: 'Approved', suspended: 'Paused', rejected: 'Rejected',
};
export const LISTING_STATUS_LABEL: Record<PartnerListingStatus | 'draft', string> = {
  submitted: 'Waiting for review', changes_requested: 'Asked to fix', live: 'Live', rejected: 'Rejected', withdrawn: 'Withdrawn', draft: 'Draft',
};
export const AVAILABILITY_LABEL: Record<PartnerAvailability, string> = { in: 'In stock', low: 'Low stock', out: 'Out of stock' };
export const STOCK_LABEL: Record<PartnerStockState, string> = { ok: 'In stock', low: 'Running low', out: 'Out of stock', untracked: 'Not counted' };

/** The server's paise, printed as rupees: 180000 → "₹1,800". */
export const paiseText = (p: number | null | undefined): string => (typeof p === 'number' && Number.isFinite(p) ? rupees(p / 100) : '—');
/** The server's basis points, printed as a percent: 3000 → "30%", 1250 → "12.5%". */
export const pctText = (bp: number | null | undefined): string =>
  (typeof bp === 'number' && Number.isFinite(bp) ? `${(bp / 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%` : '—');

const MOVE_LABEL: Record<string, string> = { received: 'Received', sold: 'Sold', returned: 'Returned', damaged: 'Damaged', count: 'Counted', opening: 'Opening stock', adjust: 'Corrected' };
export const moveLabel = (m: Pick<PartnerStockMove, 'reason' | 'delta' | 'variantName' | 'qtyAfter'>): string =>
  `${MOVE_LABEL[m.reason] ?? m.reason} ${m.delta > 0 ? '+' : ''}${m.delta}${m.variantName ? ` (${m.variantName})` : ''} → ${m.qtyAfter}`;

/**
 * What was typed as the new website price → whole rupees to SEND, or null when
 * it is not a whole number of rupees (the server's own rule: cleanPrice). This
 * only checks the shape; whether the price is allowed is the server's call.
 */
export function typedPrice(text: string): number | null {
  const n = Number(text.replace(/[₹,\s]/g, ''));
  return text.trim() !== '' && Number.isInteger(n) && n >= 1 ? n : null;
}

/** The server needs a reason of 5+ characters to sell below the floor (shared.priceDecision). */
export const OVERRIDE_REASON_MIN = 5;

/** The override fields RV web sends — only when staff ticked "allow it", never otherwise. */
export function overrideFields(allow: boolean, reason: string): PriceOverride {
  return allow ? { override: true, overrideReason: reason.trim() } : {};
}

// ── Approving a supplier's product (RV web Listings → ReviewBody) ──

export function fitmentLine(f: PartnerInventory['fitment'][number]): string {
  const years = f.yearFrom && f.yearTo ? `${f.yearFrom}–${f.yearTo}` : f.yearFrom ? `${f.yearFrom} on` : f.yearTo ? `up to ${f.yearTo}` : '';
  return [f.make, f.model, years].filter(Boolean).join(' ');
}

/** The supplier's spec facts worth showing customers, as product specifications (RV web's approve-new prefill). */
export function inventorySpecs(inv: PartnerInventory | undefined): { key: string; value: string }[] {
  if (!inv) return [];
  const out: { key: string; value: string }[] = [];
  if (inv.warrantyMonths) out.push({ key: 'Warranty', value: `${inv.warrantyMonths} month${inv.warrantyMonths === 1 ? '' : 's'}${inv.warrantyNote ? ` (${inv.warrantyNote})` : ''}` });
  if (inv.weightGrams) out.push({ key: 'Weight', value: inv.weightGrams >= 1000 ? `${(inv.weightGrams / 1000).toLocaleString('en-IN')} kg` : `${inv.weightGrams} g` });
  if (inv.lengthMm && inv.widthMm && inv.heightMm) out.push({ key: 'Size', value: `${inv.lengthMm} × ${inv.widthMm} × ${inv.heightMm} mm` });
  if (inv.fitment?.length) out.push({ key: 'Fits', value: inv.fitment.map(fitmentLine).join(', ').slice(0, 200) });
  return out;
}

/** The website product form, started from the supplier's words (RV web's initial form). */
export function productFormFrom(l: Pick<PartnerListing, 'title' | 'description' | 'brand' | 'partNumber' | 'specs' | 'inventory'>): PartnerProductForm {
  const specs = l.specs ?? [];
  return {
    name: l.title, description: l.description, shortDescription: '', categories: [], brand: l.brand, sku: l.partNumber,
    // The supplier's own specs, then warranty / weight / size / fits from their record (skipping a label they already wrote).
    specifications: [
      ...specs.map((s) => ({ key: s.label, value: s.value })),
      ...inventorySpecs(l.inventory).filter((x) => !specs.some((s) => s.label.toLowerCase() === x.key.toLowerCase())),
    ],
  };
}

/** What stops "Approve as new product" before sending ('' = fine) — RV web's formOk; the server checks again. */
export function productFormProblem(f: PartnerProductForm): string {
  if (f.name.trim().length < 3) return 'Product name: at least 3 characters.';
  if (f.description.trim().length < 10) return 'Description: at least 10 characters.';
  if (!f.categories.length) return 'Pick a category.';
  return '';
}

/** Tick / untick one supplier photo; kept in the supplier's order (the first ticked is the main photo). */
export const togglePhoto = (picked: number[], index: number): number[] =>
  (picked.includes(index) ? picked.filter((i) => i !== index) : [...picked, index].sort((a, b) => a - b));

/** POST …/approve-new — RV web's body. `rev` is the version of the listing that was on screen. */
export function approveNewBody(
  l: Pick<PartnerListing, 'rev'>, form: PartnerProductForm, price: number,
  o: { keepHidden: boolean; imageIndexes: number[]; drivesStock: boolean; allow: boolean; reason: string },
): ApproveNewInput {
  return { rev: l.rev, product: form, price, keepHidden: o.keepHidden, imageIndexes: o.imageIndexes, drivesStock: o.drivesStock, ...overrideFields(o.allow, o.reason) };
}

/** POST …/approve-link — RV web's body: `price` only when "also change the price" is ticked. */
export function approveLinkBody(
  l: Pick<PartnerListing, 'rev'>, productId: string, o: { newPrice: number | null; allow: boolean; reason: string },
): ApproveLinkInput {
  return { rev: l.rev, productId, setPrice: o.newPrice !== null, ...(o.newPrice !== null ? { price: o.newPrice } : {}), ...overrideFields(o.allow, o.reason) };
}

// ── Margin rules (RV web MarginRules → RuleEditor) ──

/** The server's basis points as the percent typed in the box: 3000 → "30", 2750 → "27.5". */
export const bpToPct = (bp: number): string => String(bp / 100);

/**
 * Why a rule cannot be saved ('' = fine): RV web's check (0–90%, lowest not above
 * the target) plus the shape the server takes (digits, at most two decimals).
 * The server checks again and its message is shown if it refuses.
 */
export function marginRuleProblem(targetPct: string, floorPct: string): string {
  const shape = /^\d{1,2}(\.\d{1,2})?$/;
  const t = targetPct.trim();
  const f = floorPct.trim();
  if (!shape.test(t) || !shape.test(f) || Number(t) > 90 || Number(f) > 90 || Number(f) > Number(t)) {
    return 'Use 0–90% (e.g. 30 or 27.5), and the lowest allowed cannot be above the target.';
  }
  return '';
}

/** Which parts of the Partner app an account has. Accounts made before roles existed are warehouse only. */
export const partnerRolesOf = (a: Pick<PartnerAccount, 'roles'>): PartnerRoles => ({
  warehouse: a.roles?.warehouse !== false, buyer: a.roles?.buyer === true,
});

// ── Making a login (RV web Accounts.tsx, AddLogin and CredentialsCard) ──

export type LoginDraft = Omit<CreateLoginInput, 'mode' | 'supplierId'>;

/** What still stops "Make login" ('' = fine), as on RV web. The server checks all of it again. */
export function loginProblem(mode: CreateLoginInput['mode'], supplierId: string | null, f: LoginDraft): string {
  if (mode === 'link' && !supplierId) return 'Choose the supplier.';
  if (f.companyName.trim().length < 2) return 'Enter the company name.';
  if (f.contactName.trim().length < 2) return 'Enter the contact person’s name.';
  if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return 'Enter a valid email. The supplier signs in with it.';
  if (f.phone.replace(/\D/g, '').length < 10) return 'Enter their 10-digit mobile number.';
  return '';
}

export function loginBody(mode: CreateLoginInput['mode'], supplierId: string | null, f: LoginDraft): CreateLoginInput {
  return {
    mode, companyName: f.companyName.trim(), contactName: f.contactName.trim(), email: f.email.trim(), phone: f.phone.trim(), city: f.city.trim(),
    ...(mode === 'link' && supplierId ? { supplierId } : {}),
  };
}

/** Fill what we already know about the supplier; anything typed stays. */
export const fillLogin = (f: LoginDraft, s: { name: string; contactPerson?: string; phone?: string; email?: string }): LoginDraft => ({
  ...f, companyName: f.companyName || s.name, contactName: f.contactName || s.contactPerson || '', phone: f.phone || s.phone || '', email: f.email || s.email || '',
});

/** The message staff send the supplier themselves (RV web's words; we send nothing). */
export const loginMessage = ({ account, credentials }: LoginCredentials): string => [
  `Hello ${account.companyName},`,
  'Your RV Partner app login:',
  `Email: ${credentials.email}`,
  `Temporary password: ${credentials.temporaryPassword}`,
  'Install "RV Partner", sign in, and choose your own password when asked.',
].join('\n');
