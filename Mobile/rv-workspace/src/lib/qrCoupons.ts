/**
 * QR coupons (RV web components/staff/qr). Pure, tested. The discount table and every
 * figure come from the server; nothing about the rates is written here.
 */
import { toQR } from 'toqr';
import type { Tone } from '../ui';
import type { CouponFollowUp, CouponStage } from './couponFollowUp';
import { isRealDate, istDate } from './dates';

export type QrStatus = 'draft' | 'live' | 'paused' | 'off';
export type QrCampaign = {
  id: string; slug: string; name: string; headline: string; status: QrStatus;
  startsAt: string | null; endsAt: string | null; maxCoupons: number; destination: string; showOnHome?: boolean; createdAt: string;
};
export type QrBand = { id: string; from: number; below: number | null; percent: number };
export type QrRules = { minOrder: number; topOrder: number; highestDiscount: number; phoneRule: 'campaign' | 'ever' | 'any'; bands: QrBand[]; defaultMaxCoupons: number };
export type QrList = { campaigns: QrCampaign[]; sources: { key: string; label: string }[]; rules: QrRules };
export type QrCounts = { scans: number; coupons: number; purchases: number; revenue: number; discount: number };
export type QrSummary = { campaign: QrCampaign; total: QrCounts; sources: ({ key: string; label: string } & QrCounts)[] };
export type QrRegistration = {
  id: string; name: string; phone: string; email: string; code: string; createdAt: string; expiresAt: string;
  promoOptIn: boolean; source: string; sourceLabel: string; campaign: string;
  status: 'unused' | 'waiting' | 'used' | 'returned' | 'expired';
  order: { id: string; number: string; total: number; discount: number; createdAt: string } | null;
  /** All three absent from an older server. `noMessages`: replied STOP on WhatsApp. */
  stage?: CouponStage; followUp?: CouponFollowUp; noMessages?: boolean;
};
export type QrRegistrationPage = { registrations: QrRegistration[]; nextCursor: string | null; canPick?: boolean };

export const QR_STATUS: Record<QrStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'grey' }, live: { label: 'Live', tone: 'ok' }, paused: { label: 'Paused', tone: 'warn' }, off: { label: 'Stopped', tone: 'bad' },
};
const STOP = { to: 'off', label: 'Stop all coupons', ask: 'Stop everything? Coupons people already have will stop working too.' } as const;
const AGAIN = 'Go live again? People who scan the QR will get real coupons.';
/** What each state can change to, with RV web's own warnings. */
export const QR_MOVES: Record<QrStatus, { to: QrStatus; label: string; ask: string }[]> = {
  draft: [{ to: 'live', label: 'Go live', ask: 'Go live? People who scan the QR will get real coupons.' }],
  live: [{ to: 'paused', label: 'Pause', ask: 'Pause? No new coupons. The ones already given keep working.' }, STOP],
  paused: [{ to: 'live', label: 'Go live again', ask: AGAIN }, STOP],
  off: [{ to: 'live', label: 'Go live again', ask: 'Go live again? Coupons that have not expired will work again too.' }],
};
export const REGISTRATION_STATUS: Record<QrRegistration['status'], { label: string; tone: Tone }> = {
  unused: { label: 'Not used yet', tone: 'info' }, waiting: { label: 'Order placed, not paid', tone: 'warn' }, used: { label: 'Used, order paid', tone: 'ok' },
  returned: { label: 'Order cancelled or refunded', tone: 'bad' }, expired: { label: 'Expired', tone: 'grey' },
};

/** A live campaign whose last day has passed gives no more coupons: say "Ended". */
export function qrBadge(c: Pick<QrCampaign, 'status' | 'endsAt'>, now: number = Date.now()): { label: string; tone: Tone } {
  if (c.status === 'live' && c.endsAt && Date.parse(c.endsAt) < now) return { label: 'Ended', tone: 'grey' };
  return QR_STATUS[c.status];
}

/** The permanent address inside the QR (RV web QrDownload qrLink): the campaign and where it was posted. */
export const qrLink = (slug: string, source: string) => `https://autobacsindia.com/q/${slug}?s=${source}`;

/** The QR as rows of dark / light squares. */
export function qrRows(text: string): boolean[][] {
  const cells = toQR(text);
  const n = Math.round(Math.sqrt(cells.length));
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_v, x) => cells[y * n + x] === 1));
}

/** Runs of the same colour in a row, so a QR is hundreds of boxes and not thousands. */
export function runs(row: boolean[]): { dark: boolean; length: number }[] {
  const out: { dark: boolean; length: number }[] = [];
  for (const dark of row) {
    const last = out[out.length - 1];
    if (last && last.dark === dark) last.length += 1;
    else out.push({ dark, length: 1 });
  }
  return out;
}

// ── the form ─────────────────────────────────────────────────────────────────

export type QrDraft = { name: string; slug: string; headline: string; start: string; end: string; max: string; destination: string; home: boolean };
export type QrBody = { name: string; headline: string; startsAt: string | null; endsAt: string | null; maxCoupons: number; destination: string; showOnHome: boolean };

export const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
const dayOf = (iso: string | null | undefined) => (iso ? istDate(new Date(iso)) : '');

export function qrDraftOf(c: QrCampaign | null, rules: Pick<QrRules, 'defaultMaxCoupons'>): QrDraft {
  return {
    name: c?.name ?? '', slug: c?.slug ?? '', headline: c?.headline ?? '', start: dayOf(c?.startsAt), end: dayOf(c?.endsAt),
    max: String(c?.maxCoupons ?? rules.defaultMaxCoupons), destination: c?.destination ?? '', home: c?.showOnHome !== false,
  };
}

export function qrDraftProblem(d: QrDraft): string {
  if (d.name.trim().length < 3) return 'Enter a name (at least 3 letters).';
  if (!d.slug) return 'Enter a link name.';
  if ((d.start && !isRealDate(d.start)) || (d.end && !isRealDate(d.end))) return 'Check the dates.';
  if (d.start && d.end && d.end < d.start) return 'The last day is before the first day.';
  if (!(Number(d.max) > 0)) return 'Enter how many coupons to give out.';
  return '';
}

/** Days are India days: the last day ends at 11:59 PM. */
export const qrBody = (d: QrDraft): QrBody => ({
  name: d.name.trim(), headline: d.headline.trim(), startsAt: d.start ? `${d.start}T00:00:00+05:30` : null, endsAt: d.end ? `${d.end}T23:59:59+05:30` : null,
  maxCoupons: Number(d.max), destination: d.destination.trim(), showOnHome: d.home,
});

const rs = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const PHONE_RULE = { campaign: ' One per phone number in each campaign.', ever: ' One per phone number, ever.', any: '' };
/** The rules in words (RV web Rules), from the server's own table. */
export function ruleLines(r: QrRules): string[] {
  const top = (b: QrBand) => ((b.below ?? 0) * b.percent) / 100;
  return [
    ...r.bands.map((b, i) => `${rs(b.from)} to ${rs(b.below ? b.below - 1 : r.topOrder)}: ${b.percent}% of the order${i > 0 ? `, but never less than ${rs(top(r.bands[i - 1]))}` : ''}`),
    `No order gets more than ${rs(r.highestDiscount)}. A bigger order never gets a smaller discount.`,
    `One use, until the end of the last day, on goods of ${rs(r.minOrder)} or more, only on the account with the same confirmed email. One coupon per email, ever.${PHONE_RULE[r.phoneRule]} Not combined with other coupons or ROAV points, and not for business accounts.`,
  ];
}
