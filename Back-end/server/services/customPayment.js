/**
 * Custom payments (owner, 2026-11-30) — accounts (Fathima) recording a payment that
 * fits none of the fixed expense kinds: "just input boxes to add and calculate the
 * amounts and everything is custom". Operations too (owner, 2026-12-02): a purchase
 * such as the month's office supplies, raised with its own items for approval.
 *
 * An expense PaymentRequest with category 'custom' (on accounts' and operations'
 * lists only, so the server refuses it from any other team) and a `custom` sub-document. Everything
 * after submit — accounts approves, the admin pays, edit-until-approved, lists,
 * totals, the slip — is the ordinary expense flow.
 *
 * ── THE MONEY ───────────────────────────────────────────────────────────────────
 * The browser sends the ROWS; the server works out every figure here, in integer
 * paise, and `amount` (what is approved and paid) is this module's total. Any
 * amount the browser sent is ignored. The browser may send the total it showed
 * (`clientTotal`): if it differs from ours the save is REFUSED, so what Fathima saw
 * is exactly what is saved — never silently another number.
 *
 *   row amount   = qty × rate                              (rounded to the paisa)
 *   taxable      = row amount − row discount               (discount ≤ row amount)
 *   row GST      = taxable × GST %                         (rounded to the paisa)
 *   row total    = taxable + row GST
 *
 *   subtotal     = Σ row amount
 *   discount     = Σ row discount
 *   GST          = Σ row GST
 *   total        = subtotal − discount + GST + round-off + extra
 *
 * `extra` is one labelled line, + for a charge (delivery) or − for a deduction (TDS).
 * Round-off is under ₹1 either way. The total must be ₹1 … ₹1 crore.
 *
 * Always rupees: a custom payment is entered in ₹.
 */
import AppError from '../utils/AppError.js';
import { formatIsoDateIST } from '../utils/datetime.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });

export const CUSTOM = 'custom';
export const MAX_ROWS = 50;
export const MAX_QTY = 100000;
export const MAX_GST_PCT = 100;
export const MAX_ROUND_OFF_PAISE = 99; // ±₹0.99
export const MAX_TOTAL_PAISE = 10000000 * 100; // ₹1 crore — a typo guard, as on every expense
export const MAX_AGE_DAYS = 730;
const TEXT_MAX = 200;
const LABEL_MAX = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How it was / will be paid — what the record says, beside the payee's bank / UPI details. */
export const CUSTOM_MODES = Object.freeze([
  Object.freeze({ value: 'cash', label: 'Cash' }),
  Object.freeze({ value: 'upi', label: 'UPI' }),
  Object.freeze({ value: 'bank', label: 'Bank transfer' }),
  Object.freeze({ value: 'cheque', label: 'Cheque' }),
  Object.freeze({ value: 'card', label: 'Card' }),
  Object.freeze({ value: 'other', label: 'Other' }),
]);
const MODES = CUSTOM_MODES.map((m) => m.value);
export const modeLabel = (c) => (c?.mode === 'other' && c.modeOther ? c.modeOther : CUSTOM_MODES.find((m) => m.value === c?.mode)?.label || '');

const filled = (v) => v != null && String(v).trim() !== '';

/** Multipart sends the sub-document as JSON text; accept either. */
function parsed(raw) {
  if (raw == null || raw === '') return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { throw fail('The custom payment could not be read — try again.'); }
}

function text(raw, what, max) {
  if (raw == null) return '';
  if (typeof raw !== 'string' && typeof raw !== 'number') throw fail(`${what} must be text.`);
  // eslint-disable-next-line no-control-regex
  const s = String(raw).normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length > max) throw fail(`Keep ${what.toLowerCase()} under ${max} characters.`);
  return s;
}

/**
 * A typed number with at most `dp` decimals, as an integer of 10^-dp units
 * ("12.5", dp 2 → 1250). Strings are parsed exactly, so 0.1 + 0.2 never drifts.
 */
function units(raw, dp, what, { min, max, allowNegative = false } = {}) {
  const s = typeof raw === 'number' ? String(raw) : String(raw ?? '').trim().replace(/,/g, '');
  const m = new RegExp(`^(-)?(\\d+)(?:\\.(\\d{0,${dp}}))?$`).exec(s);
  if (!m || (m[1] && !allowNegative)) {
    throw fail(`${what}: enter a number${dp ? ` (up to ${dp} decimal${dp > 1 ? 's' : ''})` : ''}${allowNegative ? '' : ', not below 0'}.`);
  }
  const n = (Number(m[2]) * 10 ** dp + Number((m[3] || '').padEnd(dp, '0') || 0)) * (m[1] ? -1 : 1);
  if (!Number.isSafeInteger(n)) throw fail(`${what} looks too large — check it.`);
  if (min != null && n < min) throw fail(`${what} must be more than ${min === 1 ? '0' : min / 10 ** dp}.`);
  if (max != null && Math.abs(n) > max) throw fail(`${what} looks too large — check it.`);
  return n;
}

