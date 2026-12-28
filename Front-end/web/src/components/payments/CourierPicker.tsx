'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Loader2, Search, X } from 'lucide-react';
import { errorMessage } from './api';
import { courierKeys, listCourierPartners, type CourierPartner } from './couriers';

export type PickedCourier = Pick<CourierPartner, 'id' | 'name'> & Partial<CourierPartner>;

/** The typed text, once typing pauses — one search per pause, not per key. */
function useSettled(value: string, ms = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/**
 * Choose one of our saved courier partners: opens on the full list, narrows as you type,
 * and "Show more" reaches every one of them (the server searches and pages). Inactive ones
 * are shown but cannot be picked, unless `allowInactive` (filtering past payments).
 */
export default function CourierPicker({ id, picked, onPick, disabled = false, allowInactive = false, placeholder = 'Search courier partners' }: {
  id: string;
  picked: PickedCourier | null;
  onPick: (p: PickedCourier | null) => void;
  disabled?: boolean;
  allowInactive?: boolean;
  placeholder?: string;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const q = useSettled(text.trim());
  const params = { status: 'all', sort: 'name', ...(q ? { q } : {}) };
  const list = useInfiniteQuery({
    queryKey: courierKeys.list(params),
    queryFn: ({ pageParam }) => listCourierPartners(params, pageParam),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextAfter || undefined,
    placeholderData: keepPreviousData,
    enabled: open && !picked,
    staleTime: 30 * 1000,
  });

  if (picked) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm">
        <span className="min-w-0 truncate font-semibold text-gray-900">{picked.name}</span>
        {!disabled && (
          <button type="button" onClick={() => { onPick(null); setText(''); }} aria-label="Change the courier partner"
            className="ml-auto inline-flex shrink-0 items-center gap-1 text-xs font-medium text-blue-700 hover:underline">
            <X className="h-3.5 w-3.5" /> Change
          </button>
        )}
      </div>
    );
  }

  const partners = list.data?.pages.flatMap((p) => p.partners) ?? [];
  const listId = `${id}-list`;
  return (
    <div onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" aria-hidden />
        <input id={id} value={text} disabled={disabled} autoComplete="off" placeholder={placeholder}
          role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={(e) => { setText(e.target.value); setOpen(true); }}
          // Enter here must not send the form: pick from the list instead.
          onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
          className="w-full rounded-lg border border-gray-300 py-2 pl-8 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" />
      </div>
      {open && (
        <div className="mt-1 max-h-64 overflow-y-auto rounded-lg border border-gray-200 bg-white text-sm">
          {list.isPending ? (
            <p className="flex items-center gap-2 px-3 py-2 text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          ) : list.isError ? (
            <p role="alert" className="px-3 py-2 text-red-700">{errorMessage(list.error, 'Could not load courier partners.')}</p>
          ) : partners.length === 0 ? (
            <p className="px-3 py-2 text-gray-600">{q ? `No courier partner matches “${q}”.` : 'No courier partners saved yet.'} Add one in Courier partners.</p>
          ) : (
            <div id={listId} role="listbox" aria-label="Courier partners">
              {partners.map((p) => {
                const off = !p.active && !allowInactive;
                return (
                  <button key={p.id} type="button" role="option" aria-selected={false} disabled={off}
                    onClick={() => { onPick(p); setOpen(false); }}
                    className="flex w-full items-center gap-2 border-b border-gray-100 px-3 py-2 text-left last:border-0 enabled:hover:bg-blue-50 disabled:text-gray-400">
                    <span className="min-w-0 truncate font-medium">{p.name}</span>
                    {!p.active && <span className="ml-auto shrink-0 text-xs">{off ? 'Inactive — reactivate it first' : 'Inactive'}</span>}
                  </button>
                );
              })}
            </div>
          )}
          {list.hasNextPage && (
            <button type="button" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}
              className="w-full px-3 py-2 text-left font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50">
              {list.isFetchingNextPage ? 'Loading…' : 'Show more courier partners'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
