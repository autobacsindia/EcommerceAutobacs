/**
 * Every team's own panel pages, on the phone — the same endpoints as RV web:
 *   My delays        GET  /staff/delays/me                         (every team)
 *   Payments         GET  /payment-requests, POST /:id/cancel      (every team; the server scopes the list)
 *   Raise expense    GET  /payment-requests/expense-options, POST /payment-requests/expenses (multipart)
 *   Roav Points      GET  /incentives/me[/orders|/totals|/ratings|/reviews]    (GTM, read only)
 *   Google reviews   GET  /google-reviews/policy, /google-reviews[/mine], POST /:id/verify|reject
 *
 * Money: every amount is the server's. A Custom payment sends its rows plus
 * the total the screen showed; the server works the total out itself and
 * refuses a different one (Back-end/server/services/customPayment.js).
 */
import { payeePayload, type PayeeDraft } from '../lib/payee';
import type { ListQuery } from '../lib/listFilters';
import type { Http } from './http';
import { reviewFields, type ReviewForm } from '../lib/reviewSubmit';
import { withPhoto } from './tasks';
import type { Frame } from './types';

const enc = encodeURIComponent;

function withQuery(base: string, params: Record<string, string | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}


// ── My delays ────────────────────────────────────────────────────────────────

export type DelayBucket = 'late' | 'today' | 'pending';
export type DelayControl = 'inside' | 'outside';
export type DelayItem = {
  key: string;
  kind: 'order_step' | 'parcel' | 'task' | 'project';
  bucket: DelayBucket;
  title: string;
  subtitle?: string | null;
  stageLabel?: string | null;
  dueAt?: string | null;
  minutesLate?: number | null;
  reason?: { code?: string; label: string; note?: string; control?: DelayControl } | null;
  /** The day of the next planned follow-up. */
  nextFollowUp?: string | null;
  flags?: { noEta?: boolean };
  shipmentId?: string | null;
  /** A parcel's expected delivery day. */
  etaDay?: string | null;
  order?: { id: string; number: string } | null;
  task?: { id: string; number?: number | string; rev?: number } | null;
  project?: { id: string; code?: string } | null;
};
export type DelaySummary = { late: number; today: number; pending: number; noReason?: number; noEta?: number };
export type DelayPerson = {
  key: string; id: string | null; name: string; teamLabel: string; late: number; today: number; pending: number; noReason: number; minutesLate: number;
};
/** Who holds the most late work: a head sees their own team, the admin everyone. */
export type DelayPeoplePage = { totals: DelaySummary & { outside?: number }; people: DelayPerson[]; nextCursor: string | null; truncated?: boolean; asOf?: string };
export type DelayPage = { summary: DelaySummary; items: DelayItem[]; nextCursor: string | null; truncated?: boolean; asOf?: string };

// ── Payments ─────────────────────────────────────────────────────────────────

/** 'to_approve' / 'to_pay' / 'on_hold' are accounts' filters (RV web /team/payments); the server scopes the list. */
export type MyPaymentTab = 'open' | 'paid' | 'declined' | 'all' | 'to_approve' | 'to_pay' | 'on_hold';
export type MyPayment = {
  id: string;
  number: string;
  kind: 'supplier' | 'expense';
  status: string;
  statusLabel: string;
  teamLabel?: string;
  requestedBy: string;
  amount: number;
  rupeesPending?: boolean;
  currency?: string;
  foreignAmount?: number | null;
  categoryLabel?: string;
  description?: string;
  payee?: { name?: string } | null;
  order?: { number: string } | null;
  createdAt: string;
  rev?: number;
  /** Why it was declined or put on hold. */
  decisionNote?: string;
  /** Supplier credit used on it, and the bill before credit (the server's figures). */
  credit?: { amount: number } | null;
  bill?: number | null;
  paidByCredit?: boolean;
  /** What this person may do now — the server's answer (paymentRequestService shape). */
  can?: { cancel?: boolean; hold?: boolean; release?: boolean; approve?: boolean; decline?: boolean; pay?: boolean };
};
/** The count and rupee total. `pending` foreign bills have no rupees yet: they are not in `total`. */
export type PaymentSummaryLine = { count: number; total?: number | null; capped?: boolean; pending?: number; foreign?: { currency: string; amount: number }[] | null };
export type MyPaymentPage = { requests: MyPayment[]; nextCursor: string | null; summary?: PaymentSummaryLine };

