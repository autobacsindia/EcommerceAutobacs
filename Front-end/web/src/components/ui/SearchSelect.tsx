'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Loader2, Plus } from 'lucide-react';
import { searchChoices, type Choice } from '@/lib/placeSearch';

/** Drawn at once; typing narrows the rest. */
const SHOWN = 100;

/**
 * Pick one from a list by typing part of its name. Arrow keys move, Enter picks, Escape
 * closes, Tab moves on. Closed, it shows what is picked; what is typed is only a search
 * and is never the value. `onAdd` adds a last line, "Add “…”", for a name not listed.
 */
export default function SearchSelect({ id, ariaLabel, value, valueLabel, choices, onPick, onAdd, canAdd, placeholder = 'Search', disabled = false, loading = false, className = '', empty = 'Nothing matches.' }: {
  id: string;
  ariaLabel?: string;
  value: string;
  /** Shown while the list does not have `value` (still loading, or an older one). */
  valueLabel?: string;
  choices: Choice[];
  onPick: (c: Choice) => void;
  onAdd?: (typed: string) => void;
  /** Whether this text may be offered as a new one. */
  canAdd?: (typed: string) => boolean;
  placeholder?: string;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
  empty?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  const listId = useId();
  const list = useRef<HTMLUListElement>(null);

  const picked = choices.find((c) => c.value === value)?.label ?? valueLabel ?? '';
  const found = open ? searchChoices(choices, typed) : [];
  const shown = found.slice(0, SHOWN);
  const adding = open && !loading && !!onAdd && typed.trim().length > 1 && (canAdd?.(typed) ?? true);
  const rows = shown.length + (adding ? 1 : 0);
  const on = Math.min(at, Math.max(rows - 1, 0));

  useEffect(() => {
    if (open) list.current?.querySelector('[data-on="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [open, on]);

  const show = () => {
    if (open || disabled) return;
    setTyped('');
    setAt(Math.max(0, Math.min(choices.findIndex((c) => c.value === value), SHOWN - 1)));
    setOpen(true);
  };
  const choose = (i: number) => {
    if (i < shown.length) onPick(shown[i]);
    else if (adding) onAdd?.(typed.trim().replace(/\s+/g, ' '));
    else return;
    setOpen(false);
  };
  const row = (i: number) => ({
    id: `${listId}-${i}`,
    'data-on': i === on,
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(), // keep the box focused
    onMouseEnter: () => setAt(i),
    onClick: () => choose(i),
  });

  return (
    <div className={`relative ${className}`}>
      <input
        id={id}
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && rows ? `${listId}-${on}` : undefined}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={open ? typed : picked}
        placeholder={open && picked ? picked : placeholder}
        onFocus={show}
        onClick={show}
        onBlur={() => setOpen(false)}
        onChange={(e) => { setTyped(e.target.value); setAt(0); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) show();
            else setAt(Math.max(0, Math.min(on + (e.key === 'ArrowDown' ? 1 : -1), rows - 1)));
          } else if (e.key === 'Enter') {
            e.preventDefault(); // never sends the form from a search box
            if (open) choose(on); else show();
          } else if (e.key === 'Escape' && open) {
            e.preventDefault();
            e.stopPropagation(); // closes the list, not the dialog it is in
            setOpen(false);
          }
        }}
        className="w-full truncate rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-8 text-sm text-gray-900 placeholder:text-gray-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:opacity-70"
      />
      {loading
        ? <Loader2 aria-hidden className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 animate-spin text-gray-500" />
        : <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-gray-500" />}
      {open && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
          <ul ref={list} id={listId} role="listbox" aria-label={`${ariaLabel ?? placeholder}: list`} className="max-h-64 overflow-y-auto py-1 text-sm">
            {shown.map((c, i) => (
              <li key={c.value} {...row(i)} role="option" aria-selected={c.value === value}
                className={`flex min-h-10 cursor-pointer items-center justify-between gap-2 px-3 py-2 text-gray-900 ${i === on ? 'bg-gray-100' : ''} ${c.value === value ? 'font-semibold' : ''}`}>
                <span className="min-w-0">{c.label}</span>
                {c.hint && <span className="shrink-0 text-xs font-normal text-gray-500">{c.hint}</span>}
              </li>
            ))}
            {adding && (
              <li {...row(shown.length)} role="option" aria-selected={false}
                className={`flex min-h-10 cursor-pointer items-center gap-1.5 px-3 py-2 font-medium text-blue-700 ${on === shown.length ? 'bg-gray-100' : ''}`}>
                <Plus aria-hidden className="h-4 w-4 shrink-0" /> <span className="min-w-0 break-words">Add “{typed.trim()}”</span>
              </li>
            )}
          </ul>
          {!shown.length && !adding && <p role="status" className="px-3 py-2 text-sm text-gray-600">{loading ? 'Loading…' : empty}</p>}
          {found.length > SHOWN && <p className="border-t border-gray-200 px-3 py-1.5 text-xs text-gray-600">{found.length - SHOWN} more. Type to narrow the list.</p>}
        </div>
      )}
    </div>
  );
}
