// RV Workspace copy of Front-end/web/src/components/payments/customPayment.ts — kept
// identical below this line; tests/customPayment.test.ts fails if the two drift.
/**
 * Custom payment (accounts) — the form's draft and its LIVE PREVIEW of the figures.
 *
 * The server works out every figure itself (Back-end services/customPayment.js) and
 * never trusts this one. The form sends the total it showed (`clientTotal`); if the
 * server's own differs, the save is refused rather than saving a number nobody saw.
 * So this file mirrors the server's rules exactly, in integer paise:
 *
 *   row amount = qty × rate (to the paisa) − discount, + GST % of that (to the paisa)
 *   total      = subtotal − discount + GST + round-off + extra
 */

export type CustomRowDraft = {
  key: string;
  description: string;
  qty: string;
  rate: string;
  gstPct: string;
  discount: string;
};

export type CustomDraft = {
  on: string;
  mode: string;
  modeOther: string;
  label: string;
  rows: CustomRowDraft[];
  roundOff: string;
  extraLabel: string;
  /** + a charge (delivery), − a deduction (TDS). */
  extra: string;
};

/** As the server returns a saved custom payment (shapeCustom). */
export type CustomPayment = {
  on: string; mode: string; modeLabel: string; modeOther: string; label: string;
  rows: { description: string; qty: number; rate: number; gstPct: number; discount: number; gst: number; amount: number }[];
  subtotal: number; discount: number; gst: number; roundOff: number; extraLabel: string; extra: number; total: number;
};

export type CustomOptions = {
  modes: { value: string; label: string }[];
  maxRows: number;
  maxRoundOff: number;
  gstRates: number[];
  /** Category names this person used before, newest first. */
  labels: string[];
};

export const CUSTOM = 'custom';

let seq = 0;
const nextKey = () => { seq += 1; return `row-${seq}`; };

export const emptyRow = (): CustomRowDraft => ({ key: nextKey(), description: '', qty: '1', rate: '', gstPct: '', discount: '' });

export const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export const emptyCustom = (): CustomDraft => ({
  on: todayIST(), mode: '', modeOther: '', label: '', rows: [emptyRow()], roundOff: '', extraLabel: '', extra: '',
});

/** A saved custom payment back into the form (the edit form). */
export const draftFrom = (c: CustomPayment): CustomDraft => ({
  on: c.on, mode: c.mode, modeOther: c.modeOther || '', label: c.label,
  rows: c.rows.map((r) => ({
    key: nextKey(), description: r.description, qty: String(r.qty), rate: String(r.rate),
    gstPct: r.gstPct ? String(r.gstPct) : '', discount: r.discount ? String(r.discount) : '',
  })),
  roundOff: c.roundOff ? String(c.roundOff) : '', extraLabel: c.extraLabel || '', extra: c.extra ? String(c.extra) : '',
});

const filled = (v: string) => v.trim() !== '';

/** "12.5" with up to `dp` decimals → integer of 10^-dp units (exact, no float drift); null if not a number. */
export function units(raw: string, dp: number, allowNegative = false): number | null {
  const s = raw.trim().replace(/,/g, '');
  const m = new RegExp(`^(-)?(\\d+)(?:\\.(\\d{0,${dp}}))?$`).exec(s);
  if (!m || (m[1] && !allowNegative)) return null;
  const n = (Number(m[2]) * 10 ** dp + Number((m[3] || '').padEnd(dp, '0') || 0)) * (m[1] ? -1 : 1);
  return Number.isSafeInteger(n) ? n : null;
}

const blank = (r: CustomRowDraft) => !filled(r.description) && !filled(r.rate) && !filled(r.discount) && (!filled(r.qty) || r.qty.trim() === '1');

export type RowFigures = { grossPaise: number; gstPaise: number; totalPaise: number } | null;

export type CustomFigures = {
  rows: RowFigures[];
  subtotalPaise: number;
  discountPaise: number;
  gstPaise: number;
  roundOffPaise: number;
  extraPaise: number;
  totalPaise: number;
  /** The first thing to fix, as the server would say it; '' when it can be sent. */
  problem: string;
};

