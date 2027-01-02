/**
 * Turns an untrusted batch from a browser into something safe to keep, or null.
 * Pure. Unknown fields and kinds are dropped, lengths capped, and emails, phone numbers
 * and private links removed again here: the browser is asked to do it, never trusted to.
 */
import { EVENT_KINDS, MAX_EVENTS_PER_BATCH, MAX_TERM_LENGTH, SOURCES } from '../../config/journey.js';
import { cleanPath, isStaffPath, scrubContactDetails } from '../../utils/clientErrorScrub.js';

const KINDS = new Set(EVENT_KINDS);
const ID = /^[A-Za-z0-9_-]{16}$/;
const TAB = /^[A-Za-z0-9_-]{4}$/;
const OBJECT_ID = /^[0-9a-f]{24}$/i;
const CODE = /[^A-Za-z0-9_.:-]/g;
const PRIVATE_PATH = /^\/(reset-password|forgot-password|verify-email|claim-order|staff-invite|rate|auth)(\/|$)/;
/** Addresses of one customer's own order: the page is kept, the id is not. */
const OWN_PATH = /^\/(orders?|returns|pre-order|gift|q)\/[^/]+/;
/** A clock that is wrong by more than this is ignored in favour of ours. */
const MAX_AGE_MS = 30 * 60 * 1000;

const objectId = (v) => (typeof v === 'string' && OBJECT_ID.test(v) ? v.toLowerCase() : null);
const code = (v, max = 40) => (typeof v === 'string' ? v.replace(CODE, '').slice(0, max) : '');
const count = (v) => (Number.isInteger(v) && v >= 0 ? Math.min(v, 100_000) : null);

export function pagePath(value) {
  const path = cleanPath(value).replace(/\/+$/, '') || '/';
  if (PRIVATE_PATH.test(path)) return `/${path.split('/')[1]}`;
  return path.replace(OWN_PATH, '/$1/…').slice(0, 120);
}

export const cleanTerm = (value) => (typeof value === 'string'
  ? scrubContactDetails(value.slice(0, 200)).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, MAX_TERM_LENGTH)
  : '');

/** Only the parts each kind needs. Null when a required part is missing. */
function detail(kind, e) {
  switch (kind) {
    case 'page': {
      const p = typeof e.p === 'string' && e.p.startsWith('/') ? pagePath(e.p) : '';
      return p && !isStaffPath(p) ? { p } : null;
    }
    case 'product': case 'cart_add': case 'cart_remove': case 'wish_add': {
      const id = objectId(e.id);
      return id ? { id } : null;
    }
    case 'search': {
      const q = cleanTerm(e.q);
      return q ? { q, n: count(e.n) } : null;
    }
    case 'checkout': return { s: code(e.s, 20) };
    case 'pay_open': case 'pay_close': case 'order': return { o: objectId(e.o) };
    case 'pay_fail': return { o: objectId(e.o), r: code(e.r) || 'unknown' };
    case 'login_fail': case 'signup_fail': return { r: code(e.r) || 'unknown' };
    case 'error': return { f: code(e.f, 20) || 'unknown', r: code(e.r) };
    case 'contact': case 'pay_method': return { r: code(e.r, 20) };
    default: return {};
  }
}

/**
 * @returns {{ visit: string, visitor: string|null, returning: boolean, signedIn: boolean,
 *   source: string|null, campaign: string, events: object[] } | null}
 */
export function cleanBatch(body, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  if (typeof body.s !== 'string' || !ID.test(body.s)) return null;
  if (typeof body.b !== 'string' || !TAB.test(body.b)) return null;
  if (!Array.isArray(body.e) || !body.e.length) return null;
  const events = [];
  for (const e of body.e.slice(0, MAX_EVENTS_PER_BATCH)) {
    if (!e || typeof e !== 'object' || !KINDS.has(e.k) || !Number.isInteger(e.n0) || e.n0 < 0) continue;
    const kept = detail(e.k, e);
    if (!kept) continue;
    // `ago`: ms before the batch was sent, so a wrong phone clock does not matter.
    const ago = Number.isFinite(e.ago) ? Math.min(Math.max(e.ago, 0), MAX_AGE_MS) : 0;
    events.push({ k: e.k, i: `${body.b}${e.n0}`, at: Math.round(now - ago), ...kept });
  }
  if (!events.length) return null;
  // Agreed = the visitor said yes to being remembered. Without it no visitor id is kept,
  // whatever the browser sent.
  const agreed = body.c === 1;
  return {
    visit: body.s,
    visitor: agreed && typeof body.v === 'string' && ID.test(body.v) ? body.v : null,
    returning: agreed && body.r === 1,
    signedIn: body.u === 1,
    source: SOURCES.includes(body.src) ? body.src : null,
    campaign: scrubContactDetails(typeof body.cmp === 'string' ? body.cmp : '').replace(/[^\w .-]/g, '').slice(0, 60),
    events,
  };
}
