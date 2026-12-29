/**
 * The marketing forms on the phone — coupon, promo banner, festival theme —
 * as pure functions: the form's starting values, the checks, and the exact body
 * RV web sends (components/admin/CouponForm.tsx, admin/promo-banners/page.tsx
 * toPayload, admin/festival-theme/page.tsx save). Tested in tests/marketingForms.test.ts.
 *
 * RV web sends NO version / updatedAt on any of these, so neither does the phone.
 * Dates are picked in IST. A date the person did not touch goes back exactly as
 * the server sent it (never re-rounded to the minute).
 */
import type { Coupon, FestivalTheme, FestivalThemeBody, PromoBanner } from '../api/marketing';
import { formatWhen, isRealDate, istDate, istInstant } from './dates';
import { rupees } from './format';

// ── a date + time, in IST ────────────────────────────────────────────────────

export type When = { date: string; time: string };
export const NO_WHEN: When = { date: '', time: '' };
const IST_MS = 5.5 * 3600_000;
const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** An ISO instant → the IST date and time shown in the pickers. */
export function whenOf(iso: string | null | undefined): When {
  if (!iso || Number.isNaN(Date.parse(iso))) return NO_WHEN;
  return { date: istDate(new Date(iso)), time: new Date(Date.parse(iso) + IST_MS).toISOString().slice(11, 16) };
}

/**
 * The pickers → an ISO instant. null = no date. undefined = not a real date/time.
 * Untouched (same minute as the saved value) → the saved value itself.
 */
export function isoOfWhen(w: When, saved?: string | null): string | null | undefined {
  if (!w.date.trim()) return null;
  const time = w.time.trim() || '00:00';
  if (!isRealDate(w.date.trim()) || !isTime(time)) return undefined;
  if (saved) {
    const was = whenOf(saved);
    if (was.date === w.date.trim() && was.time === time) return saved;
  }
  return istInstant(w.date.trim(), time);
}

const BAD_DATE = 'Pick a real date and time.';
const END_FIRST = 'The end must be after the start.';

// ── coupon ───────────────────────────────────────────────────────────────────

export type CouponDraft = {
  code: string;
  description: string;
  type: Coupon['type'];
  value: string;
  maxDiscountAmount: string;
  visibility: Coupon['visibility'];
  minCartValue: string;
  maxCartValue: string;
  starts: When;
  expires: When;
  firstOrderOnly: boolean;
  usageLimit: string;
  usageLimitPerUser: string;
  isActive: boolean;
  /** Vehicle ids: only parts tagged for one of these get the discount. Empty = no vehicle limit. */
  vehicles: string[];
};

/** RV web EMPTY_COUPON. */
export const EMPTY_COUPON: CouponDraft = {
  code: '', description: '', type: 'percentage', value: '10', maxDiscountAmount: '', visibility: 'hidden',
  minCartValue: '', maxCartValue: '', starts: NO_WHEN, expires: NO_WHEN, firstOrderOnly: false,
  usageLimit: '', usageLimitPerUser: '', isActive: true, vehicles: [],
};

const str = (n: number | null | undefined) => (n != null ? String(n) : '');

/** RV web couponToForm. */
export function couponDraftOf(c: Coupon): CouponDraft {
  return {
    code: c.code || '', description: c.description || '', type: c.type || 'percentage',
    value: String(c.value ?? 0), maxDiscountAmount: str(c.maxDiscountAmount), visibility: c.visibility || 'hidden',
    minCartValue: c.minCartValue ? String(c.minCartValue) : '', maxCartValue: str(c.maxCartValue),
    starts: whenOf(c.startsAt), expires: whenOf(c.expiresAt), firstOrderOnly: !!c.firstOrderOnly,
    usageLimit: str(c.usageLimit), usageLimitPerUser: str(c.usageLimitPerUser), isActive: c.isActive !== false,
    vehicles: couponScope(c).vehicles,
  };
}

export type CouponScope = { categories: string[]; brandSlugs: string[]; products: string[]; vehicles: string[] };
type Ref = string | { _id?: string } | null | undefined;
const ids = (a: Ref[] | undefined): string[] => (a ?? []).map((x) => String((typeof x === 'object' && x ? x._id : x) ?? '')).filter(Boolean);

/**
 * The saved "only on…" limits, as ids. The phone edits the vehicles only, and the API
 * replaces `appliesTo` as a whole — leaving it out would widen a limited coupon
 * to the whole shop — so the other limits always go back exactly as saved.
 */
