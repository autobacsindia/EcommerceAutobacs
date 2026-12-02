'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Search, X } from 'lucide-react';
import { errorMessage } from './api';
import { creditKeys, searchCreditProducts, MAX_CREDIT_PRODUCTS, type CreditProduct } from './credit';

const input = 'w-full rounded-lg border border-gray-300 py-2 pl-8 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

/** The typed text, once typing pauses — one search per pause, not per key. */
function useSettled(value: string, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/**
 * Pick the product(s) a supplier credit is about — by name or SKU, from the
 * catalogue search (never a typed id). The server checks each one again.
 *   "floor mat" → Floor mat set (SKU FM1) → picked
 */
export function CreditProductPicker({ picked, onChange, id = 'credit-products' }: {
  picked: CreditProduct[];
  onChange: (next: CreditProduct[]) => void;
  id?: string;
}) {
  const [text, setText] = useState('');
  const q = useSettled(text.trim());
  const full = picked.length >= MAX_CREDIT_PRODUCTS;
  const search = useQuery({
    queryKey: creditKeys.productSearch(q),
    queryFn: () => searchCreditProducts(q),
    enabled: q.length >= 2 && !full,
    staleTime: 30 * 1000,
  });
  const hits = (search.data?.products ?? []).filter((p) => !picked.some((x) => x.id === p.id));

  return (
    <div className="space-y-1.5">
      {picked.length > 0 && (
        <ul aria-label="Products picked" className="flex flex-wrap gap-1.5">
          {picked.map((p) => (
            <li key={p.id} className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs text-gray-900">
              {p.name}{p.sku && <span className="text-gray-500">· {p.sku}</span>}
              <button type="button" aria-label={`Remove ${p.name}`} onClick={() => onChange(picked.filter((x) => x.id !== p.id))}
                className="ml-0.5 text-blue-700 hover:text-blue-900"><X className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      {full ? (
        <p className="text-xs text-gray-500">{MAX_CREDIT_PRODUCTS} products is the most one entry can name.</p>
      ) : (
        <>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
            <input id={id} className={input} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off"
              placeholder="Product name or SKU" aria-describedby={`${id}-hint`} />
          </div>
          <p id={`${id}-hint`} className="sr-only">Type at least 2 characters to search products.</p>
          {q.length >= 2 && (
            <div className="rounded-lg border border-gray-200 bg-white text-sm" role="listbox" aria-label="Matching products">
              {search.isFetching && !hits.length ? (
                <p className="flex items-center gap-2 px-3 py-2 text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Searching…</p>
              ) : search.isError ? (
                <p role="alert" className="px-3 py-2 text-red-700">{errorMessage(search.error, 'Could not search products.')}</p>
              ) : hits.length === 0 ? (
                <p className="px-3 py-2 text-gray-500">No product matches “{q}”.</p>
              ) : hits.map((p) => (
                <button key={p.id} type="button" role="option" aria-selected={false}
                  onClick={() => { onChange([...picked, { id: p.id, name: p.name, sku: p.sku }]); setText(''); }}
                  className="flex w-full items-center gap-2 border-b border-gray-100 px-3 py-2 text-left last:border-0 hover:bg-blue-50">
                  <span className="font-medium text-gray-900">{p.name}</span>
                  {p.sku && <span className="ml-auto text-xs text-gray-500">{p.sku}</span>}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