const rupees = (paise) => Math.round(paise) / 100;
const toPaise = (r) => Math.round(Number(r) * 100);
export const inr = (paise) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The figures for clean rows, in paise. Pure: the same rows always give the same
 * total, and the browser's preview (components/payments/customPayment.ts) mirrors it.
 *
 * @param {{ qtyMilli: number, ratePaise: number, gstBp: number, discountPaise: number }[]} rows
 * @param {{ roundOffPaise?: number, extraPaise?: number }} adj
 */
export function computeTotals(rows, { roundOffPaise = 0, extraPaise = 0 } = {}) {
  let subtotal = 0; let discount = 0; let gst = 0;
  const lines = rows.map((r) => {
    // qty is in thousandths: 1.5 × ₹99.99 = 1500 × 9999 / 1000 = 14998.5 → 14999 paise.
    const gross = Math.round((r.qtyMilli * r.ratePaise) / 1000);
    const taxable = gross - r.discountPaise;
    const tax = Math.round((taxable * r.gstBp) / 10000);
    subtotal += gross; discount += r.discountPaise; gst += tax;
    return { grossPaise: gross, taxablePaise: taxable, gstPaise: tax, totalPaise: taxable + tax };
  });
  const totalPaise = subtotal - discount + gst + roundOffPaise + extraPaise;
  return { lines, subtotalPaise: subtotal, discountPaise: discount, gstPaise: gst, roundOffPaise, extraPaise, totalPaise };
}

