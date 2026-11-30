/**
 * "Buy this build": put every fitted part that is a real product in the cart.
 *
 * MONEY RULE: nothing here knows a price. Each part goes to the server's own
 * cart-add, one at a time; the server decides whether it can be sold and returns
 * the new cart. The only total the screen shows is the server's.
 *
 * Retry-safe: the caller plans from a cart it has just read from the server, so
 * a part that is already in the cart (from an earlier tap, or from an add whose
 * reply was lost to a dropped connection) is skipped instead of doubled.
 *
 * Pure (the cart call is passed in): runs under `node --test`.
 */
import type { BuildPart, CartPlan } from './build';

/** Why the server would not take one part. The rest of the build still goes in. */
export type SkipReason = 'out-of-stock' | 'backorder' | 'not-sold' | 'needs-option' | 'refused';

export interface SkippedPart {
  part: BuildPart;
  reason: SkipReason;
}

export interface BuyResult {
  added: BuildPart[];
  /** The server said no to these (stock, no longer sold…); the others carried on. */
  skipped: SkippedPart[];
  alreadyInCart: BuildPart[];
  /** Need a size/model picked on the product page; never added blind. */
  needOption: BuildPart[];
  /**
   * Set when the run stopped because the shop could not be reached (or answered
   * with a server error). Parts from here on were not tried; a second tap
   * re-reads the cart and adds only what is still missing.
   */
  stopped: { part: BuildPart; notTried: BuildPart[] } | null;
}

/** What a failed cart-add looks like (ApiError has these two fields). */
export interface AddError {
  status?: unknown;
  message?: unknown;
}

/**
 * Sort one failed add into "skip this part, carry on" or "stop".
 *
 * Only an answer the server gave on purpose about THIS product (404 not sold,
 * 400 out of stock / needs an option) is a skip. Anything else — no connection
 * (status 0), a timeout, rate limit or server error — stops the run, because the
 * next part would most likely fail the same way and the customer should retry.
 */
export function classifyAddError(err: unknown): SkipReason | 'stop' {
  const e = (err ?? {}) as AddError;
  const status = typeof e.status === 'number' ? e.status : 0;
  const message = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  if (status === 404) return 'not-sold';
  if (status === 400) {
    if (message.includes('backorder')) return 'backorder';
    if (message.includes('out of stock')) return 'out-of-stock';
    if (message.includes('select') || message.includes('variant')) return 'needs-option';
    if (message.includes('not available') || message.includes('no longer')) return 'not-sold';
    return 'refused';
  }
  return 'stop';
}

/**
 * Add the plan's parts one by one, each confirmed by the server before the
 * next. Never runs two adds at once, so the cart is never written in parallel.
 */
export async function buyBuild(plan: CartPlan, add: (part: BuildPart) => Promise<unknown>): Promise<BuyResult> {
  const result: BuyResult = {
    added: [],
    skipped: [],
    alreadyInCart: [...plan.alreadyInCart],
    needOption: [...plan.needOption],
    stopped: null,
  };
  for (let i = 0; i < plan.add.length; i += 1) {
    const part = plan.add[i];
    try {
      await add(part);
      result.added.push(part);
    } catch (err) {
      const kind = classifyAddError(err);
      if (kind === 'stop') {
        result.stopped = { part, notTried: plan.add.slice(i + 1) };
        break;
      }
      result.skipped.push({ part, reason: kind });
    }
  }
  return result;
}

const REASON_TEXT: Record<SkipReason, string> = {
  'out-of-stock': 'is out of stock',
  backorder: 'is on backorder',
  'not-sold': 'is no longer sold',
  'needs-option': 'needs an option chosen first',
  refused: "couldn't be added",
};

/** The short note on a refused part's row in the build list. */
export function skipNote(reason: SkipReason): string {
  return {
    'out-of-stock': 'Out of stock right now',
    backorder: 'On backorder — enquire to order',
    'not-sold': 'No longer sold',
    'needs-option': 'Choose an option on its page first',
    refused: "Couldn't be added",
  }[reason];
}

const parts = (n: number) => `${n} ${n === 1 ? 'part' : 'parts'}`;

/** How many named skips fit in the one-line result before they are counted instead. */
const MAX_NAMED = 2;

/** Did anything go wrong that the customer should read (not just a happy "added")? */
export function buyHadProblems(r: BuyResult): boolean {
  return r.skipped.length > 0 || r.needOption.length > 0 || r.stopped !== null;
}

/**
 * The one-line result, for example "4 parts added · Winch bumper is out of stock".
 * Plain words, no prices (the cart shows the server's total).
 */
export function buySummary(r: BuyResult): string {
  const bits: string[] = [];
  if (r.added.length > 0) bits.push(`${parts(r.added.length)} added`);

  if (r.skipped.length > MAX_NAMED) {
    bits.push(`${parts(r.skipped.length)} can't be bought right now`);
  } else {
    for (const s of r.skipped) bits.push(`${s.part.name} ${REASON_TEXT[s.reason]}`);
  }
  if (r.needOption.length > 0) {
    bits.push(`${parts(r.needOption.length)} ${r.needOption.length === 1 ? 'needs' : 'need'} an option chosen first`);
  }
  if (r.stopped) {
    bits.push('Lost connection — tap Buy this build again to add the rest');
  }
  if (bits.length === 0) {
    return r.alreadyInCart.length > 0 ? 'Everything in this build is already in your cart' : 'Nothing to add yet';
  }
  if (r.added.length === 0 && r.alreadyInCart.length > 0 && !r.stopped) {
    bits.push(`${parts(r.alreadyInCart.length)} already in your cart`);
  }
  return bits.join(' · ');
}

/**
 * The one line that explains what never goes in the cart. Wheels, tyres and
 * paint are looks with no product or price; a part fitted as a look only has no
 * product picked yet.
 */
export function looksNote(lookOnlyParts: number): string {
  const base = 'Wheels, tyres and paint are looks only — not added to the cart.';
  return lookOnlyParts > 0
    ? `${base} ${parts(lookOnlyParts)} on the car ${lookOnlyParts === 1 ? 'has' : 'have'} no product picked yet.`
    : base;
}