export function couponScope(c: Pick<Coupon, 'appliesTo'> | null | undefined): CouponScope {
  const a = c?.appliesTo;
  return { categories: ids(a?.categories), brandSlugs: (a?.brandSlugs ?? []).map(String), products: ids(a?.products), vehicles: ids(a?.vehicles) };
}
export const scopeCount = (s: CouponScope) => s.categories.length + s.brandSlugs.length + s.products.length + s.vehicles.length;

export type CouponBody = {
  code: string;
  description?: string;
  type: Coupon['type'];
  value: number;
  maxDiscountAmount: number | null;
  visibility: Coupon['visibility'];
  minCartValue: number;
  maxCartValue: number | null;
  startsAt: string | null;
  expiresAt: string | null;
  firstOrderOnly: boolean;
  usageLimit: number | null;
  usageLimitPerUser: number | null;
  isActive: boolean;
  appliesTo: CouponScope;
};

type Errors<K extends string> = Partial<Record<K, string>>;
export type CouponField = 'code' | 'value' | 'maxDiscountAmount' | 'minCartValue' | 'maxCartValue' | 'starts' | 'expires' | 'usageLimit' | 'usageLimitPerUser';

/** '' → null (no limit); a number ≥ 0 (whole when `whole`) → it; anything else → undefined. */
function optNum(raw: string, whole = false): number | null | undefined {
  const s = raw.trim().replace(/,/g, '');
  if (!s) return null;
  if (!(whole ? /^\d{1,9}$/ : /^\d{1,9}(\.\d{1,2})?$/).test(s)) return undefined;
  return Number(s);
}

/** The checks (the server's own rules) and RV web's payload. `saved` = the coupon being edited. */
export function couponBody(d: CouponDraft, saved?: Coupon | null): { errors: Errors<CouponField>; body: CouponBody | null } {
  const errors: Errors<CouponField> = {};
  const code = d.code.trim().toUpperCase();
  if (!code) errors.code = 'Type the coupon code.';
  else if (code.length > 40) errors.code = 'The code is too long (40 letters at most).';
  else if (!/^[A-Z0-9_-]+$/.test(code)) errors.code = 'Only letters, numbers, - and _ in a code.';

  const amount = (field: CouponField, raw: string, whole = false, wrong = 'Type an amount, or leave it empty.') => {
    const n = optNum(raw, whole);
    if (n === undefined) errors[field] = wrong;
    return n ?? null;
  };
  let value = 0;
  if (d.type !== 'free_shipping') {
    const n = optNum(d.value);
    if (n === null || n === undefined) errors.value = d.type === 'percentage' ? 'Type the percent off.' : 'Type the amount off.';
    else if (d.type === 'percentage' && n > 100) errors.value = 'A percent is between 0 and 100.';
    else value = n;
  }
  const maxDiscountAmount = d.type === 'percentage' ? amount('maxDiscountAmount', d.maxDiscountAmount) : null;
  const minCartValue = amount('minCartValue', d.minCartValue) ?? 0;
  const maxCartValue = amount('maxCartValue', d.maxCartValue);
  if (!errors.minCartValue && !errors.maxCartValue && maxCartValue !== null && maxCartValue < minCartValue) {
    errors.maxCartValue = 'The largest cart must not be smaller than the smallest.';
  }
  const usageLimit = amount('usageLimit', d.usageLimit, true, 'Type a whole number, or leave it empty.');
  const usageLimitPerUser = amount('usageLimitPerUser', d.usageLimitPerUser, true, 'Type a whole number, or leave it empty.');

  const startsAt = isoOfWhen(d.starts, saved?.startsAt);
  const expiresAt = isoOfWhen(d.expires, saved?.expiresAt);
  if (startsAt === undefined) errors.starts = BAD_DATE;
  if (expiresAt === undefined) errors.expires = BAD_DATE;
  if (startsAt && expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) errors.expires = END_FIRST;

  if (Object.keys(errors).length) return { errors, body: null };
  const description = d.description.trim();
  return {
    errors,
    body: {
      code,
      ...(description ? { description } : {}),
      type: d.type,
      value,
      maxDiscountAmount,
      visibility: d.visibility,
      minCartValue,
      maxCartValue,
      startsAt: startsAt ?? null,
      expiresAt: expiresAt ?? null,
      firstOrderOnly: d.firstOrderOnly,
      usageLimit,
      usageLimitPerUser,
      isActive: d.isActive,
      appliesTo: { ...couponScope(saved), vehicles: [...d.vehicles] },
    },
  };
}