function cleanDay(raw, today) {
  const s = String(raw ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const t = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
  if (!m || Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) throw fail('Pick the date of the payment.');
  const now = Date.parse(`${today}T00:00:00Z`);
  // A cheque may be dated ahead; more than a month ahead is a typo.
  if (t - now > 31 * DAY_MS) throw fail('The payment date is more than a month ahead — check it.');
  if (now - t > MAX_AGE_DAYS * DAY_MS) throw fail(`The payment date is more than ${MAX_AGE_DAYS} days ago — check it.`);
  return s;
}

const blankRow = (r) => !filled(r?.description) && !filled(r?.qty) && !filled(r?.rate) && !filled(r?.discount);

function cleanRow(raw, i) {
  const n = `Row ${i + 1}`;
  const description = text(raw.description, `${n} description`, TEXT_MAX);
  if (description.length < 2) throw fail(`${n}: say what it is for.`);
  const qtyMilli = units(filled(raw.qty) ? raw.qty : '1', 3, `${n} quantity`, { min: 1, max: MAX_QTY * 1000 });
  const ratePaise = units(raw.rate, 2, `${n} rate`, { max: MAX_TOTAL_PAISE });
  const gstBp = filled(raw.gstPct) ? units(raw.gstPct, 2, `${n} GST %`, { max: MAX_GST_PCT * 100 }) : 0;
  const discountPaise = filled(raw.discount) ? units(raw.discount, 2, `${n} discount`, { max: MAX_TOTAL_PAISE }) : 0;
  const gross = Math.round((qtyMilli * ratePaise) / 1000);
  if (discountPaise > gross) throw fail(`${n}: the discount (${inr(discountPaise)}) is more than the row amount (${inr(gross)}).`);
  return { description, qtyMilli, ratePaise, gstBp, discountPaise };
}

/**
 * A custom payment's details and its amount — the server's own figure.
 *
 * @param {object} raw   `input.custom` (object or JSON text): on, mode, modeOther, label,
 *                       rows[{ description, qty, rate, gstPct, discount }], roundOff,
 *                       extraLabel, extra, clientTotal
 * @param {object} opts
 * @param {object|null} opts.current  the stored `custom` (an edit): a date not changed stays,
 *                                    however old it now is
 * @param {string} [opts.today]       IST 'YYYY-MM-DD' (tests)
 * @returns {{ custom: object, amount: number }}  `amount` in rupees (2 decimals)
 */
export function cleanCustom(raw, { current = null, today = formatIsoDateIST(new Date()) } = {}) {
  const input = parsed(raw);
  const on = filled(input.on) && input.on !== current?.on ? cleanDay(input.on, today) : (current?.on || cleanDay(input.on, today));
  const mode = filled(input.mode) ? String(input.mode) : '';
  if (!MODES.includes(mode)) throw fail(`Choose the payment mode: ${CUSTOM_MODES.map((m) => m.label).join(', ')}.`);
  const modeOther = mode === 'other' ? text(input.modeOther, 'The payment mode', LABEL_MAX) : '';
  if (mode === 'other' && modeOther.length < 2) throw fail('Say how it was paid (payment mode “Other”).');
  const label = text(input.label, 'The category', LABEL_MAX);
  if (label.length < 2) throw fail('Type a category for this payment (e.g. “Office repair”).');

  const given = Array.isArray(input.rows) ? input.rows.filter((r) => r && typeof r === 'object' && !blankRow(r)) : [];
  if (!given.length) throw fail('Add at least one row: what it is for, quantity and rate.');
  if (given.length > MAX_ROWS) throw fail(`At most ${MAX_ROWS} rows on one payment — split it into two.`);
  const rows = given.map(cleanRow);

  const roundOffPaise = filled(input.roundOff) ? units(input.roundOff, 2, 'Round-off', { allowNegative: true, max: MAX_ROUND_OFF_PAISE }) : 0;
  const extraPaise = filled(input.extra) ? units(input.extra, 2, 'The extra charge / deduction', { allowNegative: true, max: MAX_TOTAL_PAISE }) : 0;
  const extraLabel = extraPaise ? text(input.extraLabel, 'The extra line’s name', LABEL_MAX) : '';
  if (extraPaise && extraLabel.length < 2) throw fail('Name the extra charge / deduction (e.g. “Delivery” or “TDS”).');

  const t = computeTotals(rows, { roundOffPaise, extraPaise });
  if (t.totalPaise < 100) throw fail(`The total comes to ${inr(t.totalPaise)} — it must be at least ₹1.`);
  if (t.totalPaise > MAX_TOTAL_PAISE) throw fail('That total looks too large — check the rows.');
  // The total the screen showed: a different figure is refused, never silently replaced.
  if (filled(input.clientTotal)) {
    const shown = toPaise(input.clientTotal);
    if (!Number.isFinite(shown) || shown !== t.totalPaise) {
      throw fail(`The total does not match: the server worked out ${inr(t.totalPaise)}, but the form showed ${Number.isFinite(shown) ? inr(shown) : 'something else'}. Check the rows and send again.`);
    }
  }

  const custom = {
    on, mode, modeOther, label,
    rows: rows.map((r, i) => ({
      description: r.description,
      qty: r.qtyMilli / 1000,
      rate: rupees(r.ratePaise),
      gstPct: r.gstBp / 100,
      discount: rupees(r.discountPaise),
      gst: rupees(t.lines[i].gstPaise),
      amount: rupees(t.lines[i].totalPaise),
    })),
    subtotal: rupees(t.subtotalPaise),
    discount: rupees(t.discountPaise),
    gst: rupees(t.gstPaise),
    roundOff: rupees(roundOffPaise),
    extraLabel,
    extra: rupees(extraPaise),
    total: rupees(t.totalPaise),
  };
  return { custom, amount: custom.total };
}

/** The parts an edit compares (what changes the record). */
export const customDiffKey = (c) => (c ? JSON.stringify([
  c.on, c.mode, c.modeOther || '', c.label,
  (c.rows || []).map((r) => [r.description, r.qty, r.rate, r.gstPct, r.discount]),
  c.roundOff || 0, c.extraLabel || '', c.extra || 0,
]) : '');

/** "Office repair · 3 rows · Cash" — for the edit history and chat. */
export const customSummary = (c) => (c ? [c.label, `${(c.rows || []).length} row${(c.rows || []).length === 1 ? '' : 's'}`, modeLabel(c), c.on].filter(Boolean).join(' · ') : '');

/** The custom block as the panel shows it. */
export const shapeCustom = (c) => (c?.label ? {
  on: c.on, mode: c.mode, modeLabel: modeLabel(c), modeOther: c.modeOther || '', label: c.label,
  rows: (c.rows || []).map((r) => ({
    description: r.description, qty: r.qty, rate: r.rate, gstPct: r.gstPct, discount: r.discount, gst: r.gst, amount: r.amount,
  })),
  subtotal: c.subtotal, discount: c.discount, gst: c.gst, roundOff: c.roundOff, extraLabel: c.extraLabel || '', extra: c.extra, total: c.total,
} : null);

/** What the form needs: the modes and the limits. */
export const customOptions = () => ({
  modes: CUSTOM_MODES.map((m) => ({ ...m })),
  maxRows: MAX_ROWS,
  maxRoundOff: MAX_ROUND_OFF_PAISE / 100,
  gstRates: [0, 5, 12, 18, 28],
});
