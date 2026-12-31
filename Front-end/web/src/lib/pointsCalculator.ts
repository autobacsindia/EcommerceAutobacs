/**
 * Points calculator form: what is typed → the query the server answers. No points
 * maths here; the server works out every figure (backend services/incentives/calculator.js).
 */
export interface CalculatorForm {
  amount: string;
  gst: 'included' | 'excluded';
  discount: string;
  special: boolean;
  b2b: boolean;
  priority: string;
  quantity: string;
}

export const EMPTY_FORM: CalculatorForm = { amount: '', gst: 'included', discount: '', special: false, b2b: false, priority: '', quantity: '1' };

/** "₹1,81,820" → "181820": people paste amounts with a sign, commas and spaces. */
export const cleanNumber = (text: string) => text.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '').replace(/%$/, '');

const NUMBER = /^-?(\d+\.?\d*|\.\d+)$/;

/** What is wrong with a typed amount, in plain words; null when it is fine or still empty. */
export function amountProblem(text: string, max?: number): string | null {
  const clean = cleanNumber(text);
  if (!clean) return null;
  if (!NUMBER.test(clean)) return 'Type numbers only, for example 50000.';
  const n = Number(clean);
  if (Math.round(n * 100) <= 0) return 'Enter an amount above zero.';
  if (max && n > max) return `Enter an amount up to ₹${max.toLocaleString('en-IN')}.`;
  return null;
}

export function discountProblem(text: string): string | null {
  const clean = cleanNumber(text);
  if (!clean) return null;
  if (!NUMBER.test(clean) || Number(clean) < 0 || Number(clean) > 99) return 'Enter a discount between 0 and 99.';
  return null;
}

export function quantityProblem(form: CalculatorForm): string | null {
  if (!form.priority) return null;
  return /^\d+$/.test(form.quantity) && Number(form.quantity) >= 1 && Number(form.quantity) <= 1000 ? null : 'Enter units between 1 and 1,000.';
}

/** The query string. A field with a problem is left out, so the level figures still load. */
export function calculatorQuery(form: CalculatorForm, max?: number): string {
  const q = new URLSearchParams();
  const amount = cleanNumber(form.amount);
  const usable = !amountProblem(form.amount, max) && !discountProblem(form.discount) && !quantityProblem(form);
  if (amount && usable) q.set('amount', String(Number(amount)));
  if (form.gst === 'excluded') q.set('gst', 'excluded');
  const discount = cleanNumber(form.discount);
  if (discount && !discountProblem(form.discount) && Number(discount) > 0) q.set('discount', String(Number(discount)));
  if (form.special) q.set('special', '1');
  if (form.b2b) q.set('b2b', '1');
  if (form.priority && !quantityProblem(form)) {
    q.set('priority', form.priority);
    q.set('quantity', form.quantity);
  }
  return q.toString();
}

export interface DiscountStep { label: string; percent: string; keep: number }

/** One button per discount step in the rules. Each fills in the largest discount that step allows. */
export function discountSteps(tiers: { maxPercent: number | null; keep: number }[]): DiscountStep[] {
  return tiers.map((t, i) => {
    const below = i > 0 ? tiers[i - 1].maxPercent ?? 0 : 0;
    if (t.maxPercent === 0) return { label: 'No discount', percent: '', keep: t.keep };
    if (t.maxPercent === null) return { label: `Over ${below}%`, percent: String(below + 1), keep: t.keep };
    return { label: `Up to ${t.maxPercent}%`, percent: String(t.maxPercent), keep: t.keep };
  });
}

/** Is `discount` inside this step? */
export function inStep(discount: string, tiers: { maxPercent: number | null }[], i: number): boolean {
  if (discountProblem(discount)) return false;
  const pct = Number(cleanNumber(discount) || 0);
  const hit = tiers.findIndex((t) => t.maxPercent === null || pct <= t.maxPercent);
  return hit === i;
}
