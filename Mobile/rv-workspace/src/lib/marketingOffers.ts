/**
 * Marketing offers on the phone — Instagram auto-DM, Campaigns and Spin to win
 * (RV web: /team/marketing/instagram-autodm, /campaigns, /spin). The words the
 * web pages print and the bodies their forms send, as pure functions, tested.
 *
 * Every figure that is money (a discount, a prize, the odds, what a cart saves)
 * is the server's. These helpers only turn typed text into the exact body the
 * web form sends, and say no where the web form says no; the server checks again.
 */
import type {
  CampaignRow, CampaignStatus, CampaignDetail, IgLogStatus, IgRule, IgRuleBody, PrizeKind, SpinCampaign, SpinCampaignBody,
  SpinPrize, SpinPrizeBody, SpinStatus,
} from '../api/marketingOffers';
import { isoOfWhen, whenOf, type When } from './marketingForms';

// ── Instagram auto-DM ────────────────────────────────────────────────────────

/** Instagram's limit for one DM: the message and the link together. */
export const DM_MAX_CHARS = 1000;

/** RV web `dmLength`: the message, then a blank line and the link. */
export const dmLength = (message: string, link: string) => message.trim().length + (link.trim() ? link.trim().length + 2 : 0);

export const IG_LOG_LABEL: Record<IgLogStatus, string> = {
  sent: 'Sent', failed: 'Failed', skipped: 'Not sent', retrying: 'Trying again', sending: 'Sending',
};
export const IG_LOG_TONE: Record<IgLogStatus, 'ok' | 'bad' | 'warn' | 'info' | 'grey'> = {
  sent: 'ok', failed: 'bad', skipped: 'warn', retrying: 'info', sending: 'grey',
};
/** The filter chips, in RV web's order ('' = all). */
export const IG_LOG_FILTERS: (IgLogStatus | '')[] = ['', 'sent', 'failed', 'skipped', 'retrying'];

export type IgRuleDraft = { name: string; keywords: string; matchMode: 'exact' | 'contains'; allPosts: boolean; mediaIds: string[]; message: string; link: string };
export const EMPTY_IG_RULE: IgRuleDraft = { name: '', keywords: '', matchMode: 'contains', allPosts: true, mediaIds: [], message: '', link: '' };

export function igDraftOf(r: IgRule): IgRuleDraft {
  return { name: r.name, keywords: r.keywords.join(', '), matchMode: r.matchMode, allPosts: r.mediaIds.length === 0, mediaIds: [...r.mediaIds], message: r.message, link: r.link };
}

/**
 * The body RV web's rule form sends (keywords as the typed comma list — the
 * server splits, cleans and de-duplicates them). The web form blocks on the
 * required fields and the 1000-character limit; so does this.
 */
export function igRuleBody(d: IgRuleDraft): { body: IgRuleBody | null; errors: Partial<Record<'name' | 'keywords' | 'message' | 'link' | 'posts', string>> } {
  const errors: Partial<Record<'name' | 'keywords' | 'message' | 'link' | 'posts', string>> = {};
  if (!d.name.trim()) errors.name = 'Give the rule a name.';
  else if (d.name.trim().length > 80) errors.name = 'At most 80 characters.';
  if (!d.keywords.split(',').some((k) => k.trim())) errors.keywords = 'Add at least one keyword.';
  if (!d.message.trim()) errors.message = 'Write the message to send.';
  if (d.link.trim() && !/^https:\/\/\S+$/i.test(d.link.trim())) errors.link = 'A full web address starting with https://';
  if (dmLength(d.message, d.link) > DM_MAX_CHARS) errors.message = `The message and link together can be at most ${DM_MAX_CHARS} characters.`;
  if (!d.allPosts && d.mediaIds.length === 0) errors.posts = 'Tick at least one post, or choose All posts and reels.';
  if (Object.keys(errors).length) return { body: null, errors };
  return { body: { name: d.name, keywords: d.keywords, matchMode: d.matchMode, mediaIds: d.allPosts ? [] : d.mediaIds, message: d.message, link: d.link }, errors };
}