/** What the coupon will do, in words — for the question before saving. Prints the values about to be sent. */
export function couponSummary(b: CouponBody): string {
  const gives = b.type === 'percentage'
    ? `${b.value}% off${b.maxDiscountAmount ? ` (at most ${rupees(b.maxDiscountAmount)})` : ''}`
    : b.type === 'fixed' ? `${rupees(b.value)} off` : 'free shipping';
  const parts = [
    `${b.code}: ${gives}`,
    b.minCartValue ? `on a cart of ${rupees(b.minCartValue)} or more` : 'on any cart',
    b.appliesTo.vehicles.length ? `only on parts for ${b.appliesTo.vehicles.length} chosen vehicle${b.appliesTo.vehicles.length === 1 ? '' : 's'}` : null,
    b.firstOrderOnly ? 'first order only' : null,
    b.visibility === 'public' ? 'shown to customers at checkout' : 'hidden (only for people who have the code)',
  ].filter(Boolean);
  return `${parts.join(', ')}. ${b.isActive ? 'It is ON: customers can use it at checkout as soon as it is saved (inside its dates).' : 'It is OFF: nobody can use it until it is switched on.'}`;
}

/** The saved coupon as the form would send it back untouched: what a change is compared with. */
const couponAsBody = (c: Coupon) => couponBody(couponDraftOf(c), c).body;

/**
 * Someone else changed the coupon since the form opened. RV web's save carries
 * the whole form and no version, so the phone reads the coupon again first.
 * How often it was used is not a change.
 */
export function couponMoved(loaded: Coupon, fresh: Coupon): boolean {
  const pick = (c: Coupon) => {
    const d = couponDraftOf(c);
    return JSON.stringify([{ ...d, vehicles: [...d.vehicles].sort() }, c.startsAt ?? null, c.expiresAt ?? null, couponScope(c)]);
  };
  return pick(loaded) !== pick(fresh);
}

/** Each changed value, from and to, for the question before saving. Empty = nothing changed. */
export function couponChanges(b: CouponBody, saved: Coupon, vehicleName: (id: string) => string = () => 'a vehicle'): string[] {
  const was = couponAsBody(saved);
  // An old coupon the checks would refuse cannot be compared value by value.
  if (!was) return ['the whole coupon'];
  const out: string[] = [];
  const say = (name: string, from: unknown, to: unknown, words: (v: never) => string) => {
    if (JSON.stringify(from) !== JSON.stringify(to)) out.push(`${name} from ${words(from as never)} to ${words(to as never)}`);
  };
  const TYPES = { percentage: 'percentage', fixed: 'fixed amount', free_shipping: 'free shipping' };
  const money = (none: string) => (v: number | null) => (v ? rupees(v) : none);
  const off = (x: CouponBody) => (x.type === 'percentage' ? `${x.value}%` : x.type === 'fixed' ? rupees(x.value) : 'free shipping');
  const when = (none: string) => (v: string | null) => (v ? formatWhen(v) : none);
  const yes = (v: boolean) => (v ? 'yes' : 'no');
  const cars = (v: string[]) => (v.length ? v.map(vehicleName).join(', ') : 'no vehicle limit');
  say('code', was.code, b.code, (v: string) => v);
  say('type', was.type, b.type, (v: Coupon['type']) => TYPES[v]);
  if (was.type !== b.type || was.value !== b.value) out.push(`discount from ${off(was)} to ${off(b)}`);
  say('max discount', was.maxDiscountAmount, b.maxDiscountAmount, money('no cap'));
  say('min cart value', was.minCartValue, b.minCartValue, money('none'));
  say('max cart value', was.maxCartValue, b.maxCartValue, money('no upper bound'));
  say('start', was.startsAt, b.startsAt, when('straight away'));
  say('end', was.expiresAt, b.expiresAt, when('no end date'));
  say('shown at checkout', was.visibility === 'public', b.visibility === 'public', yes);
  say('first order only', was.firstOrderOnly, b.firstOrderOnly, yes);
  say('total uses', was.usageLimit, b.usageLimit, (v: number | null) => (v === null ? 'unlimited' : String(v)));
  say('uses per customer', was.usageLimitPerUser, b.usageLimitPerUser, (v: number | null) => (v === null ? 'unlimited' : String(v)));
  say('active', was.isActive, b.isActive, yes);
  say('vehicles', [...was.appliesTo.vehicles].sort(), [...b.appliesTo.vehicles].sort(), cars);
  if ((was.description ?? '') !== (b.description ?? '')) out.push('description');
  return out;
}

