'use client';

import { useEffect, useState } from 'react';
import { useLeadSearch } from './api';
import { FIELD, LABEL } from './Popup';
import type { LeadPick } from './types';

/** Find a lead by name or phone. One held by a colleague is listed but cannot be planned. */
export default function LeadPicker({ onPick }: { onPick: (lead: LeadPick) => void }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  const found = useLeadSearch(q);

  return (
    <div>
      <label htmlFor="cal-lead" className={LABEL}>Is this customer already a lead?</label>
      <input id="cal-lead" type="search" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off"
        placeholder="Search by name or phone" className={FIELD} />
      <div aria-live="polite">
        {q.length >= 2 && found.isLoading && <p className="mt-1 text-xs text-gray-500">Searching…</p>}
        {found.isError && <p className="mt-1 text-xs text-red-700">Could not search leads. You can still type the customer below.</p>}
        {found.data?.length === 0 && <p className="mt-1 text-xs text-gray-500">No lead found. Type the customer below.</p>}
      </div>
      {!!found.data?.length && (
        <ul className="mt-1 max-h-48 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">
          {found.data.map((l) => (
            <li key={`${l.kind}:${l.id}`}>
              <button type="button" disabled={!l.canPlan} onClick={() => { onPick(l); setText(''); }}
                className="block w-full px-3 py-2 text-left text-sm hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60">
                <span className="font-medium text-gray-900">{l.name}</span>
                <span className="block text-xs text-gray-600">
                  {[l.about, l.from].filter(Boolean).join(' · ')}
                  {!l.canPlan && (l.holder ? ` · ${l.holder.name} is following up` : ' · Nobody is following up yet. Take it on the Leads page first.')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
