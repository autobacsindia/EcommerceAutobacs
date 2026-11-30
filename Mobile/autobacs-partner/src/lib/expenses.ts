/**
 * The supplier's private expenses ledger: labels, month maths and the amount box.
 * Pure and import-free apart from money.ts, so `node --test` runs it directly.
 * Totals shown in the app come from the server's report — nothing is added up here.
 */
import { paiseToInput } from './money.ts';

export const EXPENSE_CATEGORIES = ['purchase', 'rent', 'salaries', 'transport', 'utilities', 'repairs', 'marketing', 'tax', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const EXPENSE_METHODS = ['cash', 'upi', 'bank', 'card', 'cheque', 'other'] as const;
export type ExpenseMethod = (typeof EXPENSE_METHODS)[number];

export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  purchase: 'Stock purchase', rent: 'Rent', salaries: 'Salaries', transport: 'Transport', utilities: 'Power, phone, internet',
  repairs: 'Repairs', marketing: 'Marketing', tax: 'Tax & fees', other: 'Other',
};
export const METHOD_LABEL: Record<ExpenseMethod, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', card: 'Card', cheque: 'Cheque', other: 'Other' };

/** Same ceiling as the API (config/supplierPortal.js MAX_EXPENSE_PAISE = ₹1 crore). */
export const MAX_EXPENSE_PAISE = 1_000_000_000;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Today in India, YYYY-MM-DD (the phone may be set to another zone). */
export function todayIst(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}
export const thisMonth = (now = new Date()) => todayIst(now).slice(0, 7);

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
/** "2026-11" → "Nov 2026"; short: "Nov". */
export function monthLabel(month: string, short = false): string {
  const [y, m] = month.split('-').map(Number);
  return short ? MONTHS[m - 1] : `${MONTHS[m - 1]} ${y}`;
}
/** "2026-11-03" → "3 Nov 2026". */
export function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** Typed date "3/11/2026", "03-11-2026" or "2026-11-03" → "2026-11-03"; null if not a real past-or-today day. */
export function parseDay(input: string, now = new Date()): string | null {
  const s = input.trim();
  let y: number; let m: number; let d: number;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (hit) [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else {
    hit = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
    if (!hit) return null;
    [d, m, y] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  }
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const back = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(back.getTime()) || back.toISOString().slice(0, 10) !== iso || y < 2000) return null;
  return iso > todayIst(now) ? null : iso;
}

export type AmountResult = { ok: true; paise: number } | { ok: false; error: string };
/** "1,500" → 150000; "12.5" → 1250. Digits read as text, never float × 100. */
export function parseAmount(input: string): AmountResult {
  const cleaned = input.replace(/[₹,\s]/g, '');
  if (cleaned === '') return { ok: false, error: 'Enter the amount' };
  const m = /^(\d{1,9})(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!m) return { ok: false, error: 'Enter an amount in rupees, like 1500 or 1500.50' };
  const paise = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  if (paise <= 0) return { ok: false, error: 'Amount must be more than ₹0' };
  if (paise > MAX_EXPENSE_PAISE) return { ok: false, error: 'One expense can be at most ₹1,00,00,000' };
  return { ok: true, paise };
}
export const amountInput = (paise: number) => paiseToInput(paise);

/** Bar heights for the month chart: each month's share of the biggest (0..1). */
export function barShares(totals: number[]): number[] {
  const max = Math.max(0, ...totals);
  return totals.map((t) => (max > 0 ? t / max : 0));
}