export type ExpenseCategory = { value: string; label: string; noteRequired?: boolean };
export type CustomOptions = { modes: { value: string; label: string }[]; maxRows: number; maxRoundOff: number; gstRates: number[]; labels: string[] };
export type ExpenseOptions = {
  team?: string;
  categories: ExpenseCategory[];
  baseCurrency?: string;
  /** What a bill may be in. More than one: the form offers the choice. */
  currencies?: { code: string; label: string }[];
  /** Present when a fuel / travel claim is allowed: its kinds, today's per-km fuel rate and the limits. */
  reimbursement?: ReimbursementOptions | null;
  custom?: CustomOptions | null;
};

export type ReimbursementType = 'fuel' | 'food' | 'transport' | 'other';
export type ReimbursementOptions = {
  types: { value: ReimbursementType; label: string }[];
  fuelRatePerKm: number;
  maxKm: number;
  billRequiredAbove: number;
  maxAgeDays: number;
  lastPayee: { name: string; method?: string; upiId?: string; phone?: string } | null;
};
/** lib/claims claimPayload: never an amount for Fuel (the server works it out as km × its rate). */
export type ReimbursementPayload = { type: ReimbursementType; on: string; km?: string; from: string; to: string };

export type PayeeInput = { name: string; method: '' | 'upi'; upiId?: string; phone?: string };
export type ExpenseInput = {
  category: string;
  description: string;
  /** A name with UPI, or the full pay details (lib/payee: UPI, bank, card). Not sent when a saved supplier is picked. */
  payee: PayeeInput | PayeeDraft;
  supplierId?: string;
  /** Not INR: `amount` is what was billed; the rupees are recorded when it is paid. */
  currency?: string;
  /** "PRJ-0007"; the server checks it exists. */
  project?: string;
  taskId?: string;
  /** Any other number it belongs to. */
  reference?: string;
  orderId?: string;
  /** Their payment QR (one photo). */
  qr?: Frame[];
  /** Rupees as typed (plain expense). */
  amount?: string;
  /** customPayload() of lib/customPayment (custom category). */
  custom?: unknown;
  /** A fuel / travel claim (category 'reimbursement'). */
  reimbursement?: ReimbursementPayload;
  bills: Frame[];
  clientId: string;
  /** Admin only: the team the expense is raised for. Staff send none — the server reads their own team. */
  team?: string;
};

// ── Roav Points ──────────────────────────────────────────────────────────────