/** "Comment contains “price” or “rate” · all posts and reels" */
export function igRuleLine(r: Pick<IgRule, 'matchMode' | 'keywords' | 'mediaIds'>): string {
  const kws = r.keywords.map((k) => `“${k}”`).join(' or ');
  const posts = r.mediaIds.length ? `${r.mediaIds.length} chosen post${r.mediaIds.length === 1 ? '' : 's'}` : 'all posts and reels';
  return `${r.matchMode === 'exact' ? 'Comment is exactly' : 'Comment contains'} ${kws} · ${posts}`;
}

/** RV web SetupBanner: what is missing on the server, in words. */
export function igMissing(s: { hasAppSecret: boolean; hasVerifyToken: boolean; hasUserId: boolean; hasAccessToken: boolean }): string[] {
  return [
    !s.hasAppSecret && 'app secret',
    !s.hasVerifyToken && 'verify token',
    !s.hasUserId && 'Instagram account id',
    !s.hasAccessToken && 'access token',
  ].filter((x): x is string => Boolean(x));
}

// ── Campaigns ────────────────────────────────────────────────────────────────

export const CAMPAIGN_STATUS: Record<CampaignStatus, { label: string; tone: 'ok' | 'grey' | 'bad' }> = {
  live: { label: 'Live', tone: 'ok' }, draft: { label: 'Draft', tone: 'grey' }, off: { label: 'Off', tone: 'bad' },
};

/** RV web campaigns list: the redemption cap, from the server's counters. */
export function campaignCap(c: Pick<CampaignRow, 'maxRedemptions' | 'redeemedCount'>): 'reached' | 'near' | null {
  if (c.maxRedemptions == null) return null;
  if (c.redeemedCount >= c.maxRedemptions) return 'reached';
  if (c.redeemedCount >= c.maxRedemptions * 0.8) return 'near';
  return null;
}

/** Which ladder prices this campaign — derived exactly as RV web and pricingService do. */
export const isProductMode = (c: Pick<CampaignDetail, 'productTiers'>) => (c.productTiers ?? []).length > 0;

/** The part of RV web's campaign editor the phone edits: limits, dates, audience and the three switches. */
export type CampaignDraft = {
  maxDiscountPerOrder: string;
  maxRedemptions: string;
  startsOn: string;
  endsOn: string;
  audience: 'list' | 'everyone';
  requireVerifiedEmail: boolean;
  requireActivation: boolean;
  allowKarmaStacking: boolean;
};
export type CampaignPatch = Partial<Pick<CampaignDetail, 'maxDiscountPerOrder' | 'maxRedemptions' | 'startsAt' | 'endsAt' | 'audience' | 'requireVerifiedEmail' | 'requireActivation' | 'allowKarmaStacking'>>;

