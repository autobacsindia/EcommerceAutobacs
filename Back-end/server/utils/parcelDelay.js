/**
 * "Your order is running late" — WHEN a parcel's customer should hear it, and what
 * the message says about the date. Pure functions, no imports beyond other pure
 * utils, so the email, WhatsApp and app-push builders all share one rule.
 *
 * Driven by the team's expected delivery date (`shipments[].eta.day`,
 * utils/parcelEta.js) — the field operations and procurement actually keep up to
 * date. The customer never sees that date directly; they hear about it only when it
 * means a delay:
 *
 *   new date  — the date was moved LATER than the customer's baseline. The baseline
 *               is the date we last told them (`delayNotice.day`), or — if we never
 *               told them anything — the parcel's FIRST expected date (the team's
 *               original plan). The first date ever set, and any move earlier, say
 *               nothing.
 *   late      — the date has passed and the parcel is still in transit (the morning
 *               job). Not when we already told the customer a later date that has not
 *               passed yet.
 *
 * Each message has a KEY — 'date-YYYY-MM-DD' or 'late-YYYY-MM-DD' — which is both
 * the parcel's record of what the customer was told and the once-only key on every
 * channel. The message text is built from the key alone, so a retried job always
 * says exactly what was decided, even if the date changed again meanwhile.
 */

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const KEY_RE = /^(date|late)-(\d{4}-\d{2}-\d{2})$/;

export const DELAY_KIND = Object.freeze({ NEW_DATE: 'date', LATE: 'late' });

const validDay = (d) => (DAY_RE.test(String(d || '')) ? String(d) : null);

/** The first expected date ever set on the parcel (oldest kept history entry), or null. */
export function firstEtaDay(parcel) {
  const history = parcel?.etaHistory || [];
  for (const h of history) {
    const d = validDay(h?.to);
    if (d) return validDay(h?.from) || d;
  }
  return validDay(parcel?.eta?.day);
}

/**
 * What, if anything, the customer should be told about this parcel on `today`.
 * @param {object} parcel - a shipment subdocument (status, eta, etaHistory, delayNotice)
 * @param {string} today - India calendar day 'YYYY-MM-DD'
 * @returns {null | { kind: 'date'|'late', day: string, key: string }}
 */
export function delayDecision(parcel, today) {
  if (parcel?.status !== 'shipped') return null;
  const day = validDay(parcel.eta?.day);
  if (!day) return null;
  const told = parcel.delayNotice || {};
  const toldDay = validDay(told.day);

  if (day < today) {
    // Passed. If we promised the customer a later date that is still ahead, their
    // date has not been missed — the team's own date moved earlier and slipped.
    if (toldDay && told.kind === DELAY_KIND.NEW_DATE && toldDay >= today) return null;
    const key = `${DELAY_KIND.LATE}-${day}`;
    return told.key === key ? null : { kind: DELAY_KIND.LATE, day, key };
  }

  const baseline = toldDay || firstEtaDay(parcel);
  if (!baseline || day <= baseline) return null;
  const key = `${DELAY_KIND.NEW_DATE}-${day}`;
  return told.key === key ? null : { kind: DELAY_KIND.NEW_DATE, day, key };
}

/** A key back to { kind, day }, or null for anything else. */
export function parseDelayKey(key) {
  const m = KEY_RE.exec(String(key || ''));
  return m ? { kind: m[1], day: m[2] } : null;
}

const fmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** 'YYYY-MM-DD' → "Sat, 20 Dec 2026" (day first, as the customer reads dates). */
export function delayDayLabel(day) {
  if (!validDay(day)) return '';
  const parts = Object.fromEntries(fmt.formatToParts(new Date(`${day}T00:00:00Z`)).map((p) => [p.type, p.value]));
  return `${parts.weekday}, ${parts.day} ${parts.month} ${parts.year}`;
}

/**
 * The one line about the date every channel prints:
 *   new date → "Sat, 20 Dec 2026"
 *   late     → "to be confirmed — we will update you soon"
 * Used as the WhatsApp template's {{3}} after "Expected delivery: ".
 */
export function delayDateLine(key) {
  const k = parseDelayKey(key);
  if (k?.kind === DELAY_KIND.NEW_DATE) return delayDayLabel(k.day);
  return 'to be confirmed — we will update you soon';
}

export default { delayDecision, parseDelayKey, delayDateLine, delayDayLabel, firstEtaDay, DELAY_KIND };