export type RoavPoints = {
  month: string;
  status: 'open' | 'locked' | 'approved';
  points: number;
  slab: string | null;
  payout: number;
  next: { name: string; minPoints: number; pointsToGo: number } | null;
  slabs: { name: string; minPoints: number; ratePerPoint: number }[];
  /** The rules the points follow, as RV web shows them. */
  policy?: PointsPolicy;
  /** The month behind the points: orders, returns, ratings and the multipliers used. Null = no orders yet. */
  statement?: {
    orders: number; returnedOrders: number; returnRate: number; returnFactor: number;
    ratingCount: number; ratingAvg: number | null; ratingFactor: number; ledgerPoints: number; finalPoints: number;
  } | null;
  bonusOrders?: number;
  /** Ratings not counted: sent from the same network as the rating link. */
  ratingsExcluded?: number;
};
export type TeamPoints = {
  month: string; status: RoavPoints['status']; 
  /** level … salesValue: absent from an older server. level null = below the first level. */
  people: { name: string; role: string; points: number; isMe: boolean; level?: string | null; sales?: number; salesValue?: number }[];
  totalPoints: number; totalSales?: number; totalSalesValue?: number;
};
export type PointsPolicy = {
  rating: { minCount: number; highAvg: number; highMultiplier: number; lowAvg: number; lowMultiplier: number };
  returnRateThresholdPercent: number;
  returnPenaltyMultiplier: number;
  perOrderBonus: number;
  perOrderBonusMinValue: number;
  /** Both absent while an older API is live. */
  discountKeep?: { maxPercent: number | null; keep: number }[];
  returnWindowDays?: number;
};
export type RoavOrder = {
  order: string; orderNumber: string; date: string | null; customerName: string; valueExGst: number | null; points: number;
  /** counted / partly_reversed / reversed */
  status: string;
  isB2B?: boolean; discountPercent?: number | null; discountKeep?: number | null; specialSourcing?: boolean; sourcingKeep?: number | null;
  basePoints?: number; bonusPoints?: number; portions?: { from: number; to: number; multiplier: number }[];
  rating?: { stars: number; comment: string; counted: boolean } | null;
  lines?: RoavLine[];
};
/** One ledger line behind an order: earned, reversed or worked out again. */
export type RoavLine = {
  _id: string; type: 'earn' | 'reverse'; component: string; points: number; reason: string | null; eventAt: string;
  rev?: number; label?: string; earnMonth?: string; landedLate?: boolean;
};
export type RoavOrderPage = {
  orders: RoavOrder[]; nextCursor: string | null;
  /** Paid orders waiting for the payment check: no points yet. */
  pending?: { order: string; orderNumber: string; date: string; customerName: string }[];
  /** Whether the owner lets sales staff see each order's rating. */
  ratingDetails?: boolean;
};
export type RoavTotals = {
  points: number; bonusPoints: number; reviewPoints: number; reversedPoints: number; orders: number; reversedOrders: number;
  orderValue: number; pendingOrders: number; pendingCapped: boolean;
};
export type RoavRatings = { visible: boolean; ratings: { orderNumber: string; customerName: string; stars: number; comment: string; at: string; counted: boolean }[] };
export type RoavReviewRow = { id: string; type: 'earn' | 'reverse'; points: number; reason: string | null; at: string; stars: number | null; customerName: string; orderNumber: string; earnMonth: string | null };
export type RoavReviews = { rows: RoavReviewRow[]; points: number };

// ── Google reviews ───────────────────────────────────────────────────────────

export type ReviewPolicy = { canSubmit: boolean; canReview: boolean; maxPoints: number; maxScreenshotBytes?: number; suggestedByStars?: Record<string, number> };
export type ReviewStatus = 'pending' | 'verified' | 'rejected' | 'all';
export type GoogleReview = {
  id: string;
  status: 'pending' | 'verified' | 'rejected';
  submittedBy?: { name: string } | null;
  customerName: string;
  orderNumber?: string | null;
  claimedStars?: number | null;
  stars?: number | null;
  points?: number | null;
  reason?: string | null;
  createdAt: string;
  version: number;
  screenshotUrl?: string | null;
  mine?: boolean;
};
export type ReviewPage = { reviews: GoogleReview[]; nextCursor: string | null; pendingCount?: number };

// ── paths (pure, tested) ─────────────────────────────────────────────────────