const IST_MS = 5.5 * 3600_000;
/** An instant → its IST calendar day, 'YYYY-MM-DD' (RV web toISTDateInput). */
export function istDayOf(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : new Date(t + IST_MS).toISOString().slice(0, 10);
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** RV web istStartOfDayISO / istEndOfDayISO. */
export const istStartOfDay = (ymd: string) => new Date(`${ymd}T00:00:00.000+05:30`).toISOString();
export const istEndOfDay = (ymd: string) => new Date(`${ymd}T23:59:59.999+05:30`).toISOString();

export function campaignDraftOf(c: CampaignDetail): CampaignDraft {
  return {
    maxDiscountPerOrder: c.maxDiscountPerOrder != null ? String(c.maxDiscountPerOrder) : '',
    maxRedemptions: c.maxRedemptions != null ? String(c.maxRedemptions) : '',
    startsOn: istDayOf(c.startsAt),
    endsOn: istDayOf(c.endsAt),
    audience: c.audience,
    requireVerifiedEmail: c.requireVerifiedEmail ?? true,
    requireActivation: c.requireActivation ?? false,
    allowKarmaStacking: c.allowKarmaStacking ?? false,
  };
}

const wholeOrNull = (s: string): number | null | undefined => {
  const t = s.trim();
  if (!t) return null;
  if (!/^\d+$/.test(t)) return undefined;
  return Number(t);
};

/**
 * Only what changed, the way RV web saves its draft (a partial PUT). The server
 * runs the real guards — a falling tier ladder, an open campaign with no cap.
 */
export function campaignPatch(saved: CampaignDetail, d: CampaignDraft): { patch: CampaignPatch | null; errors: Partial<Record<keyof CampaignDraft, string>> } {
  const errors: Partial<Record<keyof CampaignDraft, string>> = {};
  const maxDiscountPerOrder = wholeOrNull(d.maxDiscountPerOrder);
  const maxRedemptions = wholeOrNull(d.maxRedemptions);
  if (maxDiscountPerOrder === undefined) errors.maxDiscountPerOrder = 'Whole rupees, or leave it empty.';
  if (maxRedemptions === undefined) errors.maxRedemptions = 'A whole number, or leave it empty.';
  if (d.startsOn && !DAY.test(d.startsOn)) errors.startsOn = 'Pick a real date.';
  if (d.endsOn && !DAY.test(d.endsOn)) errors.endsOn = 'Pick a real date.';
  if (!errors.startsOn && !errors.endsOn && d.startsOn && d.endsOn && d.endsOn < d.startsOn) errors.endsOn = 'The end must be on or after the start.';
  if (Object.keys(errors).length) return { patch: null, errors };

  const was = campaignDraftOf(saved);
  const patch: CampaignPatch = {};
  if (d.maxDiscountPerOrder.trim() !== was.maxDiscountPerOrder) patch.maxDiscountPerOrder = maxDiscountPerOrder ?? null;
  if (d.maxRedemptions.trim() !== was.maxRedemptions) patch.maxRedemptions = maxRedemptions ?? null;
  if (d.startsOn !== was.startsOn) patch.startsAt = d.startsOn ? istStartOfDay(d.startsOn) : null;
  if (d.endsOn !== was.endsOn) patch.endsAt = d.endsOn ? istEndOfDay(d.endsOn) : null;
  if (d.audience !== was.audience) patch.audience = d.audience;
  if (d.requireVerifiedEmail !== was.requireVerifiedEmail) patch.requireVerifiedEmail = d.requireVerifiedEmail;
  if (d.requireActivation !== was.requireActivation) patch.requireActivation = d.requireActivation;
  if (d.allowKarmaStacking !== was.allowKarmaStacking) patch.allowKarmaStacking = d.allowKarmaStacking;
  return { patch: Object.keys(patch).length ? patch : null, errors };
}

/** RV web SimulatorPanel: the typed cart values, as numbers (the server takes at most 25). */
export function cartValuesOf(text: string): number[] {
  return text.split(',').map((s) => s.trim()).filter(Boolean).map(Number).filter((n) => Number.isFinite(n) && n >= 0).slice(0, 25);
}

// ── Spin to win ──────────────────────────────────────────────────────────────

export const SPIN_STATUS: Record<SpinStatus, { label: string; hint: string; tone: 'ok' | 'grey' | 'bad' }> = {
  live: { label: 'Live', hint: 'Running — customers are spinning', tone: 'ok' },
  draft: { label: 'Draft', hint: 'Being set up. Does nothing yet.', tone: 'grey' },
  off: { label: 'Off', hint: 'Switched off. No wheel appears.', tone: 'bad' },
};

export const PRIZE_KIND: Record<PrizeKind, string> = { goodie: 'Physical goodie', coupon: 'Discount coupon', karma: 'Karma points' };

/** RV web's "spins per customer" choices. */
export const SPINS_PER_CUSTOMER: { value: string; label: string }[] = [
  { value: '1', label: '1' }, { value: '2', label: '2' }, { value: '3', label: '3' }, { value: 'null', label: 'Unlimited' },
];

export type SpinDraft = {
  slug: string;
  name: string;
  starts: When;
  ends: When;
  goodieWinRatePercent: string;
  segmentCount: string;
  maxSpins: string; // '1' | '2' | '3' | 'null'
  minOrderRupees: string;
  reviewCtaUrl: string;
  terms: string;
};

/** A new campaign as RV web starts it: now → in 30 days, 20%, 8 slices, 1 spin. */
export function emptySpinDraft(now: number = Date.now()): SpinDraft {
  return {
    slug: '', name: '', starts: whenOf(new Date(now).toISOString()), ends: whenOf(new Date(now + 30 * 86400_000).toISOString()),
    goodieWinRatePercent: '20', segmentCount: '8', maxSpins: '1', minOrderRupees: '0', reviewCtaUrl: '', terms: '',
  };
}

export function spinDraftOf(c: SpinCampaign): SpinDraft {
  return {
    slug: c.slug, name: c.name ?? '', starts: whenOf(c.startsAt), ends: whenOf(c.endsAt),
    goodieWinRatePercent: String(c.goodieWinRatePercent ?? 20), segmentCount: String(c.segmentCount ?? 8),
    maxSpins: c.maxSpinsPerUserPerCampaign == null ? 'null' : String(c.maxSpinsPerUserPerCampaign),
    minOrderRupees: String((c.minOrderValuePaise || 0) / 100), reviewCtaUrl: c.reviewCta?.url ?? '', terms: c.terms ?? '',
  };
}

type SpinErrors = Partial<Record<keyof SpinDraft, string>>;
const intIn = (s: string, min: number, max: number) => /^\d+$/.test(s.trim()) && Number(s) >= min && Number(s) <= max;
/** Rupees typed → paise on the wire (RV web: Math.round(rupees * 100)). */
export function paiseOf(rupees: string): number | undefined {
  const t = rupees.trim();
  if (!t) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return undefined;
  return Math.round(Number(t) * 100);
}

function spinCommon(d: SpinDraft, errors: SpinErrors) {
  if (!d.name.trim()) errors.name = 'The campaign needs a name.';
  const startsAt = isoOfWhen(d.starts);
  const endsAt = isoOfWhen(d.ends);
  if (!startsAt) errors.starts = 'Pick when it starts.';
  if (!endsAt) errors.ends = 'Pick when it ends.';
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) errors.ends = 'The campaign must end after it starts.';
  if (!intIn(d.goodieWinRatePercent, 1, 100)) errors.goodieWinRatePercent = 'A whole number from 1 to 100.';
  if (!intIn(d.segmentCount, 6, 12)) errors.segmentCount = 'From 6 to 12 slices.';
  const minOrderValuePaise = paiseOf(d.minOrderRupees);
  if (minOrderValuePaise === undefined) errors.minOrderRupees = 'Rupees, like 1500.';
  if (d.terms.length > 5000) errors.terms = 'At most 5000 characters.';
  return {
    name: d.name.trim(),
    startsAt: startsAt as string,
    endsAt: endsAt as string,
    goodieWinRatePercent: Number(d.goodieWinRatePercent),
    segmentCount: Number(d.segmentCount),
    maxSpinsPerUserPerCampaign: d.maxSpins === 'null' ? null : Number(d.maxSpins),
    minOrderValuePaise: minOrderValuePaise ?? 0,
    terms: d.terms.trim() || null,
  };
}

