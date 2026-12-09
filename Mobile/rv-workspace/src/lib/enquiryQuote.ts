/**
 * Typing in what a supplier replied to an enquiry (RV web's quote form):
 * PUT /supplier-enquiries/:id/suppliers/:rowId/quote { quotes: [...], note }.
 * The price goes as the rupees TEXT that was typed — the server turns it into
 * paise, checks GST and works out "best price"; the phone does no money maths.
 * The form opens with exactly what the server holds for that supplier (its paise
 * shown as rupees text by moving the decimal point, never by float maths).
 */
import type { EnquiryFull, EnquirySupplierRow } from '../api/supply';

export const GST_RATES = [0, 5, 12, 18, 28] as const;
export type Available = '' | 'yes' | 'partial' | 'no';
export type QuoteLine = { itemId: string; unitPrice: string; gstRate: number | ''; gstIncluded: boolean; available: Available; dispatchDays: string; note: string };
export type QuoteForm = { lines: QuoteLine[]; note: string };

/** 125050 → "1250.50", 45000 → "450": digits only, no arithmetic on fractions. */
export function paiseText(paise: number | null | undefined): string {
  if (paise == null || !Number.isInteger(paise) || paise < 0) return '';
  const s = String(paise).padStart(3, '0');
  const frac = s.slice(-2);
  return frac === '00' ? s.slice(0, -2) : `${s.slice(0, -2)}.${frac}`;
}

export function quoteForm(e: Pick<EnquiryFull, 'items'>, row: Pick<EnquirySupplierRow, 'quotes' | 'note'>): QuoteForm {
  return {
    note: row.note ?? '',
    lines: e.items.map((it) => {
      const q = row.quotes.find((x) => x.itemId === it.id);
      return {
        itemId: it.id, unitPrice: paiseText(q?.unitPaise), gstRate: q?.gstRate ?? '', gstIncluded: q?.gstIncluded ?? false,
        available: q?.available ?? '', dispatchDays: q?.dispatchDays != null ? String(q.dispatchDays) : '', note: q?.note ?? '',
      };
    }),
  };
}

/** The first thing wrong, in plain words ('' = ready). The server checks again. */
export function quoteProblem(f: QuoteForm, nameOf: (itemId: string) => string): string {
  for (const l of f.lines) {
    const price = l.unitPrice.replace(/[₹,\s]/g, '');
    if (price && (!/^\d+(\.\d{1,2})?$/.test(price) || /^0+(\.0+)?$/.test(price))) return `${nameOf(l.itemId)}: enter the price in rupees, e.g. 1250 or 1250.50.`;
    if (l.dispatchDays.trim() && !/^\d{1,3}$/.test(l.dispatchDays.trim())) return `${nameOf(l.itemId)}: dispatch days should be a whole number from 0 to 365.`;
    if (/^\d+$/.test(l.dispatchDays.trim()) && Number(l.dispatchDays) > 365) return `${nameOf(l.itemId)}: dispatch days should be a whole number from 0 to 365.`;
  }
  return '';
}

/** Exactly RV web's body: every item line, as typed. */
export function quoteBody(f: QuoteForm) {
  return {
    quotes: f.lines.map((l) => ({
      itemId: l.itemId, unitPrice: l.unitPrice.trim(), gstRate: l.gstRate, gstIncluded: l.gstIncluded, available: l.available,
      dispatchDays: l.dispatchDays.trim(), note: l.note.trim(),
    })),
    note: f.note.trim(),
  };
}
