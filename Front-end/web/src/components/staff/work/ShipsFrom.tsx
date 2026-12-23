'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, MapPin } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { errorMessage } from '@/components/staff/sales/types';
import { listShipsFromCities, supplierKeys } from '@/components/payments/suppliers';
import type { WorkOrder, WorkShipsFrom } from './types';

type OrderResponse = { success: boolean; order: WorkOrder };
type Place = WorkShipsFrom['lines'][number]['places'][number];

const keyOf = (itemId: string, p: Place) => `${itemId}|${p.own ? 'own' : p.supplierName}`;

/**
 * Where the order ships from, as the customer reads it. Choosing a supplier tells the
 * customer nothing: the city is filled in from the supplier, and Confirm sends it.
 * The server sends no block at all while the feature is switched off.
 */
export default function ShipsFrom({ order, onDone }: { order: WorkOrder; onDone: (res: OrderResponse) => void }) {
  const s = order.shipsFrom;
  if (!s) return null;
  // Remounted after each confirm, so the boxes always start from what is saved now.
  return <Card key={`${s.rev}|${s.lines.flatMap((l) => l.places.map((p) => `${keyOf(l.itemId, p)}:${p.suggestedCity}`)).join()}`} order={order} s={s} onDone={onDone} />;
}

function Card({ order, s, onDone }: { order: WorkOrder; s: WorkShipsFrom; onDone: (res: OrderResponse) => void }) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cities = useQuery({ queryKey: supplierKeys.cities, queryFn: listShipsFromCities, staleTime: Infinity, enabled: s.canConfirm });
  const names = new Map(order.lines.map((l) => [l.itemId, l.variantLabel ? `${l.name} (${l.variantLabel})` : l.name]));
  const cityOf = (itemId: string, p: Place) => picked[keyOf(itemId, p)] ?? (p.confirmedCity || p.suggestedCity);

  const open = s.lines.filter((l) => l.settable);
  const chosen = open.flatMap((l) => l.places.map((p) => ({ itemId: l.itemId, p, city: cityOf(l.itemId, p) }))).filter((x) => x.city);
  const changed = chosen.filter((x) => x.city !== x.p.confirmedCity);
  const missing = open.some((l) => !l.places.length || l.places.some((p) => !p.confirmedCity));

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      onDone(await apiClient.post<OrderResponse>(`/staff/work/orders/${order.id}/ships-from`, {
        rev: s.rev,
        places: chosen.map(({ itemId, p, city }) => ({ itemId, city, ...(p.own ? { own: true } : { supplierName: p.supplierName }) })),
      }));
    } catch (err) {
      setError(errorMessage(err, 'Could not save where it ships from. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Ships from" className="space-y-3 rounded-lg border border-gray-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-gray-500"><MapPin className="h-3.5 w-3.5" /> Ships from</p>
        {s.canConfirm && missing && <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">City to confirm</span>}
      </div>

      <ul className="space-y-2">
        {s.lines.map((l) => (
          <li key={l.itemId} className="text-sm">
            <p className="font-medium text-gray-900">{names.get(l.itemId) || 'Item'}</p>
            {!l.places.length && <p className="text-xs text-gray-600">{l.settable ? 'Choose the supplier or our warehouse first.' : 'No city was confirmed.'}</p>}
            {l.places.map((p) => {
              const id = `ships-from-${keyOf(l.itemId, p)}`;
              const who = p.own ? 'Our warehouse' : p.supplierName;
              if (!s.canConfirm || !l.settable) {
                return <p key={id} className="text-xs text-gray-600">{who}: {p.confirmedCity || 'city not confirmed'}</p>;
              }
              return (
                <div key={id} className="mt-1 flex flex-wrap items-center gap-2">
                  <label htmlFor={id} className="min-w-[8rem] text-xs text-gray-600">{who}</label>
                  <select id={id} aria-label={`City for ${names.get(l.itemId) || 'item'}, ${who}`} value={cityOf(l.itemId, p)} disabled={busy || !cities.data}
                    onChange={(e) => setPicked({ ...picked, [keyOf(l.itemId, p)]: e.target.value })}
                    className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100">
                    <option value="">Choose city</option>
                    {(cities.data?.cities ?? [cityOf(l.itemId, p)].filter(Boolean)).map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  {p.confirmedCity && cityOf(l.itemId, p) === p.confirmedCity && <span className="text-xs font-medium text-green-700">Confirmed</span>}
                  {!p.own && !p.suggestedCity && (
                    <span className="text-xs text-amber-800">
                      No city saved for this supplier. Add it in Suppliers to fill this in next time.
                    </span>
                  )}
                </div>
              );
            })}
          </li>
        ))}
      </ul>

      <p className="rounded-lg bg-gray-50 p-2 text-xs text-gray-700">
        {s.customer
          ? <>Customer sees: <span className="font-medium text-gray-900">{s.customer.from}</span>{s.customer.to ? ` → ${s.customer.to}` : ''}</>
          : 'The customer is not shown where this order ships from.'}
        {s.confirmedAt && s.confirmedBy ? ` · confirmed by ${s.confirmedBy}` : ''}
      </p>

      {s.canConfirm && (
        <div className="space-y-1">
          <button type="button" onClick={confirm} disabled={busy || !changed.length}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Confirm and tell the customer
          </button>
          <p className="text-xs text-gray-500">The customer sees the city only, never the supplier. They get one message about 5 minutes later, and another only if the city changes, so a mistake can be corrected first.</p>
        </div>
      )}
      {cities.isError && <p role="alert" className="text-xs text-red-700">Could not load the cities. Refresh to try again.</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p>}
    </section>
  );
}