/** RV web "Create as draft" body. A campaign is always born a draft (the server says so too). */
export function spinCreateBody(d: SpinDraft): { body: SpinCampaignBody | null; errors: SpinErrors } {
  const errors: SpinErrors = {};
  const slug = d.slug.trim();
  if (!slug) errors.slug = 'A short web name, like diwali-2026.';
  else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80) errors.slug = 'Small letters, numbers and dashes only.';
  const url = d.reviewCtaUrl.trim();
  if (url && !/^https:\/\/\S+$/i.test(url)) errors.reviewCtaUrl = 'A full web address starting with https://';
  const common = spinCommon(d, errors);
  if (Object.keys(errors).length) return { body: null, errors };
  return {
    body: { slug, ...common, reviewCta: { enabled: true, headline: 'Loved your order?', url: url || null } },
    errors,
  };
}

/** RV web "Save settings" body — the same fields, no slug, no review link. */
export function spinSettingsBody(d: SpinDraft): { body: SpinCampaignBody | null; errors: SpinErrors } {
  const errors: SpinErrors = {};
  const common = spinCommon(d, errors);
  if (Object.keys(errors).length) return { body: null, errors };
  return { body: common, errors };
}

export type PrizeDraft = {
  name: string; shortLabel: string; sku: string; kind: PrizeKind;
  stockTotal: string; minOrderRupees: string; maxWinsPerDay: string; isFloorPrize: boolean;
  couponType: 'percentage' | 'fixed' | 'free_shipping'; couponValue: string; couponValidDays: string; couponMinCartValue: string;
  karmaPoints: string; imageUrl: string | null;
};

