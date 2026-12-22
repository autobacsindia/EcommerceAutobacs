/**
 * The supplier's monthly statement (Autobacs Partner app, 2026-12-22): what we paid
 * them in one India month, their bills dated in it, and what is still owed today.
 * READ ONLY, from the same records and views as "My payments" (payments.js), so the
 * two can never disagree.
 *
 * Money rules: integer paise of each payment's OWN currency; totals are per
 * currency and never added across currencies; an unknown amount is shown as "not
 * entered" and counted, never as 0.
 *
 * "Credit" is money the supplier owes US (a refund due); it is set off against payments.
 *
 * Sharing: like printed labels, the app asks for a 10-minute signed link and the
 * phone's browser opens the PDF or CSV. The link holds only the account id and the
 * month; the account is checked again when it is opened.
 */
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import PDFDocument from 'pdfkit';
import paymentRequestRepository from '../../repositories/paymentRequestRepository.js';
import supplierBillRepository from '../../repositories/supplierBillRepository.js';
import accounts, { SUPPLIER_ACCOUNT_STATUS as S } from '../../repositories/supplierAccountRepository.js';
import { rolesOf } from '../../utils/partnerRoles.js';
import { getActiveSecrets, getPrimarySecret } from '../../utils/jwtSecretManager.js';
import { pdfFonts } from '../invoiceService.js';
import { STATEMENT_KEY_LABEL, STATEMENT_LINK_AUDIENCE, STATEMENT_LINK_TTL_SECONDS, STATEMENT_MAX_ROWS } from '../../config/supplierPortal.js';
import { monthRange } from './expenses.js';
import { billView, paymentView, summary } from './payments.js';
import { istStart, istToday } from './reports.js';
import { fail } from './errors.js';
import { onlyKeys, oneOf } from './validate.js';

const FORMATS = Object.freeze(['pdf', 'csv']);
const NO_DUE_DATE = '9999-12-31';

function parseMonth(value, now) {
  const month = value === undefined || value === '' ? istToday(now).slice(0, 7) : value;
  const range = monthRange(month); // 400 on anything but a real YYYY-MM
  if (month > istToday(now).slice(0, 7)) throw fail(400, 'INVALID_FIELD', 'That month has not started yet.', { field: 'month' });
  return { month, ...range };
}

/** A payment as "My payments" shows it, but with an amount nobody entered as null, not 0. */
function lineOf(r) {
  const v = paymentView(r);
  const known = v.currency === 'INR' || r.foreignAmount != null || r.payment?.fromAccount?.amount != null;
  return {
    id: v.id, number: v.number, paidAt: v.paidAt, reference: v.reference, orderNumber: v.orderNumber, currency: v.currency,
    amountPaise: known ? v.amountPaise : null, creditUsedPaise: v.creditUsedPaise, byCredit: v.byCredit,
  };
}

/** Per currency, rupees first. */
export function totalsOf(lines) {
  const by = new Map();
  for (const l of lines) {
    const t = by.get(l.currency) || { currency: l.currency, payments: 0, paidPaise: 0, creditUsedPaise: 0, amountMissing: 0 };
    t.payments += 1;
    t.paidPaise += l.amountPaise ?? 0;
    t.creditUsedPaise += l.creditUsedPaise;
    if (l.amountPaise === null) t.amountMissing += 1;
    by.set(l.currency, t);
  }
  return [...by.values()].sort((a, b) => (b.currency === 'INR') - (a.currency === 'INR') || a.currency.localeCompare(b.currency));
}

/** GET /partner/payments/statement?month=YYYY-MM */
export async function statement(account, { month: monthIn } = {}, now = new Date()) {
  const { month, from, to } = parseMonth(monthIn, now);
  if (!account.supplierId) return { linked: false, month };
  const [rows, billRows, today] = await Promise.all([
    paymentRequestRepository.paidToSupplierBetween(account.supplierId, istStart(from), istStart(to), STATEMENT_MAX_ROWS + 1),
    supplierBillRepository.datedForSupplier(account.supplierId, from, to, STATEMENT_MAX_ROWS + 1),
    summary(account),
  ]);
  const payments = rows.slice(0, STATEMENT_MAX_ROWS).map(lineOf);
  const bills = billRows.slice(0, STATEMENT_MAX_ROWS).map((b) => {
    const v = billView(b);
    return { ...v, dueDate: v.dueDate === NO_DUE_DATE ? '' : v.dueDate };
  });
  return {
    linked: true,
    month,
    asOf: istToday(now),
    payments,
    totals: totalsOf(payments),
    bills,
    billsTotalPaise: bills.reduce((n, b) => n + (b.amountPaise ?? 0), 0),
    billsAmountMissing: bills.filter((b) => b.amountPaise === null).length,
    more: rows.length > STATEMENT_MAX_ROWS || billRows.length > STATEMENT_MAX_ROWS,
    // As of today, not of the month's end: what is open now.
    owedNow: { totalPaise: today.owed.totalPaise, more: today.owed.more, amountMissing: today.owed.amountMissing },
    creditNow: today.credit,
  };
}

