/**
 * Where the shop's pages leave notes for "Customer behaviour": one call, no waiting, never
 * an error. Notes wait here (a bounded list) until the recorder starts, and are thrown
 * away if the feature is off. The recorder itself (recorder.ts) is a separate download
 * that only happens when the feature is on.
 *
 * The shop already tells lib/analytics.ts what happens; `noteCapture` listens there, so
 * there is one set of tracking points, not two.
 */
export type NoteKind =
  | 'page' | 'product' | 'search' | 'cart_add' | 'cart_remove' | 'checkout'
  | 'login_away' | 'login_ok' | 'login_fail' | 'signup_ok' | 'signup_fail'
  | 'pay_open' | 'pay_close' | 'pay_fail' | 'order' | 'error' | 'contact'
  | 'filter' | 'wish_add' | 'pay_method' | 'hide';

export type NoteDetail = Record<string, string | number | null | undefined>;
export interface Note { k: NoteKind; at: number; d: NoteDetail }

const MAX_WAITING = 40;
let waiting: Note[] = [];
let recorder: ((n: Note) => void) | null = null;
let off = false;

export function note(k: NoteKind, d: NoteDetail = {}): void {
  try {
    if (off || typeof window === 'undefined') return;
    const n = { k, at: Date.now(), d };
    if (recorder) recorder(n);
    else if (waiting.length < MAX_WAITING) waiting.push(n);
  } catch {
    /* recording must never affect the page */
  }
}

/** The recorder takes over: it gets what was waiting, then everything as it happens. */
export function startNotes(to: (n: Note) => void): () => void {
  off = false;
  recorder = to;
  const early = waiting;
  waiting = [];
  early.forEach(to);
  return () => { if (recorder === to) recorder = null; };
}

/** The feature is off, or this is one of our own staff: keep nothing. */
export function dropNotes(): void {
  off = true;
  waiting = [];
}
/** Back on (the switch was flipped, or a staff member logged out). */
export function allowNotes(): void { off = false; }

const text = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** lib/analytics.ts events that matter here. Anything else is ignored. */
export function noteCapture(event: string, p: Record<string, unknown> = {}): void {
  switch (event) {
    case 'product_view': return note('product', { id: text(p.product_id) });
    case 'add_to_cart': return note('cart_add', { id: text(p.product_id) });
    case 'remove_from_cart': return note('cart_remove', { id: text(p.product_id) });
    case 'add_to_wishlist': return note('wish_add', { id: text(p.product_id) });
    case 'add_payment_info': return note('pay_method', { r: text(p.payment_method) });
    case 'login': return note('login_ok');
    case 'sign_up': return note('signup_ok');
    case 'begin_checkout': return note('checkout', { s: 'cart' });
    case 'checkout_step': return note('checkout', { s: text(p.step) });
    case 'razorpay_opened': return note('pay_open', { o: text(p.order_id) });
    case 'razorpay_dismissed': return note('pay_close', { o: text(p.order_id) });
    case 'payment_failed':
      return note('pay_fail', { o: text(p.order_id), r: text(p.error_reason) ?? text(p.error_code) });
    // Only says WHICH order. Whether it was paid is read from the order itself.
    case 'purchase': return note('order', { o: text(p.order_id) });
    case 'contact_click': return note('contact', { r: text(p.channel) });
    default:
  }
}

/** Why a login or sign-up failed, as a code: never the message, never what was typed. */
export function loginFailCode(err: unknown): string {
  const status = Number((err as { status?: unknown } | null)?.status);
  if (!status) return 'network';
  if (status === 429) return 'too_many_tries';
  if (status >= 500) return `server_${status}`;
  return status === 401 ? 'wrong_details' : `refused_${status}`;
}

/** Tests only. */
export function resetNotes(): void { waiting = []; recorder = null; off = false; }
