'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronDown, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { addDays, addMonths, dayLabel, longDayLabel, monthGrid, monthLabel, monthStart } from '@/lib/monthGrid';
import { errorMessage } from '@/components/staff/sales/types';
import { formatDueTime, todayIST } from '@/components/tasks/types';
import { useCalendarMonth, useRefreshCalendar } from './api';
import EventForm from './EventForm';
import ItemPopup, { EventPopup } from './ItemPopup';
import Popup, { PLAIN, PRIMARY } from './Popup';
import {
  CATEGORIES, CATEGORY_KEYS, COLOURS, colourOf, namesOf, spokenLabel, whenOf, whoOf,
  type CalendarCategory, type CalendarItem, type CalendarPerson, type EventWrite,
} from './types';

/**
 * The sales calendar: follow-ups, dues, meetings and tasks on their day, for the GTM team,
 * Marketing and admin. The server decides who sees what; the ticks on the left only narrow
 * what it sent. Bounded to the weeks on screen.
 */
const SHOWN_PER_DAY = 3;
const DOTS = 3;
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HIDDEN_KEY = 'sales-calendar-hidden';
const ICON_BTN = 'rounded-lg p-2 text-gray-700 hover:bg-gray-100';

type Open =
  | { kind: 'create'; day: string }
  | { kind: 'day'; day: string }
  | { kind: 'item'; item: CalendarItem }
  | { kind: 'event'; id: string };

/** Ticks are remembered on this device; a blocked or odd store just means "show all". */
function readHidden(): Set<CalendarCategory> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? CATEGORY_KEYS.filter((k) => raw.includes(k)) : []);
  } catch { return new Set(); }
}