// ── the 10-minute link ──────────────────────────────────────────────────────
const deriveKey = (secret) => crypto.createHmac('sha256', secret).update(STATEMENT_KEY_LABEL).digest('hex');
const expired = () => fail(410, 'LINK_EXPIRED', 'This statement link has expired. Open Payments in the app again.');

/** POST /partner/payments/statement/link { month, format } */
export async function link(account, body, now = new Date()) {
  onlyKeys(body, ['month', 'format']);
  const format = oneOf(body.format, 'Format', FORMATS);
  const { month } = parseMonth(body.month, now);
  if (!account.supplierId) throw fail(409, 'NOT_LINKED', 'Your account is not linked to our payment records yet.');
  const { secret, kid } = getPrimarySecret();
  const token = jwt.sign({ sid: String(account._id), sv: account.sessionVersion || 0, m: month, f: format }, deriveKey(secret), {
    algorithm: 'HS256', audience: STATEMENT_LINK_AUDIENCE, expiresIn: STATEMENT_LINK_TTL_SECONDS, header: { kid },
  });
  return {
    path: `/partner/payments/statement/file?t=${encodeURIComponent(token)}`,
    expiresAt: new Date(Date.now() + STATEMENT_LINK_TTL_SECONDS * 1000).toISOString(),
  };
}

/** GET /partner/payments/statement/file?t= — the signed link is the key. */
export async function file(token) {
  let d;
  try {
    const kid = jwt.decode(token, { complete: true })?.header?.kid || 'current';
    const base = getActiveSecrets().find((s) => s.version === kid);
    d = jwt.verify(token, deriveKey(base.secret), { algorithms: ['HS256'], audience: STATEMENT_LINK_AUDIENCE });
  } catch {
    throw expired();
  }
  const account = await accounts.findById(d.sid);
  if (!account || ![S.APPROVED, S.SUSPENDED].includes(account.status) || (account.sessionVersion || 0) !== d.sv || !rolesOf(account).warehouse) {
    throw fail(401, 'SIGNED_OUT', 'Please sign in to the app again and reopen Payments.');
  }
  const data = await statement(account, { month: d.m });
  if (!data.linked) throw expired();
  const name = `autobacs-payments-${d.m}.${d.f}`;
  return d.f === 'csv'
    ? { body: Buffer.from(toCsv(data), 'utf8'), type: 'text/csv; charset=utf-8', name, disposition: 'attachment' }
    : { body: await toPdf(data, account.companyName), type: 'application/pdf', name, disposition: 'inline' };
}