export const teamPaths = {
  delays: (cursor?: string | null, bucket?: DelayBucket) => withQuery('/staff/delays/me', { bucket, cursor }),
  delayPeople: (cursor?: string | null, filters?: ListQuery) => withQuery('/staff/delays', { ...filters, cursor }),
  personDelays: (id: string, cursor?: string | null, filters?: ListQuery) => withQuery(`/staff/delays/people/${enc(id)}`, { ...filters, cursor }),
  expenseOptions: (team?: string) => withQuery('/payment-requests/expense-options', { team: team || null }),
  payments: (tab: MyPaymentTab, cursor?: string | null, filters?: ListQuery) => withQuery('/payment-requests', { ...filters, status: tab === 'all' ? null : tab, cursor }),
  roavPoints: (month?: string) => withQuery('/incentives/me', { month }),
  teamPoints: (month?: string) => withQuery('/incentives/team/points', { month }),
  roavOrders: (month?: string, cursor?: string | null) => withQuery('/incentives/me/orders', { month, cursor }),
  roavMine: (what: 'totals' | 'ratings' | 'reviews', month?: string) => withQuery(`/incentives/me/${what}`, { month }),
  reviews: (o: { mine: boolean; status: ReviewStatus; cursor?: string | null }) =>
    withQuery(o.mine ? '/google-reviews/mine' : '/google-reviews', { status: o.status === 'all' ? null : o.status, cursor: o.cursor }),
};

/** The form fields POST /payment-requests/expenses takes (same as RV web's form). Pure, tested. */
export function expenseFields(input: Omit<ExpenseInput, 'bills' | 'qr'>): [string, string][] {
  const f: [string, string][] = [['currency', input.currency || 'INR']];
  if (input.reimbursement) {
    // Fuel sends km only: the server works out the amount. The others send what was typed.
    f.push(['reimbursement', JSON.stringify(input.reimbursement)]);
    if (input.reimbursement.type !== 'fuel') f.push(['amount', (input.amount ?? '').trim()]);
  } else if (input.custom) f.push(['custom', JSON.stringify(input.custom)]);
  else f.push([input.currency && input.currency !== 'INR' ? 'foreignAmount' : 'amount', (input.amount ?? '').trim()]);
  f.push(['description', input.description.trim()]);
  if (input.project?.trim()) f.push(['project', input.project.trim()]);
  if (input.taskId) f.push(['task', input.taskId]);
  if (input.reference?.trim()) f.push(['reference', input.reference.trim()]);
  f.push(['clientId', input.clientId]);
  const p = input.payee;
  // A saved supplier is sent by id: the server copies its bank details itself.
  if (input.supplierId) f.push(['supplierId', input.supplierId]);
  else if ('card' in p) f.push(['payee', JSON.stringify(payeePayload(p))]);
  else f.push(['payee', JSON.stringify(p.method === 'upi'
    ? { name: p.name.trim(), method: 'upi', upiId: (p.upiId ?? '').trim(), phone: (p.phone ?? '').trim() }
    : { name: p.name.trim(), method: '' })]);
  f.push(['category', input.category]);
  if (input.orderId) f.push(['orderId', input.orderId]);
  if (input.team) f.push(['team', input.team]);
  return f;
}

// ── API ──────────────────────────────────────────────────────────────────────

export interface TeamsApi {
  delays(cursor?: string | null, bucket?: DelayBucket): Promise<DelayPage>;
  delayPeople(cursor?: string | null, filters?: ListQuery): Promise<DelayPeoplePage>;
  personDelays(id: string, cursor?: string | null, filters?: ListQuery): Promise<DelayPage>;
  /** "Mark done" on a late task, with the version on screen. */
  finishTask(task: { id: string; rev?: number }): Promise<void>;

  myPayments(tab: MyPaymentTab, cursor?: string | null, filters?: ListQuery): Promise<MyPaymentPage>;
  cancelPayment(id: string): Promise<void>;
  expenseOptions(team?: string): Promise<ExpenseOptions>;
  raiseExpense(input: ExpenseInput): Promise<{ id: string; number: string }>;

  roavPoints(month?: string): Promise<RoavPoints>;
  /** Every active GTM member's points for the month, highest first. */
  teamPoints(month?: string): Promise<TeamPoints>;
  roavOrders(month?: string, cursor?: string | null): Promise<RoavOrderPage>;
  roavTotals(month?: string): Promise<RoavTotals>;
  roavRatings(month?: string): Promise<RoavRatings>;
  roavReviews(month?: string): Promise<RoavReviews>;

