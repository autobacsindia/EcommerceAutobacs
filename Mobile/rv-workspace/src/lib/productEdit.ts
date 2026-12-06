/**
 * Product price + stock editing on the phone — the checks and the PATCH body.
 * Pure, tested in tests/productEdit.test.ts.
 *
 * The server (PATCH /products/:id/price-stock) is the authority; these are its
 * rules repeated so a mistake is caught before sending:
 *   - send only what the person actually changed, plus the `updatedAt` loaded
 *   - a simple product sends top-level price / originalPrice / stock only
 *   - a variable product sends `variants` only, and only the models changed
 *   - originalPrice: null clears the struck-through "was" price
 *   - the "was" price must be higher than the price
 *   - amounts are JSON numbers with at most 2 decimals
 * The phone never works out an amount: it sends what was typed and prints what
 * the server saved.
 */
import { rupees } from './format';

export type PriceStockVariant = {
  id: string;
  label: string;
  sku: string | null;
  price: number;
  originalPrice: number | null;
  saleEndsAt: string | null;
  stock: string;
};

export type PriceStockProduct = {
  id: string;
  name: string;
  slug: string;
  sku: string | null;
  brand: string | null;
  isActive: boolean;
  image: string | null;
  productType: 'simple' | 'variable';
  price: number;
  originalPrice: number | null;
  saleEndsAt: string | null;
  stock: string;
  priceMin: number | null;
  priceMax: number | null;
  variants: PriceStockVariant[];
  stockOptions: string[];
  updatedAt: string;
};

/** What the form holds for one row (the product itself, or one model): text as typed. */
export type RowDraft = { price: string; originalPrice: string; stock: string };
export type ProductDraft = { top: RowDraft; variants: Record<string, RowDraft> };

type RowPatch = { price?: number; originalPrice?: number | null; stock?: string };
export type PriceStockBody = RowPatch & { updatedAt: string; variants?: ({ id: string } & RowPatch)[] };

/** RV web lib/stock.ts STOCK_LABEL, in plain sentence case. */
export const STOCK_LABELS: Record<string, string> = {
  in: 'In stock',
  low: 'Low stock',
  out: 'Out of stock',
  backorder: 'On backorder',
};
export const stockLabel = (s: string | null | undefined): string => (s ? STOCK_LABELS[s] ?? s : '—');

const text = (n: number | null | undefined): string => (typeof n === 'number' && Number.isFinite(n) ? String(n) : '');
const rowOf = (r: { price: number; originalPrice: number | null; stock: string }): RowDraft => ({
  price: text(r.price), originalPrice: text(r.originalPrice), stock: r.stock,
});

/** The form's starting values: exactly what the server sent. */
export function draftOf(p: PriceStockProduct): ProductDraft {
  return { top: rowOf(p), variants: Object.fromEntries(p.variants.map((v) => [v.id, rowOf(v)])) };
}