// ── promo banner ─────────────────────────────────────────────────────────────

export const BANNER_SLOTS = ['desktop', 'tablet', 'mobile'] as const;
export type BannerSlot = (typeof BANNER_SLOTS)[number];
/** RV web components/layout/PromoBanner PROMO_SLOT_SPECS. */
export const BANNER_SLOT_SPECS: Record<BannerSlot, { label: string; width: number; height: number; ratio: number; shows: string }> = {
  desktop: { label: 'Desktop', width: 3840, height: 256, ratio: 15, shows: 'computers' },
  tablet: { label: 'Tablet', width: 2048, height: 256, ratio: 8, shows: 'tablets' },
  mobile: { label: 'Mobile', width: 1280, height: 320, ratio: 4, shows: 'phones' },
};
/** The width a chosen banner picture is sent at: the slot's, or the picture's own when it is smaller (never blown up). */
export const artworkSize = (wanted: number, own?: number | null) => (own && own > 0 ? Math.min(wanted, own) : wanted);
/** RV web SIZE_TOLERANCE: how far under the wanted width before saying so. */
export const BANNER_SIZE_TOLERANCE = 0.9;

export type SlotImage = { url: string; publicId: string | null; width: number | null; height: number | null };
const EMPTY_SLOT: SlotImage = { url: '', publicId: null, width: null, height: null };

export type BannerDraft = {
  title: string;
  alt: string;
  linkPath: string;
  isActive: boolean;
  starts: When;
  ends: When;
  priority: string;
  images: Record<BannerSlot, SlotImage>;
};

/** RV web EMPTY. */
export const EMPTY_BANNER: BannerDraft = {
  title: '', alt: '', linkPath: '/offers', isActive: false, starts: NO_WHEN, ends: NO_WHEN, priority: '0',
  images: { desktop: { ...EMPTY_SLOT }, tablet: { ...EMPTY_SLOT }, mobile: { ...EMPTY_SLOT } },
};

/** RV web toDraft. */
export function bannerDraftOf(b: PromoBanner): BannerDraft {
  return {
    title: b.title ?? '', alt: b.alt ?? '', linkPath: b.linkPath ?? '', isActive: b.isActive, starts: whenOf(b.startsAt), ends: whenOf(b.endsAt),
    priority: String(b.priority ?? 0),
    images: {
      desktop: { url: b.imageUrl || '', publicId: b.imagePublicId ?? null, width: b.imageWidth ?? null, height: b.imageHeight ?? null },
      tablet: { url: b.tabletImageUrl || '', publicId: b.tabletImagePublicId ?? null, width: b.tabletImageWidth ?? null, height: b.tabletImageHeight ?? null },
      mobile: { url: b.mobileImageUrl || '', publicId: b.mobileImagePublicId ?? null, width: b.mobileImageWidth ?? null, height: b.mobileImageHeight ?? null },
    },
  };
}

export type BannerBody = {
  title: string; alt: string; linkPath: string; isActive: boolean; priority: number; startsAt: string | null; endsAt: string | null;
  imageUrl: string | null; imagePublicId: string | null; imageWidth: number | null; imageHeight: number | null;
  tabletImageUrl: string | null; tabletImagePublicId: string | null; tabletImageWidth: number | null; tabletImageHeight: number | null;
  mobileImageUrl: string | null; mobileImagePublicId: string | null; mobileImageWidth: number | null; mobileImageHeight: number | null;
};
export type BannerField = 'title' | 'alt' | 'linkPath' | 'priority' | 'starts' | 'ends' | 'image';

