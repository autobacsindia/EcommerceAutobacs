/**
 * A campaign's discount tiers, its product tiers and its invited customers
 * (RV web admin/campaigns/[slug], ProductTierPanel, MemberRosterPanel), as pure
 * functions tested in tests/campaignTiers.test.ts. The PUT replaces a ladder as
 * a whole, so every tier goes back with every field it had (its saved search
 * words, its upper cart limit), only the typed boxes changed. The server keeps
 * the real rules: a falling ladder, or a tier removed while products use it.
 * No discount is worked out here.
 */
import type {
  CampaignDetail, CampaignMember, CampaignProductTier, CampaignTier, MemberStatus, TierPreview,
} from '../api/marketingOffers';
import { formatWhen } from './dates';
import { rupees } from './format';
import { campaignDraftOf, istDayOf, type CampaignPatch } from './marketingOffers';

export type TierDraft = { key: string; label: string; percent: string; from: string; max: string; isDefault: boolean };
type Kind = 'cart' | 'product';
type AnyTier = CampaignTier & CampaignProductTier;
const keyOf = (t: AnyTier, kind: Kind) => (kind === 'cart' ? t.id : t.code);

export const ladderOf = (c: Pick<CampaignDetail, 'tiers' | 'productTiers'>, kind: Kind) => ((kind === 'cart' ? c.tiers : c.productTiers) ?? []) as AnyTier[];

export function tierDraftsOf(c: CampaignDetail, kind: Kind): TierDraft[] {
  return ladderOf(c, kind).map((t) => ({
    key: keyOf(t, kind), label: t.label ?? '', percent: String(t.percent), from: t.minCartValue != null ? String(t.minCartValue) : '0',
    max: t.maxDiscount != null ? String(t.maxDiscount) : '', isDefault: !!t.isDefault,
  }));
}

/** RV web's "Add a tier", with a code nothing else uses. */
export function newTier(rows: TierDraft[], kind: Kind): TierDraft {
  let n = rows.length + 1;
  while (rows.some((r) => r.key === `tier${n}`)) n += 1;
  return { key: `tier${n}`, label: '', percent: kind === 'cart' ? '10' : '5', from: '0', max: '', isDefault: false };
}

const amount = (s: string): number | undefined => {
  const t = s.trim().replace(/,/g, '');
  return /^\d{1,9}(\.\d{1,2})?$/.test(t) ? Number(t) : undefined;
};

export type TierErrors = Record<string, { label?: string; percent?: string; from?: string; max?: string }>;