/** "1,250" / "1250.5" → a number with at most 2 decimals, or null when it is not one. */
export function parseAmount(raw: string): number | null {
  const s = raw.trim().replace(/,/g, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const BAD_AMOUNT = 'Type an amount in rupees, like 1250 or 1249.50.';

type RowResult = { patch: RowPatch; errors: { price?: string; originalPrice?: string; stock?: string }; changes: string[] };

function checkRow(
  saved: { price: number; originalPrice: number | null; stock: string },
  draft: RowDraft,
  stockOptions: string[],
): RowResult {
  const patch: RowPatch = {};
  const errors: RowResult['errors'] = {};
  const changes: string[] = [];

  // Price: changed only when the typed text is a different amount.
  let price = saved.price;
  if (draft.price.trim() !== text(saved.price)) {
    const n = parseAmount(draft.price);
    if (n === null) errors.price = draft.price.trim() ? BAD_AMOUNT : 'The price cannot be empty.';
    else if (n <= 0) errors.price = 'The price must be more than ₹0.';
    else if (n !== saved.price) {
      price = n;
      patch.price = n;
      changes.push(`Price ${rupees(saved.price)} → ${rupees(n)}`);
    }
  }

  // "Was" price: empty means none. Emptying a saved one clears it (null).
  let original = saved.originalPrice;
  const typed = draft.originalPrice.trim();
  if (typed !== text(saved.originalPrice)) {
    if (!typed) {
      original = null;
      patch.originalPrice = null;
      changes.push(`Was price ${rupees(saved.originalPrice)} → removed`);
    } else {
      const n = parseAmount(typed);
      if (n === null) errors.originalPrice = BAD_AMOUNT;
      else if (n !== saved.originalPrice) {
        original = n;
        patch.originalPrice = n;
        changes.push(saved.originalPrice === null ? `Was price added: ${rupees(n)}` : `Was price ${rupees(saved.originalPrice)} → ${rupees(n)}`);
      }
    }
  }
  // Checked against the values that will stand after the save — but only when this save touches either.
  if (!errors.price && !errors.originalPrice && original !== null && original <= price
    && (patch.price !== undefined || patch.originalPrice !== undefined)) {
    errors.originalPrice = `The was price (${rupees(original)}) must be higher than the price (${rupees(price)}). Raise it, or clear it.`;
  }

  if (draft.stock !== saved.stock) {
    if (!stockOptions.includes(draft.stock)) errors.stock = 'Choose one of the stock choices.';
    else {
      patch.stock = draft.stock;
      changes.push(`Stock ${stockLabel(saved.stock)} → ${stockLabel(draft.stock)}`);
    }
  }
  return { patch, errors, changes };
}

export type EditCheck = {
  /** Keyed 'price' | 'originalPrice' | 'stock' for a simple product, '<variantId>:price' … for a model. */
  errors: Record<string, string>;
  /** Each change in words, for the question before saving. */
  changes: string[];
  /** The exact PATCH body, or null when there is nothing to send or something is wrong. */
  body: PriceStockBody | null;
};

export function checkEdit(p: PriceStockProduct, draft: ProductDraft): EditCheck {
  const errors: Record<string, string> = {};
  const changes: string[] = [];
  let body: PriceStockBody | null = null;

  if (p.productType === 'variable') {
    const variants: ({ id: string } & RowPatch)[] = [];
    for (const v of p.variants) {
      const d = draft.variants[v.id];
      if (!d) continue;
      const r = checkRow(v, d, p.stockOptions);
      for (const [k, m] of Object.entries(r.errors)) if (m) errors[`${v.id}:${k}`] = m;
      for (const c of r.changes) changes.push(`${v.label || 'Model'}: ${c}`);
      if (Object.keys(r.patch).length) variants.push({ id: v.id, ...r.patch });
    }
    if (variants.length) body = { updatedAt: p.updatedAt, variants };
  } else {
    const r = checkRow(p, draft.top, p.stockOptions);
    for (const [k, m] of Object.entries(r.errors)) if (m) errors[k] = m;
    changes.push(...r.changes);
    if (Object.keys(r.patch).length) body = { updatedAt: p.updatedAt, ...r.patch };
  }
  if (Object.keys(errors).length) body = null;
  return { errors, changes, body };
}

/** The question before saving: every change in words, and that the website changes. */
export function saveQuestion(changes: string[]): string {
  return `${changes.join('. ')}. This changes the live website.`;
}

/** Is a timed sale running on the product or any of its models (the server's saleEndsAt is still ahead)? */
export function saleRunning(p: Pick<PriceStockProduct, 'saleEndsAt'> & { variants?: Pick<PriceStockVariant, 'saleEndsAt'>[] }, now: number = Date.now()): boolean {
  const ahead = (iso: string | null | undefined) => !!iso && Date.parse(iso) > now;
  return ahead(p.saleEndsAt) || (p.variants ?? []).some((v) => ahead(v.saleEndsAt));
}

/** A list row's price, as RV web's product table prints it: the server's price, or its range for a variable product. */
export function listPrice(p: { price?: number | null; productType?: string; priceMin?: number | null; priceMax?: number | null }): string {
  if (p.productType === 'variable' && p.priceMin != null && p.priceMax != null && p.priceMin !== p.priceMax) {
    return `${rupees(p.priceMin)} – ${rupees(p.priceMax)}`;
  }
  return rupees(p.price);
}
