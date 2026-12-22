/**
 * Quick edit from the product list: price, reorder level and count, without the
 * full editor. Only what really changed is sent. Plain logic; tested without a phone.
 */
import type { Listing, ListingInput } from '../api/types';
import { rupeesToPaise } from '../lib/money.ts';

export type QuickRow = { variantId: string | null; price: string; qty: string };
export type QuickForm = { lowAt: string; price: string; rows: QuickRow[] };
export type QuickCount = { variantId: string | null; qty: number };
export type QuickPlan = { ok: false; error: string } | { ok: true; fields: Partial<ListingInput>; counts: QuickCount[] };

/** `now(variantId)` = units at the chosen godown; an empty quantity box means "not counted, leave it". */
export function quickPlan(l: Listing, form: QuickForm, now: (variantId: string | null) => number): QuickPlan {
  const fields: Partial<ListingInput> = {};
  const price = rupeesToPaise(form.price);
  if (!price.ok) return { ok: false, error: price.error.replace('cost', 'price').replace('Cost', 'Price') };
  if (price.paise !== l.costPaise) fields.costPaise = price.paise;

  if (form.lowAt && !/^\d{1,7}$/.test(form.lowAt)) return { ok: false, error: 'Reorder level is a whole number.' };
  if (Number(form.lowAt || 0) !== l.stock.lowAt) fields.lowStockAt = Number(form.lowAt || 0);

  const counts: QuickCount[] = [];
  const variants = l.variants.map((v) => ({ id: v.id, name: v.name, sku: v.sku, barcode: v.barcode ?? '', costPaise: v.costPaise }));
  let variantsChanged = false;
  for (const r of form.rows) {
    const v = variants.find((x) => x.id === r.variantId);
    if (v) {
      let cost: number | null = null; // empty = the product's price
      if (r.price.trim()) {
        const p = rupeesToPaise(r.price);
        if (!p.ok) return { ok: false, error: `${v.name}: ${p.error.replace('cost', 'price').replace('Cost', 'Price')}` };
        cost = p.paise;
      }
      if (cost !== v.costPaise) { v.costPaise = cost; variantsChanged = true; }
    }
    if (r.qty === '') continue;
    if (!/^\d{1,7}$/.test(r.qty)) return { ok: false, error: 'Stock is a whole number.' };
    const qty = Number(r.qty);
    if (!l.stock.tracked || qty !== now(r.variantId)) counts.push({ variantId: r.variantId, qty });
  }
  // The whole list goes: the server replaces variants as one set and keeps their stock by id.
  if (variantsChanged) fields.variants = variants;
  return { ok: true, fields, counts };
}