/** The PUT body (null = nothing changed, or a mistake) and each change from and to. */
export function tiersSave(c: CampaignDetail, rows: TierDraft[], kind: Kind): { patch: Partial<CampaignDetail> | null; errors: TierErrors; error: string; changes: string[] } {
  const saved = ladderOf(c, kind);
  const errors: TierErrors = {};
  const mark = (key: string, e: TierErrors[string]) => { errors[key] = { ...errors[key], ...e }; };
  const changes: string[] = [];
  const next = rows.map((r) => {
    const was = saved.find((t) => keyOf(t, kind) === r.key);
    const percent = amount(r.percent);
    if (percent === undefined || percent > 100 || (kind === 'cart' && percent <= 0)) mark(r.key, { percent: kind === 'cart' ? 'More than 0 and at most 100.' : 'From 0 to 100.' });
    if (r.label.trim().length > 60) mark(r.key, { label: 'At most 60 characters.' });
    const name = was?.label || was && r.key || r.label.trim() || r.key;
    const label = r.label.trim();
    const out = { ...(was ?? (kind === 'cart' ? { id: r.key } : { code: r.key })), percent } as AnyTier;
    if (label !== (was?.label ?? '')) out.label = label;
    if (kind === 'cart') {
      const from = amount(r.from);
      const max = r.max.trim() ? amount(r.max) : null;
      if (from === undefined) mark(r.key, { from: 'Type an amount in rupees.' });
      if (max === undefined) mark(r.key, { max: 'Type an amount, or leave it empty.' });
      if (!was || from !== was.minCartValue) out.minCartValue = from as number;
      if (!was || max !== (was.maxDiscount ?? null)) out.maxDiscount = max as number | null;
    } else if (r.isDefault !== !!was?.isDefault) out.isDefault = r.isDefault;
    if (errors[r.key]) return out;
    const cap = (n: number | null | undefined) => (n != null ? rupees(n) : 'no limit');
    if (!was) {
      changes.push(`new tier ${label || r.key}: ${percent}% off${kind === 'cart' ? ` from a cart of ${rupees(out.minCartValue)}, at most ${cap(out.maxDiscount)}` : ''}${out.isDefault ? ', for everything else' : ''}`);
    } else {
      if (percent !== was.percent) changes.push(`${name} from ${was.percent}% to ${percent}%`);
      if (kind === 'cart' && out.minCartValue !== was.minCartValue) changes.push(`${name} cart value from ${rupees(was.minCartValue)} to ${rupees(out.minCartValue)}`);
      if (kind === 'cart' && (out.maxDiscount ?? null) !== (was.maxDiscount ?? null)) changes.push(`${name} most it can save from ${cap(was.maxDiscount)} to ${cap(out.maxDiscount)}`);
      if (label !== (was.label ?? '')) changes.push(`${name} renamed to ${label || r.key}`);
      if (kind === 'product' && r.isDefault && !was.isDefault) changes.push(`“everything else” is now ${name} (${percent}%)`);
    }
    return out;
  });
  for (const t of saved) if (!rows.some((r) => r.key === keyOf(t, kind))) changes.push(`${t.label || keyOf(t, kind)} (${t.percent}%) removed`);
  let error = '';
  if (!rows.length) error = 'At least one tier is needed.';
  else if (kind === 'product' && rows.filter((r) => r.isDefault).length !== 1) error = 'Exactly one tier must be “everything else”, or products in no tier earn nothing.';
  else if (Object.keys(errors).length) error = 'Fix the marked fields to save.';
  if (error || !changes.length) return { patch: null, errors, error, changes };
  return { patch: kind === 'cart' ? { tiers: next } : { productTiers: next }, errors, error, changes };
}

const ladders = (c: CampaignDetail) => JSON.stringify([c.tiers ?? [], c.productTiers ?? [], c.resolution]);
/** Someone changed a tier since this copy was read. The PUT has no version guard, so it is read again before saving. */
export const laddersMoved = (loaded: CampaignDetail, fresh: CampaignDetail) => ladders(loaded) !== ladders(fresh);
export const settingsMoved = (loaded: CampaignDetail, fresh: CampaignDetail) => JSON.stringify(campaignDraftOf(loaded)) !== JSON.stringify(campaignDraftOf(fresh));

/** The limits, dates and switches being saved, from and to. */
export function settingsChanges(c: CampaignDetail, p: CampaignPatch): string[] {
  const out: string[] = [];
  const num = (v: number | null | undefined, none: string, words: (n: number) => string) => (v == null ? none : words(v));
  if ('maxDiscountPerOrder' in p) out.push(`most an order can save from ${num(c.maxDiscountPerOrder, 'no ceiling', rupees)} to ${num(p.maxDiscountPerOrder, 'no ceiling', rupees)}`);
  if ('maxRedemptions' in p) out.push(`maximum redemptions from ${num(c.maxRedemptions, 'no cap', String)} to ${num(p.maxRedemptions, 'no cap', String)}`);
  if ('startsAt' in p) out.push(`start from ${istDayOf(c.startsAt) || 'no date'} to ${istDayOf(p.startsAt) || 'no date'}`);
  if ('endsAt' in p) out.push(`end from ${istDayOf(c.endsAt) || 'no date'} to ${istDayOf(p.endsAt) || 'no date'}`);
  const who = (a: string) => (a === 'list' ? 'invited only' : 'everyone');
  if (p.audience) out.push(`who qualifies from ${who(c.audience)} to ${who(p.audience)}`);
  const onOff = (v: boolean) => (v ? 'on' : 'off');
  if (p.requireVerifiedEmail !== undefined) out.push(`confirmed email needed: ${onOff(p.requireVerifiedEmail)}`);
  if (p.requireActivation !== undefined) out.push(`activation needed: ${onOff(p.requireActivation)}`);
  if (p.allowKarmaStacking !== undefined) out.push(`karma points on top: ${onOff(p.allowKarmaStacking)}`);
  return out;
}