export default function SalesCalendar() {
  const pathname = usePathname() ?? '';
  const isAdmin = pathname.startsWith('/admin');
  const router = useRouter();
  const linked = useSearchParams()?.get('event') ?? null;
  const [first, setFirst] = useState(() => monthStart(todayIST()));
  const [picked, setPicked] = useState(todayIST);
  const [open, setOpen] = useState<Open | null>(null);
  const [message, setMessage] = useState('');
  const dirty = useRef(false);
  const [hidden, setHidden] = useState<Set<CalendarCategory>>(new Set());
  const [hiddenPeople, setHiddenPeople] = useState<Set<string>>(new Set());
  useEffect(() => setHidden(readHidden()), []);

  const days = useMemo(() => monthGrid(first), [first]);
  const q = useCalendarMonth(days[0], days[days.length - 1]);
  const refresh = useRefreshCalendar();
  const today = q.data?.today ?? todayIST();
  const month = first.slice(0, 7);

  // A notification's link opens its event once, then leaves a clean address.
  useEffect(() => {
    if (!linked) return;
    if (/^[a-f\d]{24}$/i.test(linked)) setOpen({ kind: 'event', id: linked });
    router.replace(pathname, { scroll: false });
  }, [linked, pathname, router]);

  const byDay = useMemo(() => {
    const out = new Map<string, CalendarItem[]>();
    for (const i of q.data?.items ?? []) {
      if (hidden.has(i.category)) continue;
      if (!i.wholeTeam && hiddenPeople.size && i.people.length && i.people.every((p) => hiddenPeople.has(p.id))) continue;
      const list = out.get(i.day);
      if (list) list.push(i); else out.set(i.day, [i]);
    }
    return out;
  }, [q.data, hidden, hiddenPeople]);

  const goTo = (day: string) => { setFirst(monthStart(day)); setPicked(day); };
  const step = (n: number) => { const next = addMonths(first, n); setFirst(next); setPicked(today.startsWith(next.slice(0, 7)) ? today : next); };
  const toggle = (c: CalendarCategory) => {
    const next = new Set(hidden);
    if (!next.delete(c)) next.add(c);
    setHidden(next);
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next])); } catch { /* not remembered, still applied */ }
  };
  const togglePerson = (id: string) => setHiddenPeople((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; });

  const setDirty = useCallback((d: boolean) => { dirty.current = d; }, []);
  const show = (next: Open) => { dirty.current = false; setMessage(''); setOpen(next); };
  const close = useCallback(() => {
    if (dirty.current && !window.confirm('Close without saving?')) return;
    dirty.current = false;
    setOpen(null);
  }, []);
  const changed = (text: string, leads = false) => { refresh(leads); if (text) setMessage(text); };

  const created = (res: EventWrite) => {
    dirty.current = false;
    const e = res.event;
    changed(res.outcome === 'duplicate' ? 'This was already saved.'
      : res.movedToOfficeHours && e?.day ? `Saved. Moved to office hours: ${dayLabel(e.day)}, ${formatDueTime(e.time)}.` : 'Saved.', res.outcome === 'planned');
    if (e?.day) goTo(e.day);
    // A retry can meet the first save: show what was really stored.
    setOpen(res.outcome === 'duplicate' && e ? { kind: 'event', id: e.id } : null);
  };

  const people = q.data?.people ?? [];
  const you = q.data?.you;
  const openItem = (item: CalendarItem) => show({ kind: 'item', item });
  const pickedItems = byDay.get(picked) ?? [];
  const nothing = !!q.data && !q.isPlaceholderData && ![...byDay.keys()].some((d) => d.startsWith(month));

  return (
    <div className="pb-24 lg:pb-0">
      <header className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-bold text-gray-900">Calendar</h1>
        <button type="button" onClick={() => goTo(today)} className={PLAIN}>Today</button>
        <button type="button" onClick={() => step(-1)} aria-label="Previous month" className={ICON_BTN}><ChevronLeft className="h-5 w-5" /></button>
        <button type="button" onClick={() => step(1)} aria-label="Next month" className={ICON_BTN}><ChevronRight className="h-5 w-5" /></button>
        <MonthPicker first={first} onPick={(f) => { setFirst(f); setPicked(today.startsWith(f.slice(0, 7)) ? today : f); }} />
        {/* Phones have the round + button instead. The wrapper hides it: PRIMARY sets its own display. */}
        <div className="ml-auto hidden sm:block"><button type="button" disabled={!you} onClick={() => show({ kind: 'create', day: picked })} className={PRIMARY}><Plus className="h-4 w-4" /> Create</button></div>
      </header>

      <p role="status" className={message ? 'mb-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900' : 'sr-only'}>{message}</p>
      {q.isError && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {errorMessage(q.error, 'Could not load the calendar.')}{q.data && ' You are seeing the last version.'}
          <button type="button" className="font-semibold underline" onClick={() => q.refetch()}>Try again</button>
        </div>
      )}
      {!!q.data?.missing.length && <p role="alert" className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Could not load {namesOf(q.data.missing)} just now, so they are not shown. We will keep trying.</p>}
      {!!q.data?.capped.length && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">There are too many {namesOf(q.data.capped)} on these days to show them all. Open their own page for the full list.</p>}

      <div className="gap-6 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)]">
        <aside className="hidden lg:block"><Filters {...{ hidden, toggle, people, hiddenPeople, togglePerson }} /></aside>
        <details className="mb-3 rounded-xl border border-gray-200 bg-white px-3 py-2 lg:hidden">
          <summary className="cursor-pointer text-sm font-medium text-gray-800">Show and hide</summary>
          <div className="mt-3"><Filters {...{ hidden, toggle, people, hiddenPeople, togglePerson }} /></div>
        </details>
        <div aria-busy={q.isLoading || q.isPlaceholderData}>
          <MonthGrid {...{ days, month, today, byDay, picked, setPicked }} dim={q.isPlaceholderData}
            onItem={openItem} onDay={(day) => { setPicked(day); show({ kind: 'day', day }); }} onEmpty={(day) => { setPicked(day); if (you) show({ kind: 'create', day }); }} />
          <PhoneMonth {...{ days, month, today, byDay, picked, setPicked }} dim={q.isPlaceholderData} />
          <section aria-label="The chosen day" className="mt-4 md:hidden">
            <h2 className="mb-2 text-sm font-semibold text-gray-900">{picked === today ? 'Today, ' : ''}{dayLabel(picked)}</h2>
            {q.isLoading ? <p className="text-sm text-gray-600">Loading…</p> : <DayList items={pickedItems} onItem={openItem} />}
          </section>
          {q.isLoading && <p className="mt-3 hidden text-sm text-gray-600 md:block">Loading…</p>}
          {nothing && <p className="mt-3 hidden text-sm text-gray-600 md:block">Nothing in {monthLabel(first)}{hidden.size || hiddenPeople.size ? ' with these ticks' : ''}. Click a day to add something.</p>}
        </div>
      </div>

      <button type="button" disabled={!you} aria-label="Create" onClick={() => show({ kind: 'create', day: picked })}
        className="fixed bottom-6 right-5 z-20 flex h-14 w-14 items-center justify-center rounded-full bg-[#0a6b3b] text-[#ffffff] shadow-lg disabled:opacity-50 sm:hidden"><Plus className="h-7 w-7" /></button>

      {open?.kind === 'create' && you && (
        <Popup title="New on the calendar" onClose={close}>
          <EventForm day={open.day} you={you} people={people} onSaved={created} onDirty={() => setDirty(true)} onCancel={close} />
        </Popup>
      )}
      {open?.kind === 'day' && (
        <Popup title={longDayLabel(open.day)} onClose={close}>
          <DayList items={byDay.get(open.day) ?? []} onItem={openItem} />
          <button type="button" disabled={!you} data-autofocus onClick={() => show({ kind: 'create', day: open.day })} className={`${PRIMARY} mt-4`}><Plus className="h-4 w-4" /> Add to this day</button>
        </Popup>
      )}
      {open?.kind === 'item' && you && (
        <Popup title={open.item.title} onClose={close}>
          <ItemPopup item={open.item} {...{ you, people, isAdmin }} onChanged={changed} onDirty={setDirty} onClose={close} />
        </Popup>
      )}
      {open?.kind === 'event' && you && (
        <Popup title="Calendar event" onClose={close}>
          <EventPopup id={open.id} {...{ you, people, isAdmin }} onChanged={changed} onDirty={setDirty} onClose={close} />
        </Popup>
      )}
    </div>
  );
}