  reviewPolicy(): Promise<ReviewPolicy>;
  reviews(o: { mine: boolean; status: ReviewStatus; cursor?: string | null }): Promise<ReviewPage>;
  /** `submitId`: one per form, so a retry never makes a second review. */
  submitReview(form: ReviewForm, screenshot: Frame, submitId: string): Promise<GoogleReview>;
  verifyReview(r: Pick<GoogleReview, 'id' | 'version'>, input: { stars: number; points: number }): Promise<void>;
  rejectReview(r: Pick<GoogleReview, 'id' | 'version'>, reason: string): Promise<void>;
}

export function createTeamsApi({ http, isWeb }: { http: Http; isWeb: boolean }): TeamsApi {
  const PR = '/payment-requests';
  return {
    delays: (cursor, bucket) => http.get<DelayPage>(teamPaths.delays(cursor, bucket)),
    delayPeople: (cursor, filters) => http.get<DelayPeoplePage>(teamPaths.delayPeople(cursor, filters)),
    personDelays: (id, cursor, filters) => http.get<DelayPage>(teamPaths.personDelays(id, cursor, filters)),
    finishTask: async (t) => { await http.patch(`/staff/tasks/${enc(t.id)}`, { rev: t.rev, status: 'done' }); },

    myPayments: (tab, cursor, filters) => http.get<MyPaymentPage>(teamPaths.payments(tab, cursor, filters)),
    cancelPayment: async (id) => {
      await http.post(`${PR}/${enc(id)}/cancel`, {});
    },
    expenseOptions: async (team) => (await http.get<{ options: ExpenseOptions }>(teamPaths.expenseOptions(team))).options,
    async raiseExpense(input) {
      const form = new FormData();
      for (const [k, v] of expenseFields(input)) form.append(k, v);
      for (const [i, b] of input.bills.entries()) await withPhoto(form, b, isWeb, 'bill', i + 1);
      for (const q of input.qr ?? []) await withPhoto(form, q, isWeb, 'qr');
      const r = await http.upload<{ request: { id: string; number: string } }>(`${PR}/expenses`, form);
      return { id: r.request.id, number: r.request.number };
    },

    teamPoints: (month) => http.get<TeamPoints>(teamPaths.teamPoints(month)),
    roavPoints: (month) => http.get<RoavPoints>(teamPaths.roavPoints(month)),
    roavOrders: (month, cursor) => http.get<RoavOrderPage>(teamPaths.roavOrders(month, cursor)),
    roavTotals: (month) => http.get<RoavTotals>(teamPaths.roavMine('totals', month)),
    roavRatings: (month) => http.get<RoavRatings>(teamPaths.roavMine('ratings', month)),
    roavReviews: (month) => http.get<RoavReviews>(teamPaths.roavMine('reviews', month)),

    reviewPolicy: () => http.get<ReviewPolicy>('/google-reviews/policy'),
    reviews: (o) => http.get<ReviewPage>(teamPaths.reviews(o)),
    async submitReview(form, screenshot, submitId) {
      const f = new FormData();
      for (const [k, v] of reviewFields(form, submitId)) f.append(k, v);
      await withPhoto(f, screenshot, isWeb, 'screenshot');
      return (await http.upload<{ review: GoogleReview }>('/google-reviews', f)).review;
    },
    verifyReview: async (r, { stars, points }) => {
      await http.post(`/google-reviews/${enc(r.id)}/verify`, { stars, points, expectedVersion: r.version });
    },
    rejectReview: async (r, reason) => {
      await http.post(`/google-reviews/${enc(r.id)}/reject`, { reason: reason.trim(), expectedVersion: r.version });
    },
  };
}
