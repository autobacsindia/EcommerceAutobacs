'use client';

import { useEffect, useState, type KeyboardEvent } from 'react';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { useAuth } from '@/context/AuthContext';

interface TradeBreak { minQty: number; price: number }
interface TradeEntry { price: number | null; breaks: TradeBreak[] }
export interface TradePrice extends TradeEntry { variants: (TradeEntry & { variantId: string })[] }

/** A saved model of this product (has an id), with the price typed in the editor. */
export interface TradePanelModel { _id: string; label: string; price: number }

interface Row { price: string; breaks: { qty: string; price: string }[] }
const EMPTY: Row = { price: '', breaks: [] };
/** The key of the product's own row (a product without models). */
const PRODUCT = 'product';
const MAX_BREAKS = 5; // the server checks this too (utils/tradePrice.js)

const toRow = (e: TradeEntry): Row => ({
  price: e.price != null ? String(e.price) : '',
  breaks: e.breaks.map((b) => ({ qty: String(b.minQty), price: String(b.price) })),
});
const toRows = (t: TradePrice): Record<string, Row> => ({
  [PRODUCT]: toRow(t),
  ...Object.fromEntries(t.variants.map((v) => [v.variantId, toRow(v)])),
});
// Sent as typed: the server validates and says what is wrong. Empty lines are dropped.
const toBody = (r: Row) => ({
  price: r.price.trim(),
  breaks: r.breaks.filter((b) => b.qty.trim() || b.price.trim()).map((b) => ({ minQty: b.qty.trim(), price: b.price.trim() })),
});

// This panel sits inside the product form; Enter must not save the product.
const noSubmit = (e: KeyboardEvent) => { if (e.key === 'Enter') e.preventDefault(); };
const inputClass = 'w-28 rounded border border-gray-300 px-2 py-2 text-sm';

/**
 * The Carkart (wholesale) trade price of one product, or of each of its models, with
 * optional lower prices for bigger quantities. Admin only: the marketing team, who can
 * open this page too, sees nothing here and the server refuses them. Saved on its own
 * button through its own endpoint, never with the product.
 */
export default function TradePricePanel({ productId, models = [], hasModels = false }: {
  productId: string;
  models?: TradePanelModel[];
  hasModels?: boolean;
}) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [rows, setRows] = useState<Record<string, Row> | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isAdmin || !productId) return undefined;
    let cancelled = false;
    setLoadFailed(false);
    apiClient.get<{ tradePrice: TradePrice }>(API_ENDPOINTS.PRODUCT_TRADE_PRICE(productId))
      .then((res) => { if (!cancelled) setRows(toRows(res.tradePrice)); })
      .catch(() => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
  }, [isAdmin, productId, attempt]);

  if (!isAdmin) return null;

  const change = (key: string, next: Row) => {
    setRows((r) => ({ ...(r ?? {}), [key]: next }));
    setMessage(null);
  };

  const save = async () => {
    if (!rows) return;
    setBusy(true);
    setMessage(null);
    try {
      const body = hasModels
        ? { variants: models.map((m) => ({ variantId: m._id, ...toBody(rows[m._id] ?? EMPTY) })) }
        : toBody(rows[PRODUCT] ?? EMPTY);
      const res = await apiClient.put<{ tradePrice: TradePrice }>(API_ENDPOINTS.PRODUCT_TRADE_PRICE(productId), body);
      setRows(toRows(res.tradePrice));
      setMessage({ ok: true, text: 'Trade price saved.' });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'Could not save. Please try again.' });
    } finally {
      setBusy(false);
    }
  };

  const fields = (key: string, name: string) => {
    const row = rows?.[key] ?? EMPTY;
    const setBreak = (i: number, patch: Partial<Row['breaks'][number]>) => change(key, {
      ...row, breaks: row.breaks.map((b, n) => (n === i ? { ...b, ...patch } : b)),
    });
    return (
      <div className="space-y-2">
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-gray-700">Trade price ₹</span>
          <input
            type="text" inputMode="decimal" aria-label={`Trade price for ${name}`} value={row.price}
            onChange={(e) => change(key, { ...row, price: e.target.value })} onKeyDown={noSubmit}
            placeholder="Ask for price" className={inputClass}
          />
        </label>
        {row.breaks.map((b, i) => (
          // Rows have no id of their own and are only added at, or removed from, this list.
          <div key={i} className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
            <input
              type="text" inputMode="numeric" aria-label={`Quantity ${i + 1} for ${name}`} value={b.qty}
              onChange={(e) => setBreak(i, { qty: e.target.value })} onKeyDown={noSubmit} className={`${inputClass} !w-20`}
            />
            <span>or more: ₹</span>
            <input
              type="text" inputMode="decimal" aria-label={`Quantity price ${i + 1} for ${name}`} value={b.price}
              onChange={(e) => setBreak(i, { price: e.target.value })} onKeyDown={noSubmit} className={inputClass}
            />
            <span>each</span>
            <button
              type="button" aria-label={`Remove quantity price ${i + 1} for ${name}`} className="px-2 py-1 text-red-700 hover:underline"
              onClick={() => change(key, { ...row, breaks: row.breaks.filter((_, n) => n !== i) })}
            >
              Remove
            </button>
          </div>
        ))}
        {row.breaks.length < MAX_BREAKS && (
          <button
            type="button" aria-label={`Add a quantity price for ${name}`} className="text-sm text-blue-700 hover:underline"
            onClick={() => change(key, { ...row, breaks: [...row.breaks, { qty: '', price: '' }] })}
          >
            + Add a quantity price
          </button>
        )}
      </div>
    );
  };

  return (
    <section className="mt-6 rounded-lg border border-gray-200 p-4" aria-label="Carkart trade price">
      <h3 className="font-semibold text-gray-900">Carkart trade price</h3>
      <p className="mt-1 text-sm text-gray-600">
        Only Carkart buyers in the Partner app see this. It never shows on the website. Leave it empty and buyers see “Ask for price”. Saved separately from the product.
      </p>

      {loadFailed && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          Could not load the trade price.{' '}
          <button type="button" className="underline" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </p>
      )}
      {!rows && !loadFailed && <p className="mt-3 text-sm text-gray-600">Loading…</p>}

      {rows && (
        <>
          <div className="mt-3">
            {!hasModels && fields(PRODUCT, 'this product')}
            {hasModels && models.length === 0 && <p className="text-sm text-gray-600">Save the product first, then set a trade price on each model.</p>}
            {hasModels && models.length > 0 && (
              <ul className="divide-y divide-gray-100 rounded-lg border border-gray-100 bg-white">
                {models.map((m) => (
                  <li key={m._id} className="flex min-w-0 flex-col gap-2 p-3 sm:flex-row">
                    <div className="min-w-0 text-sm sm:w-56">
                      <div className="truncate font-medium text-gray-900" title={m.label}>{m.label}</div>
                      <div className="text-gray-600">Website: {m.price > 0 ? `₹${m.price.toLocaleString('en-IN')}` : '—'}</div>
                    </div>
                    {fields(m._id, m.label)}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button" onClick={save} disabled={busy || (hasModels && models.length === 0)}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save trade price'}
            </button>
            {message && <span role="status" className={`text-sm ${message.ok ? 'text-green-700' : 'text-red-700'}`}>{message.text}</span>}
          </div>
        </>
      )}
    </section>
  );
}