/** RV web emptyPrize (and its "Set up the guaranteed prize" variant). */
export function emptyPrize(floor = false): PrizeDraft {
  return {
    name: '', shortLabel: '', sku: '', kind: floor ? 'coupon' : 'goodie', stockTotal: floor ? '' : '10', minOrderRupees: '0', maxWinsPerDay: '',
    isFloorPrize: floor, couponType: 'fixed', couponValue: '200', couponValidDays: '30', couponMinCartValue: '0', karmaPoints: '0', imageUrl: null,
  };
}

export function prizeDraftOf(p: SpinPrize): PrizeDraft {
  return {
    name: p.name, shortLabel: p.shortLabel ?? '', sku: p.sku ?? '', kind: p.kind,
    stockTotal: p.stockTotal != null ? String(p.stockTotal) : '', minOrderRupees: String((p.minOrderValuePaise || 0) / 100),
    maxWinsPerDay: p.maxWinsPerDay != null ? String(p.maxWinsPerDay) : '', isFloorPrize: p.isFloorPrize,
    couponType: p.couponType ?? 'fixed', couponValue: String(p.couponValue ?? 0), couponValidDays: String(p.couponValidDays ?? 30),
    couponMinCartValue: String(p.couponMinCartValue ?? 0), karmaPoints: String(p.karmaPoints ?? 0), imageUrl: p.imageUrl ?? null,
  };
}

type PrizeErrors = Partial<Record<keyof PrizeDraft, string>>;

/**
 * RV web addPrize / updatePrizeFields bodies. Edit (`editing` = the saved prize)
 * never sends the type or the guaranteed flag (both locked on RV web), and the
 * guaranteed prize never sends stock — it is unlimited by definition. Stock may
 * not go below what was already given away (the server refuses it too).
 */
