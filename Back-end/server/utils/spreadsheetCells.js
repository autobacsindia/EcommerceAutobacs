/**
 * Cell formatting shared by the CSV and .xlsx order exports
 * (services/orderExportService.js).
 *
 * A column declares a `type` — text, money, int or date — and each writer turns
 * the raw value into its own cell. Dates are always shown in IST: the team, the
 * CEO and the bank all read Indian time, and a UTC timestamp in a report is how
 * a 11:30 pm order lands on the wrong day.
 */

const IST_OFFSET_MS = 330 * 60 * 1000;

/**
 * CSV/formula injection guard (OWASP). A text cell that starts with = + - @ (or a
 * tab / carriage return, which some spreadsheet apps strip before evaluating) is
 * run as a formula when the CSV is opened in Excel or Sheets — a customer who
 * types `=HYPERLINK(...)` into their name must not get a live link in the CEO's
 * report. Prefixing a single quote makes the app read the cell as plain text.
 *
 * Only text goes through here: real numbers (a negative amount) are written as
 * numbers and are never a formula.
 */
export function neutraliseFormula(value) {
  const s = value == null ? '' : String(value);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/** "2026-11-02 14:30" in IST, or '' — sortable and comma-free. */
export function istDateTime(value) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');
}

/** The Excel serial number for an instant, shifted to IST wall-clock time. */
export function excelSerialIST(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  // Excel day 0 is 1899-12-30; 25569 days separate it from the Unix epoch.
  return (d.getTime() + IST_OFFSET_MS) / 86_400_000 + 25569;
}

/** Rupees to two decimals, or null for "no figure" (never NaN in a report). */
export function money(value) {
  const n = Number(value);
  if (value == null || value === '' || !Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

const CSV_SPECIAL = /[",\r\n]/;

/** One CSV field, already typed: quoted only when it has to be. */
function csvField(type, value) {
  if (type === 'date') return istDateTime(value);
  if (type === 'money') {
    const m = money(value);
    return m == null ? '' : m.toFixed(2);
  }
  if (type === 'int') return Number.isFinite(Number(value)) && value !== null && value !== '' ? String(Math.trunc(Number(value))) : '';
  const s = neutraliseFormula(value);
  return CSV_SPECIAL.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A whole CSV line (CRLF, what Excel expects) for a row against its columns. */
export function csvLine(columns, row) {
  return `${columns.map((c) => csvField(c.type, c.get(row))).join(',')}\r\n`;
}

/** The header line. Headers are ours, but run through the same guard anyway. */
export function csvHeader(columns) {
  return `${columns.map((c) => csvField('text', c.header)).join(',')}\r\n`;
}

/** UTF-8 byte-order mark: without it Excel opens ₹ and Malayalam names as mojibake. */
export const CSV_BOM = '\uFEFF';