/** The live preview. Rows with a mistake show no amount and are left out of the sum (and `problem` says why). */
export function figures(d: CustomDraft, { maxRoundOffPaise = 99 } = {}): CustomFigures {
  let subtotal = 0; let discount = 0; let gst = 0;
  let problem = '';
  const say = (p: string) => { if (!problem) problem = p; };
  let used = 0;
  const rows = d.rows.map((r, i): RowFigures => {
    if (blank(r)) return null;
    used += 1;
    const n = `Row ${i + 1}`;
    const qtyMilli = units(filled(r.qty) ? r.qty : '1', 3);
    const ratePaise = units(r.rate, 2);
    const gstBp = filled(r.gstPct) ? units(r.gstPct, 2) : 0;
    const discPaise = filled(r.discount) ? units(r.discount, 2) : 0;
    if (r.description.trim().length < 2) say(`${n}: say what it is for.`);
    if (qtyMilli == null || qtyMilli < 1) { say(`${n}: the quantity must be more than 0 (up to 3 decimals).`); return null; }
    if (ratePaise == null) { say(`${n}: enter the rate in ₹ (up to 2 decimals).`); return null; }
    if (gstBp == null || gstBp > 10000) { say(`${n}: GST % must be 0 to 100.`); return null; }
    if (discPaise == null) { say(`${n}: the discount must be ₹ (up to 2 decimals).`); return null; }
    const gross = Math.round((qtyMilli * ratePaise) / 1000);
    if (discPaise > gross) { say(`${n}: the discount is more than the row amount.`); return null; }
    const taxable = gross - discPaise;
    const tax = Math.round((taxable * gstBp) / 10000);
    subtotal += gross; discount += discPaise; gst += tax;
    return { grossPaise: gross, gstPaise: tax, totalPaise: taxable + tax };
  });
  if (!used) say('Add at least one row: what it is for, quantity and rate.');
  const roundOff = filled(d.roundOff) ? units(d.roundOff, 2, true) : 0;
  const extra = filled(d.extra) ? units(d.extra, 2, true) : 0;
  if (roundOff == null || Math.abs(roundOff) > maxRoundOffPaise) say(`Round-off must be between −₹${(maxRoundOffPaise / 100).toFixed(2)} and ₹${(maxRoundOffPaise / 100).toFixed(2)}.`);
  if (extra == null) say('The extra charge / deduction must be ₹ (− for a deduction).');
  if (extra && d.extraLabel.trim().length < 2) say('Name the extra charge / deduction (e.g. “Delivery” or “TDS”).');
  const roundOffPaise = roundOff == null || Math.abs(roundOff) > maxRoundOffPaise ? 0 : roundOff;
  const extraPaise = extra ?? 0;
  const totalPaise = subtotal - discount + gst + roundOffPaise + extraPaise;
  if (!problem && totalPaise < 100) say('The total must be at least ₹1.');
  return { rows, subtotalPaise: subtotal, discountPaise: discount, gstPaise: gst, roundOffPaise, extraPaise, totalPaise, problem };
}

/** The whole-rupee round-off that makes the total a round number (within ±₹0.99… only when it is under ₹1 away). */
export function autoRoundOff(d: CustomDraft): string {
  const f = figures({ ...d, roundOff: '' });
  const off = Math.round(f.totalPaise / 100) * 100 - f.totalPaise;
  return off ? (off / 100).toFixed(2) : '';
}

/** Anything the form needs said before sending (the header and the rows). */
export function customProblem(d: CustomDraft, f: CustomFigures): string {
  if (!d.on) return 'Pick the date of the payment.';
  if (!d.mode) return 'Choose the payment mode.';
  if (d.mode === 'other' && d.modeOther.trim().length < 2) return 'Say how it was paid (payment mode “Other”).';
  if (d.label.trim().length < 2) return 'Type a category for this payment (e.g. “Office repair”).';
  return f.problem;
}

/** What the server is sent: the rows as typed, and the total this screen showed. */
export const customPayload = (d: CustomDraft, f: CustomFigures) => ({
  on: d.on,
  mode: d.mode,
  modeOther: d.mode === 'other' ? d.modeOther.trim() : '',
  label: d.label.trim(),
  rows: d.rows.filter((r) => !blank(r)).map((r) => ({
    description: r.description.trim(), qty: r.qty.trim() || '1', rate: r.rate.trim(), gstPct: r.gstPct.trim(), discount: r.discount.trim(),
  })),
  roundOff: d.roundOff.trim(),
  extraLabel: d.extra.trim() ? d.extraLabel.trim() : '',
  extra: d.extra.trim(),
  clientTotal: (f.totalPaise / 100).toFixed(2),
});

export const rupeesText = (paise: number) => `${paise < 0 ? '−' : ''}₹${(Math.abs(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const three = (n: number) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', two(n % 100)].filter(Boolean).join(' ');

/** "Rupees One Thousand Four Hundred Eighty Only" — Indian grouping (lakh, crore). */
export function rupeesInWords(paise: number): string {
  if (!Number.isFinite(paise) || paise <= 0) return '';
  const r = Math.floor(paise / 100);
  const p = paise % 100;
  const parts: string[] = [];
  const crore = Math.floor(r / 10000000);
  const lakh = Math.floor((r % 10000000) / 100000);
  const thousand = Math.floor((r % 100000) / 1000);
  const rest = r % 1000;
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  const rupees = parts.length ? `Rupees ${parts.join(' ')}` : '';
  const paiseText = p ? `${rupees ? ' and ' : ''}${two(p)} Paise` : '';
  return `${rupees}${paiseText} Only`;
}