// ── which products are in a product tier ─────────────────────────────────────

export const tierName = (tiers: CampaignProductTier[], code: string | null) => tiers.find((t) => t.code === code)?.label || code || 'default';

/** RV web's line above the matches. */
export function previewLine(p: TierPreview): string {
  return [
    `${p.matched} products match “${p.query}”: ${(p.ratio * 100).toFixed(1)}% of ${p.catalogueTotal} active products.`,
    p.onSaleCount > 0 ? `${p.onSaleCount} already on offer, so those get 2% instead.` : '',
    p.movedByOverlap > 0 ? `${p.movedByOverlap} already sit in a lower tier and will stay there.` : '',
  ].filter(Boolean).join(' ');
}

/** Where the chosen products are now and where they go; the server decided each result. */
export function assignQuestion(p: TierPreview, chosen: string[], tiers: CampaignProductTier[]): string {
  const to = tiers.find((t) => t.code === p.tierCode);
  const rows = p.products.filter((x) => chosen.includes(x.id));
  const now = new Map<string, number>();
  for (const r of rows) { const n = r.currentTier ? tierName(tiers, r.currentTier) : 'no tier'; now.set(n, (now.get(n) ?? 0) + 1); }
  const stay = rows.filter((r) => r.resultingTier !== p.tierCode).length;
  return `Put ${rows.length} product${rows.length === 1 ? '' : 's'} in ${tierName(tiers, p.tierCode)} (${to?.percent ?? 0}% off)? Now: ${[...now].map(([n, k]) => `${n} (${k})`).join(', ')}.${
    stay ? ` ${stay} will stay in a lower tier.` : ''}${p.requiresConfirmation && p.warning ? ` ${p.warning}` : ''}`;
}

// ── invited customers ────────────────────────────────────────────────────────

export const MEMBER_STATUS: Record<MemberStatus, { label: string; tone: 'grey' | 'info' | 'ok'; help: string }> = {
  invited: { label: 'Not signed in', tone: 'grey', help: 'On the list, has not signed in yet' },
  claimed: { label: 'Signed in', tone: 'info', help: 'Signed in and saw the offer, has not bought yet' },
  redeemed: { label: 'Used it', tone: 'ok', help: 'Used the offer on an order' },
};
export const MAX_IMPORT = 5000;

/** RV web's import box: "email" or "Name,email" on each line. A line with no email is skipped, and counted here. */
export function membersOf(text: string): { members: { email: string; name: string | null }[]; skipped: string[] } {
  const members: { email: string; name: string | null }[] = [];
  const skipped: string[] = [];
  for (const line of text.split('\n')) {
    const parts = line.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) continue;
    const email = parts.find((p) => p.includes('@'));
    if (email) members.push({ email, name: parts.find((p) => p !== email) ?? null });
    else skipped.push(line.trim());
  }
  return { members, skipped };
}

const cell = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;
/** RV web's CSV, column for column. The mark at the start makes Excel read names in other scripts. */
export function membersCsv(rows: CampaignMember[]): string {
  const when = (s: string | null) => (s ? formatWhen(s) : '');
  return `\uFEFF${[
    'Name,Email,Phone,Delivery Address,Pincode,State,Status,Signed in at,Used it at,Saved (₹),Note',
    ...rows.map((m) => [
      m.name, m.email, m.phone, m.address, m.pincode, m.state, MEMBER_STATUS[m.status]?.label ?? m.status, when(m.claimedAt), when(m.redeemedAt), m.discountRupees || 0, m.reviewNote,
    ].map(cell).join(',')),
  ].join('\n')}`;
}

/** Every page of the list, one after another (at most 500 pages, as RV web). */
export async function allMembers(page: (cursor: string | null) => Promise<{ members: CampaignMember[]; nextCursor: string | null }>): Promise<CampaignMember[]> {
  const all: CampaignMember[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 500; i += 1) {
    const p: { members: CampaignMember[]; nextCursor: string | null } = await page(cursor);
    all.push(...p.members);
    cursor = p.nextCursor;
    if (!cursor) return all;
  }
  throw new Error('The list is too long to share from the phone.');
}