// ── files ───────────────────────────────────────────────────────────────────
const plain = (paise) => (paise === null ? '' : (paise / 100).toFixed(2));
const istDay = (iso) => (iso ? istToday(new Date(iso)) : '');
/** One CSV cell. A leading = + - @ would run as a formula in Excel, so it gets a ' in front. */
export const cell = (v) => {
  const s = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(s) {
  const rows = [['Type', 'Date', 'Number', 'Bill no. / UTR', 'Order', 'Currency', 'Amount', 'Set off against what you owed us', 'Paid so far', 'Still owed']];
  for (const p of s.payments) {
    rows.push(['Payment', istDay(p.paidAt), p.number, p.reference || (p.byCredit ? 'Set off, no transfer' : ''), p.orderNumber, p.currency, plain(p.amountPaise), plain(p.creditUsedPaise), '', '']);
  }
  for (const b of s.bills) rows.push(['Bill', b.billDate, b.number, b.billNumber, b.orderNumber, 'INR', plain(b.amountPaise), '', plain(b.paidPaise), plain(b.owedPaise)]);
  for (const t of s.totals) rows.push(['Total paid', '', '', '', '', t.currency, plain(t.paidPaise), plain(t.creditUsedPaise), '', '']);
  rows.push([`Owed to you on ${s.asOf}`, '', '', '', '', 'INR', plain(s.owedNow.totalPaise), '', '', '']);
  // BOM: Excel then reads names in Indian scripts correctly.
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

const money = (paise, currency) => {
  if (paise === null) return 'Not entered';
  const n = (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'INR' ? `${pdfFonts.CURRENCY}${n}` : `${currency} ${n}`;
};
const monthName = (month) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortDay = (ymd) => (ymd ? new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '-');

export function toPdf(s, companyName) {
  const { FONT, FONT_BOLD } = pdfFonts;
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `Payments ${monthName(s.month)}`, Author: 'Autobacs India' } });
  if (pdfFonts.HAS_UNICODE) {
    doc.registerFont('body', pdfFonts.unicodeFonts.regular);
    doc.registerFont('bold', pdfFonts.unicodeFonts.bold);
  }
  const done = new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const left = 40;
  const width = 515;
  const bottom = 780;
  let y = 40;
  const line = (text, { size = 9, bold = false, gap = 4, color = '#111' } = {}) => {
    doc.font(bold ? FONT_BOLD : FONT).fontSize(size).fillColor(color);
    const h = doc.heightOfString(text, { width });
    if (y + h > bottom) { doc.addPage(); y = 40; doc.font(bold ? FONT_BOLD : FONT).fontSize(size).fillColor(color); }
    doc.text(text, left, y, { width });
    y += h + gap;
  };
  const table = (cols, rows) => {
    const row = (cells, bold) => {
      doc.font(bold ? FONT_BOLD : FONT).fontSize(8.5).fillColor(bold ? '#555' : '#111');
      const h = Math.max(...cells.map((c, i) => doc.heightOfString(c || ' ', { width: cols[i].w - 6 })));
      if (y + h + 6 > bottom) {
        doc.addPage();
        y = 40;
        if (!bold) row(cols.map((c) => c.t), true);
        doc.font(bold ? FONT_BOLD : FONT).fontSize(8.5).fillColor(bold ? '#555' : '#111');
      }
      let x = left;
      cells.forEach((c, i) => { doc.text(c || '', x, y + 3, { width: cols[i].w - 6, align: cols[i].r ? 'right' : 'left' }); x += cols[i].w; });
      y += h + 6;
      doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.5).strokeColor('#ddd').stroke();
    };
    row(cols.map((c) => c.t), true);
    rows.forEach((r) => row(r, false));
    y += 12;
  };

  line('Autobacs India', { size: 15, bold: true, gap: 2 });
  line(`Payment statement, ${monthName(s.month)}`, { size: 12, bold: true, gap: 2 });
  line(companyName || '', { size: 10, gap: 14 });

  line('Paid to you this month', { size: 11, bold: true });
  if (s.payments.length) {
    table([{ t: 'Date', w: 50 }, { t: 'Payment', w: 70 }, { t: 'UTR / reference', w: 145 }, { t: 'Order', w: 75 }, { t: 'Set off', w: 80, r: true }, { t: 'Amount', w: 95, r: true }],
      s.payments.map((p) => [
        shortDay(istDay(p.paidAt)), p.number, p.reference || (p.byCredit ? 'Set off, no transfer' : '-'), p.orderNumber || '-',
        p.creditUsedPaise ? money(p.creditUsedPaise, p.currency) : '-', money(p.amountPaise, p.currency),
      ]));
    for (const t of s.totals) {
      line(`Total paid (${t.currency}): ${money(t.paidPaise, t.currency)}${t.creditUsedPaise ? `, plus ${money(t.creditUsedPaise, t.currency)} set off against what you owed us` : ''}${t.amountMissing ? `. ${t.amountMissing} without an amount` : ''}`, { size: 10, bold: true });
    }
  } else line('No payments this month.', { color: '#555' });
  y += 10;

  line('Your bills dated this month', { size: 11, bold: true });
  if (s.bills.length) {
    table([{ t: 'Date', w: 50 }, { t: 'Our number', w: 70 }, { t: 'Your bill no.', w: 125 }, { t: 'Due', w: 50 }, { t: 'Amount', w: 75, r: true }, { t: 'Paid', w: 70, r: true }, { t: 'Still owed', w: 75, r: true }],
      s.bills.map((b) => [shortDay(b.billDate), b.number, b.billNumber || '-', shortDay(b.dueDate), money(b.amountPaise, 'INR'), money(b.paidPaise, 'INR'), b.owedPaise === null ? '-' : money(b.owedPaise, 'INR')]));
    line(`Total billed: ${money(s.billsTotalPaise, 'INR')}${s.billsAmountMissing ? `. ${s.billsAmountMissing} without an amount` : ''}`, { size: 10, bold: true });
  } else line('No bills dated this month.', { color: '#555' });
  y += 10;

  line(`On ${shortDay(s.asOf)} ${s.asOf.slice(0, 4)}`, { size: 11, bold: true });
  line(`Still owed to you: ${money(s.owedNow.totalPaise, 'INR')}${s.owedNow.more ? ' or more' : ''}${s.owedNow.amountMissing ? `. ${s.owedNow.amountMissing} without an amount` : ''}`, { size: 10 });
  for (const c of s.creditNow) line(`You owe Autobacs: ${money(c.owedToUsPaise, c.currency)}. It is taken off your next payments`, { size: 10 });
  if (s.more) line(`This month has more than ${STATEMENT_MAX_ROWS} entries. Only the first ${STATEMENT_MAX_ROWS} are listed and added up.`, { bold: true });

  const pages = doc.bufferedPageRange().count;
  for (let i = 0; i < pages; i += 1) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // the footer sits in the margin; without this pdfkit adds a page for it
    doc.font(FONT).fontSize(8).fillColor('#777').text(`Page ${i + 1} of ${pages}. A record of payments, not a tax invoice.`, left, 802, { width, align: 'center' });
  }
  doc.end();
  return done;
}