export function MonthPicker({ first, onPick }: { first: string; onPick: (first: string) => void }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(first.slice(0, 4)));
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  return (
    <div ref={box} className="relative" onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false); button.current?.focus(); } }}>
      <button ref={button} type="button" aria-expanded={open} onClick={() => { setYear(Number(first.slice(0, 4))); setOpen(!open); }}
        className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-lg font-semibold text-gray-900 hover:bg-gray-100">
        <span aria-live="polite">{monthLabel(first)}</span> <ChevronDown aria-hidden className="h-4 w-4" />
      </button>
      {open && (
        <div role="group" aria-label="Pick a month" className="absolute left-0 z-30 mt-1 w-64 rounded-xl border border-gray-200 bg-white p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <button type="button" aria-label="Previous year" className={ICON_BTN} onClick={() => setYear(year - 1)}><ChevronLeft className="h-4 w-4" /></button>
            <span aria-live="polite" className="font-semibold text-gray-900">{year}</span>
            <button type="button" aria-label="Next year" className={ICON_BTN} onClick={() => setYear(year + 1)}><ChevronRight className="h-4 w-4" /></button>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {MONTHS.map((m, i) => {
              const value = `${year}-${String(i + 1).padStart(2, '0')}-01`;
              return <button key={m} type="button" aria-label={monthLabel(value)} aria-pressed={value === first} onClick={() => { onPick(value); setOpen(false); button.current?.focus(); }}
                className="rounded-lg py-2 text-sm font-medium text-gray-800 hover:bg-gray-100 aria-pressed:bg-[#e2f3e9] aria-pressed:text-[#075030]">{m}</button>;
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function Filters({ hidden, toggle, people, hiddenPeople, togglePerson }: {
  hidden: Set<CalendarCategory>; toggle: (c: CalendarCategory) => void;
  people: CalendarPerson[]; hiddenPeople: Set<string>; togglePerson: (id: string) => void;
}) {
  const line = 'flex min-h-8 items-center gap-2.5 text-sm text-gray-800';
  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="mb-1 text-xs font-semibold text-gray-600">Show</legend>
        {CATEGORY_KEYS.map((c) => (
          <label key={c} className={line}><input type="checkbox" checked={!hidden.has(c)} onChange={() => toggle(c)} style={{ accentColor: COLOURS[CATEGORIES[c].colour].main }} className="h-4 w-4" />{CATEGORIES[c].label}</label>
        ))}
      </fieldset>
      {people.length > 0 && (
        <fieldset>
          <legend className="mb-1 text-xs font-semibold text-gray-600">Whose calendar</legend>
          {people.map((p) => (
            <label key={p.id} className={line}><input type="checkbox" checked={!hiddenPeople.has(p.id)} onChange={() => togglePerson(p.id)} className="h-4 w-4" />{p.name}{p.left && ' (has left)'}</label>
          ))}
        </fieldset>
      )}
    </div>
  );
}

type GridProps = {
  days: string[]; month: string; today: string; byDay: Map<string, CalendarItem[]>;
  picked: string; setPicked: (day: string) => void; dim: boolean;
};

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
/** Arrow keys walk the days; Tab goes on to what is in them. */
export function walk(e: KeyboardEvent<HTMLButtonElement>, day: string, days: string[], setPicked: (d: string) => void) {
  const by = STEPS[e.key];
  if (!by) return;
  const next = addDays(day, by);
  if (!days.includes(next)) return;
  e.preventDefault();
  setPicked(next);
  e.currentTarget.closest('[data-grid]')?.querySelector<HTMLElement>(`[data-daybtn="${next}"]`)?.focus();
}
export const daySpoken = (d: string, n: number, today: string) => `${d === today ? 'Today, ' : ''}${longDayLabel(d)}, ${n === 0 ? 'nothing' : n === 1 ? '1 item' : `${n} items`}`;

/** Wide screens. */
function MonthGrid({ days, month, today, byDay, picked, setPicked, dim, onItem, onDay, onEmpty }: GridProps & {
  onItem: (i: CalendarItem) => void; onDay: (day: string) => void; onEmpty: (day: string) => void;
}) {
  const tabDay = days.includes(picked) ? picked : days[0];
  return (
    <div data-grid data-testid="month-grid" className={`hidden overflow-hidden rounded-xl border border-gray-200 bg-white md:block ${dim ? 'opacity-60' : ''}`}>
      <div aria-hidden className="grid grid-cols-7 border-b border-gray-200 bg-gray-50 text-xs font-semibold text-gray-600">
        {WEEKDAYS.map((w) => <div key={w} className="px-2 py-2">{w}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d) => {
          const list = byDay.get(d) ?? [];
          const other = !d.startsWith(month);
          return (
            // The empty space is a shortcut for the mouse; the day's own button does the same by keyboard.
            <div key={d} data-day={d} onClick={(e) => { if (e.target === e.currentTarget) onEmpty(d); }}
              className={`min-h-28 min-w-0 cursor-pointer border-b border-r border-gray-100 p-1 hover:bg-gray-50 [&:nth-child(7n)]:border-r-0 ${other ? 'bg-gray-50/60' : ''}`}>
              <button type="button" data-daybtn={d} tabIndex={d === tabDay ? 0 : -1} aria-label={daySpoken(d, list.length, today)}
                onFocus={() => setPicked(d)} onKeyDown={(e) => walk(e, d, days, setPicked)} onClick={() => onDay(d)}
                className={`mb-0.5 flex h-7 w-7 items-center justify-center rounded-full text-xs ${d === today ? 'bg-[#0a6b3b] font-bold text-[#ffffff]' : `${other ? 'text-gray-500' : 'text-gray-900'} hover:bg-gray-200`}`}>{Number(d.slice(8))}</button>
              <div className="space-y-0.5">
                {list.slice(0, SHOWN_PER_DAY).map((i) => <Chip key={i.key} item={i} onOpen={onItem} />)}
                {list.length > SHOWN_PER_DAY && <button type="button" onClick={() => onDay(d)} className="px-1.5 text-xs font-semibold text-gray-700 hover:underline">+{list.length - SHOWN_PER_DAY} more</button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Chip({ item, onOpen }: { item: CalendarItem; onOpen: (i: CalendarItem) => void }) {
  const look = colourOf(item);
  return (
    <button type="button" onClick={() => onOpen(item)} title={`${item.title} · ${whenOf(item)} · ${whoOf(item)}`} aria-label={spokenLabel(item)}
      style={item.time ? { background: look.soft, color: look.ink } : { background: look.main, color: '#ffffff' }}
      className={`block w-full truncate rounded px-1.5 py-0.5 text-left text-xs font-medium hover:brightness-95 ${item.done ? 'line-through opacity-60' : ''}`}>
      {item.late && !item.done && <b className={item.time ? 'mr-1 text-[#c81e1e]' : 'mr-1'}>!</b>}
      {item.time && <b className="mr-1">{formatDueTime(item.time)}</b>}{item.title}
    </button>
  );
}

/** Phones: the month with dots; the chosen day is listed underneath. */
function PhoneMonth({ days, month, today, byDay, picked, setPicked, dim }: GridProps) {
  return (
    <div data-grid data-testid="phone-month" className={`rounded-xl border border-gray-200 bg-white p-2 md:hidden ${dim ? 'opacity-60' : ''}`}>
      <div aria-hidden className="grid grid-cols-7 text-center text-xs text-gray-600">{WEEKDAYS.map((w) => <span key={w} className="py-1">{w[0]}</span>)}</div>
      <div className="grid grid-cols-7">
        {days.map((d) => {
          const list = byDay.get(d) ?? [];
          return (
            <button key={d} type="button" data-daybtn={d} aria-pressed={d === picked} aria-label={daySpoken(d, list.length, today)}
              onClick={() => setPicked(d)} onKeyDown={(e) => walk(e, d, days, setPicked)}
              className={`flex h-12 flex-col items-center justify-center gap-0.5 rounded-lg text-sm ${d === picked ? 'bg-[#e2f3e9] font-semibold text-[#075030]' : d === today ? 'font-bold text-green-800' : d.startsWith(month) ? 'text-gray-900' : 'text-gray-400'}`}>
              {Number(d.slice(8))}
              <span className="flex h-1.5 gap-0.5">{list.slice(0, DOTS).map((i) => <span key={i.key} className="h-1.5 w-1.5 rounded-full" style={{ background: colourOf(i).main }} />)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function DayList({ items, onItem }: { items: CalendarItem[]; onItem: (i: CalendarItem) => void }) {
  if (!items.length) return <p className="rounded-xl border border-dashed border-gray-300 px-4 py-6 text-center text-sm text-gray-600">Nothing on this day.</p>;
  return (
    <ul className="space-y-2">
      {items.map((i) => (
        <li key={i.key}>
          <button type="button" onClick={() => onItem(i)} aria-label={spokenLabel(i)} style={{ borderLeftColor: colourOf(i).main }}
            className="block w-full rounded-xl border border-l-4 border-gray-200 bg-white px-3 py-2.5 text-left hover:bg-gray-50">
            <span className={`block break-words text-sm font-semibold text-gray-900 ${i.done ? 'line-through opacity-60' : ''}`}>{i.title}</span>
            <span className="block text-xs text-gray-600">{i.late && !i.done && <b className="text-red-700">Late · </b>}{whenOf(i)} · {whoOf(i)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
