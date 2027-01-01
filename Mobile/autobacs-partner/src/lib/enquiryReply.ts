/**
 * The enquiry reply form → the API body, checked the same way the server checks
 * it (services/supplierPortal/enquiries.js). Pure, no imports beyond money.ts,
 * so `node --test` runs it directly.
 *
 * A supplier answers each item with: have it (yes) / some of it (partial) / no.
 * "Yes" and "partial" need a price per unit; "no" needs nothing. Prices are the
 * supplier's own price to US (their cost) — never what customers pay.
 */
import { GST_RATES, rupeesToPaise } from './money.ts';

export type Answer = 'yes' | 'partial' | 'no';

export type ItemForm = {
  itemId: string;
  available: Answer | '';
  price: string; // rupees as typed
  gstRate: number | null;
  gstIncluded: boolean;
  dispatchDays: string;
  note: string;
};

export type ReplyBody = {
  quotes: { itemId: string; available: Answer; unitPaise?: number; gstRate?: number; gstIncluded?: boolean; dispatchDays?: number; note?: string }[];
  note?: string;
};

export type ReplyCheck = { ok: true; body: ReplyBody } | { ok: false; errors: Record<string, string>; message: string };

type SavedQuote = { itemId: string; unitPaise: number | null; gstRate: number | null; gstIncluded: boolean; available: string; dispatchDays: number | null; note: string };

/** Prefill the form from a saved reply (or blank for items not answered yet). */
export function formFromReply(itemIds: string[], quotes: SavedQuote[]): ItemForm[] {
  return itemIds.map((itemId) => {
    const q = quotes.find((x) => x.itemId === itemId);
    const p = q?.unitPaise;
    return {
      itemId,
      available: q && ['yes', 'partial', 'no'].includes(q.available) ? (q.available as Answer) : '',
      price: p == null ? '' : p % 100 === 0 ? String(p / 100) : `${Math.trunc(p / 100)}.${String(p % 100).padStart(2, '0')}`,
      gstRate: q?.gstRate ?? 18,
      gstIncluded: q?.gstIncluded ?? false,
      dispatchDays: q?.dispatchDays == null ? '' : String(q.dispatchDays),
      note: q?.note ?? '',
    };
  });
}

/** Every item answered "no" — the one-tap "Can't supply" reply. */
export function cannotSupply(itemIds: string[]): ReplyBody {
  return { quotes: itemIds.map((itemId) => ({ itemId, available: 'no' as const })) };
}

export function buildReply(forms: ItemForm[], note: string): ReplyCheck {
  const errors: Record<string, string> = {};
  const quotes: ReplyBody['quotes'] = [];
  for (const f of forms) {
    if (!f.available) continue; // not answered: left out
    if (f.available === 'no') {
      quotes.push({ itemId: f.itemId, available: 'no', ...(f.note.trim() ? { note: f.note.trim().slice(0, 300) } : {}) });
      continue;
    }
    const price = rupeesToPaise(f.price);
    if (!price.ok) {
      errors[f.itemId] = f.price.trim() === '' ? 'Enter your price per unit' : price.error.replace('Cost', 'Price');
      continue;
    }
    let days: number | undefined;
    if (f.dispatchDays.trim() !== '') {
      const n = Number(f.dispatchDays.trim());
      if (!Number.isInteger(n) || n < 0 || n > 365) {
        errors[f.itemId] = 'Dispatch days: a whole number from 0 to 365';
        continue;
      }
      days = n;
    }
    const gst = f.gstRate != null && (GST_RATES as readonly number[]).includes(f.gstRate) ? f.gstRate : undefined;
    quotes.push({
      itemId: f.itemId,
      available: f.available,
      unitPaise: price.paise,
      ...(gst !== undefined ? { gstRate: gst } : {}),
      gstIncluded: f.gstIncluded,
      ...(days !== undefined ? { dispatchDays: days } : {}),
      ...(f.note.trim() ? { note: f.note.trim().slice(0, 300) } : {}),
    });
  }
  if (Object.keys(errors).length) return { ok: false, errors, message: 'Check the items marked in red.' };
  if (!quotes.length) return { ok: false, errors, message: 'Answer at least one item.' };
  const n = note.trim().slice(0, 500);
  return { ok: true, body: n ? { quotes, note: n } : { quotes } };
}

/** Shown on a closed enquiry. Thanks only someone who did reply. */
export const closedText = (e: { repliedAt: string | null }): string =>
  e.repliedAt ? 'Our team has closed this enquiry. Thank you for your reply.' : 'Our team has closed this enquiry. You do not need to reply.';