export function prizeBody(d: PrizeDraft, editing: SpinPrize | null): { body: SpinPrizeBody | null; errors: PrizeErrors } {
  const errors: PrizeErrors = {};
  if (!d.name.trim()) errors.name = 'Give the prize a name.';
  if (d.shortLabel.trim().length > 24) errors.shortLabel = 'At most 24 characters.';
  let stockTotal: number | null = null;
  if (!d.isFloorPrize) {
    if (!/^\d+$/.test(d.stockTotal.trim())) errors.stockTotal = 'Enter how many of this goodie you have. Only the guaranteed prize can be unlimited.';
    else {
      stockTotal = Number(d.stockTotal);
      if (editing && stockTotal < editing.stockAwarded) errors.stockTotal = `Cannot go below ${editing.stockAwarded} — that many were already given.`;
    }
  }
  const minOrderValuePaise = paiseOf(d.minOrderRupees);
  if (minOrderValuePaise === undefined) errors.minOrderRupees = 'Rupees, like 5000.';
  let maxWinsPerDay: number | null = null;
  if (d.maxWinsPerDay.trim()) {
    if (!intIn(d.maxWinsPerDay, 1, 1_000_000)) errors.maxWinsPerDay = 'A whole number of 1 or more, or leave it empty.';
    else maxWinsPerDay = Number(d.maxWinsPerDay);
  }
  const coupon = d.kind === 'coupon';
  if (coupon) {
    if (d.couponType !== 'free_shipping' && !(/^\d+(\.\d+)?$/.test(d.couponValue.trim()) && Number(d.couponValue) >= 1)) errors.couponValue = 'How much off — 1 or more.';
    if (d.couponType === 'percentage' && Number(d.couponValue) > 100) errors.couponValue = 'At most 100%.';
    if (!intIn(d.couponValidDays, 1, 365)) errors.couponValidDays = 'From 1 to 365 days.';
    if (!/^\d+(\.\d+)?$/.test(d.couponMinCartValue.trim() || '0')) errors.couponMinCartValue = 'Rupees, like 2000.';
  }
  if (d.kind === 'karma' && !/^\d+$/.test(d.karmaPoints.trim())) errors.karmaPoints = 'A whole number of points.';
  if (Object.keys(errors).length) return { body: null, errors };

  const couponFields = coupon ? {
    couponType: d.couponType, couponValue: Number(d.couponValue), couponValidDays: Number(d.couponValidDays), couponMinCartValue: Number(d.couponMinCartValue || 0),
  } : {};
  const shared = {
    name: d.name.trim(),
    shortLabel: d.shortLabel.trim() || null,
    sku: d.kind === 'goodie' ? d.sku.trim() : null,
    minOrderValuePaise: minOrderValuePaise ?? 0,
    maxWinsPerDay,
  };
  if (editing) {
    return {
      body: {
        ...shared,
        ...(d.isFloorPrize ? {} : { stockTotal: stockTotal as number }),
        ...couponFields,
        ...(d.kind === 'karma' ? { karmaPoints: Number(d.karmaPoints) } : {}),
        imageUrl: d.imageUrl,
      },
      errors,
    };
  }
  return {
    body: {
      ...shared,
      kind: d.kind,
      stockTotal: d.isFloorPrize ? null : stockTotal,
      isFloorPrize: d.isFloorPrize,
      ...couponFields,
      karmaPoints: d.kind === 'karma' ? Number(d.karmaPoints) : 0,
      imageUrl: d.imageUrl,
    },
    errors,
  };
}

/** RV web's guaranteed-prize line: "₹200 off · min cart ₹1500 · valid 30 days". Prints the saved values. */
export function prizeCouponLine(p: Pick<SpinPrize, 'couponType' | 'couponValue' | 'couponMinCartValue' | 'couponValidDays'>): string {
  const off = p.couponType === 'free_shipping' ? 'free shipping' : p.couponType === 'percentage' ? `${p.couponValue}% off` : `₹${p.couponValue} off`;
  return [off, p.couponMinCartValue ? `min cart ₹${p.couponMinCartValue}` : null, p.couponValidDays ? `valid ${p.couponValidDays} days` : null].filter(Boolean).join(' · ');
}

/** The server's probability (0–1) as RV web prints it: "12.5%". */
export const chanceText = (probability: number) => `${(probability * 100).toFixed(1)}%`;

/** RV web "Stock lasts": ∞, or whole days. */
export const lastsText = (days: number | null) => (days === null ? 'Never runs out' : `${days.toFixed(0)} days`);