/** The checks (the server's own rules) and RV web's toPayload. `saved` = the banner being edited. */
export function bannerBody(d: BannerDraft, saved?: PromoBanner | null): { errors: Errors<BannerField>; body: BannerBody | null } {
  const errors: Errors<BannerField> = {};
  if (!d.title.trim()) errors.title = 'Give the banner a name.';
  else if (d.title.trim().length > 120) errors.title = 'The name is too long (120 letters at most).';
  if (!d.alt.trim()) errors.alt = 'Alt text is needed: it is what a visitor gets when the picture cannot be seen.';
  else if (d.alt.trim().length > 200) errors.alt = 'The alt text is too long (200 letters at most).';
  const link = d.linkPath.trim();
  if (link && (!link.startsWith('/') || link.startsWith('//') || /\s/.test(link))) errors.linkPath = 'A path on our website, starting with "/", like /offers.';
  const p = d.priority.trim() || '0';
  if (!/^-?\d{1,4}$/.test(p) || Math.abs(Number(p)) > 1000) errors.priority = 'A whole number from -1000 to 1000.';
  if (!d.images.desktop.url) errors.image = 'Add the Desktop artwork — it is the one every banner needs.';
  const startsAt = isoOfWhen(d.starts, saved?.startsAt);
  const endsAt = isoOfWhen(d.ends, saved?.endsAt);
  if (startsAt === undefined) errors.starts = BAD_DATE;
  if (endsAt === undefined) errors.ends = BAD_DATE;
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) errors.ends = END_FIRST;
  if (Object.keys(errors).length) return { errors, body: null };
  const img = (s: BannerSlot) => d.images[s];
  return {
    errors,
    body: {
      title: d.title, alt: d.alt, linkPath: d.linkPath, isActive: d.isActive, priority: Number(p) || 0,
      startsAt: startsAt ?? null, endsAt: endsAt ?? null,
      imageUrl: img('desktop').url || null, imagePublicId: img('desktop').publicId, imageWidth: img('desktop').width, imageHeight: img('desktop').height,
      tabletImageUrl: img('tablet').url || null, tabletImagePublicId: img('tablet').publicId, tabletImageWidth: img('tablet').width, tabletImageHeight: img('tablet').height,
      mobileImageUrl: img('mobile').url || null, mobileImagePublicId: img('mobile').publicId, mobileImageWidth: img('mobile').width, mobileImageHeight: img('mobile').height,
    },
  };
}

/** RV web's "undersized" check: the stored width is known and well under what the slot wants. */
export function bannerUndersized(slot: BannerSlot, image: SlotImage): boolean {
  return image.width != null && image.width < BANNER_SLOT_SPECS[slot].width * BANNER_SIZE_TOLERANCE;
}

// ── festival theme ───────────────────────────────────────────────────────────

export const FESTIVAL_KEYS = ['diwali', 'blackfriday', 'christmas'] as const;

/** What each theme puts on the site (RV web THEME_HELP, shortened to the first sentence's facts). */
export const FESTIVAL_HELP: Record<string, string> = {
  diwali: 'Toran along the top, diya pointer and sparkles, gold "Diwali Deal" badges, lantern home page, fireworks when an order is confirmed.',
  blackfriday: 'Black-and-red neon look: moving "Black Friday" strip on top, big countdown, "Up to X% off" tag and red "Black Friday Deal" badges. Suggested dates: 23 Nov 00:00 to 30 Nov 23:59.',
  christmas: 'Christmas Drive look with the same offers as Black Friday: red "Christmas Drive Sale" strip, snowy hero, big countdown, festive colours, garland and snow on every page. Suggested dates: 1 Dec 00:00 to 31 Dec 23:59.',
};

export type FestivalDraft = { enabled: boolean; themeKey: string; starts: When; ends: When };

/** RV web `apply`. */
export function festivalDraftOf(t: FestivalTheme): FestivalDraft {
  return { enabled: t.enabled, themeKey: t.themeKey || 'diwali', starts: whenOf(t.startsAt), ends: whenOf(t.endsAt) };
}

/** RV web `save`: the end must be after the start; the body is the four fields. */
export function festivalBody(d: FestivalDraft, saved?: FestivalTheme | null): { error: string; body: FestivalThemeBody | null } {
  const startsAt = isoOfWhen(d.starts, saved?.startsAt);
  const endsAt = isoOfWhen(d.ends, saved?.endsAt);
  if (startsAt === undefined || endsAt === undefined) return { error: BAD_DATE, body: null };
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) return { error: END_FIRST, body: null };
  if (!(FESTIVAL_KEYS as readonly string[]).includes(d.themeKey)) return { error: 'Choose Diwali, Black Friday or Christmas.', body: null };
  return { error: '', body: { enabled: d.enabled, themeKey: d.themeKey, startsAt, endsAt } };
}

export function sameFestival(a: FestivalThemeBody, t: FestivalTheme): boolean {
  return a.enabled === t.enabled && a.themeKey === (t.themeKey || 'diwali') && a.startsAt === (t.startsAt ?? null) && a.endsAt === (t.endsAt ?? null);
}
