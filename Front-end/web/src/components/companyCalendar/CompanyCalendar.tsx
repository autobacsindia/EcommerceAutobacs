'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, History, Keyboard, Pencil, Plus, Search } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { ShortcutsDialog, useHotkeys, type ShortcutGroup } from '@/components/panel/shortcuts';
import { staffKeys } from '@/hooks/queries/keys';
import { useRefreshCalendar } from '@/components/staff/calendar/api';
import { showActionMessage } from '@/components/ui/ActionMessage';
import ItemPopup from '@/components/staff/calendar/ItemPopup';
import Popup, { PLAIN, PRIMARY } from '@/components/staff/calendar/Popup';
import { MonthPicker } from '@/components/staff/calendar/SalesCalendar';
import { errorMessage } from '@/components/staff/sales/types';
import { todayIST } from '@/components/tasks/types';
import { addDays, addMonths, longDayLabel, monthGrid, monthLabel, monthStart } from '@/lib/monthGrid';
import { conflictOf, updateCompanyEvent, useCompanyFeed } from './api';
import AddPopup from './AddPopup';
import CompanyEventPopup, { type Undo } from './CompanyEventPopup';
import HistoryPanel from './HistoryPanel';
import HrItemPopup from './HrItemPopup';
import { ItemList } from './ItemChip';
import MiniMonth from './MiniMonth';
import MonthView from './MonthView';
import MoveBox from './MoveBox';
import { moveBody, sameWhen, undoBody, whenWords, type MoveScope, type When } from './move';
import SearchPanel from './SearchPanel';
import QuickAdd, { type Draft } from './QuickAdd';
import ScheduleView from './ScheduleView';
import Snack, { type SnackMessage } from './Snack';
import TimeView from './TimeView';
import YearView from './YearView';
import CalendarForm from './CalendarForm';
import { EVENT_COLOURS, LAYERS, LAYER_KEYS, groupByDay, kindsOf, layerOf, sourcesText, type CompanyEvent, type CompanyFeed, type CompanyOccurrence, type EventWrite, type FeedItem, type HrItem, type Layer, type SalesItem, type SharedCalendar } from './types';

/**
 * The company calendar, for every team, in the staff, admin and HR panels. The server decides
 * who sees and changes what; the ticks only narrow what it sent.
 */
type View = 'day' | 'days4' | 'week' | 'month' | 'year' | 'schedule';
/** `what` is said by the arrows: "Next week". */
const VIEWS: { key: View; label: string; what: string }[] = [
  { key: 'day', label: 'Day', what: 'day' }, { key: 'days4', label: '4 days', what: '4 days' }, { key: 'week', label: 'Week', what: 'week' },
  { key: 'month', label: 'Month', what: 'month' }, { key: 'year', label: 'Year', what: 'year' }, { key: 'schedule', label: 'Schedule', what: '4 weeks' },
];
const SCHEDULE_DAYS = 28;
const PHONE = '(max-width: 639px)';
const HIDDEN_KEY = 'company-calendar-hidden';
const VIEW_KEY = 'company-calendar-view';
const ICON_BTN = 'rounded-lg p-2 text-gray-700 hover:bg-gray-100';
const ICON_SMALL = 'rounded-lg p-1 text-gray-700 hover:bg-gray-200';
const NO_DAYS: string[] = [];

type Open =
  | { kind: 'quick'; day: string; time?: string; endTime?: string }
  | { kind: 'move'; item: CompanyOccurrence; to: When }
  | { kind: 'search' }
  | { kind: 'keys' }
  | { kind: 'calendar'; calendar?: SharedCalendar }
  | { kind: 'create'; day: string; time?: string; draft?: Draft; copyOf?: CompanyEvent }
  | { kind: 'day'; day: string }
  | { kind: 'history' }
  | { kind: 'company'; id: string; on?: CompanyOccurrence }
  | { kind: 'hr'; item: HrItem }
  | { kind: 'sales'; item: SalesItem };

/** The same letters as in Google Calendar. */
const VIEW_KEYS: Record<string, View> = { d: 'day', w: 'week', m: 'month', x: 'days4', y: 'year', a: 'schedule' };
const SHORTCUTS: ShortcutGroup[] = [
  { title: 'Go to', items: [{ keys: ['T'], label: 'Today' }, { keys: ['J'], label: 'Next' }, { keys: ['K'], label: 'Previous' }, { keys: ['S'], label: 'Search' }] },
  { title: 'Show', items: Object.entries(VIEW_KEYS).map(([k, v]) => ({ keys: [k.toUpperCase()], label: VIEWS.find((x) => x.key === v)!.label })) },
  { title: 'Do', items: [{ keys: ['C'], label: 'Create' }, { keys: ['Esc'], label: 'Close a window, or let go of what you drag' }, { keys: ['?'], label: 'This list' }] },
];

const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* not remembered, still applied */ } };
const recall = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
/** A type of event, or a shared calendar by its id. */
type Tick = Layer | `cal:${string}`;
const isTick = (k: unknown): k is Tick => typeof k === 'string' && (k.startsWith('cal:') || (LAYER_KEYS as string[]).includes(k));
/** An event in a shared calendar goes with that calendar's tick. */
const tickOf = (i: FeedItem): Tick => (i.kind === 'company' && i.calendar ? `cal:${i.calendar}` : layerOf(i));
function readHidden(): Set<Tick> {
  try { const raw: unknown = JSON.parse(recall(HIDDEN_KEY) ?? '[]'); return new Set(Array.isArray(raw) ? raw.filter(isTick) : []); } catch { return new Set(); }
}
const weekOf = (day: string) => {
  const start = addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, n) => addDays(start, n));
};
const run = (day: string, n: number) => Array.from({ length: n }, (_, i) => addDays(day, i));
function daysFor(view: View, day: string): string[] {
  if (view === 'month') return monthGrid(monthStart(day));
  if (view === 'week') return weekOf(day);
  return run(day, view === 'schedule' ? SCHEDULE_DAYS : view === 'days4' ? 4 : 1);
}
const isSunday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() === 0;

export default function CompanyCalendar() {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const linked = useSearchParams()?.get('event') ?? null;
  const [view, setViewState] = useState<View>('month');
  const [picked, setPicked] = useState(todayIST);
  const [open, setOpen] = useState<Open | null>(null);
  /** What was clicked: on a wide screen the window opens beside it. */
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [message, setMessage] = useState<SnackMessage | null>(null);
  const [hidden, setHidden] = useState<Set<Tick>>(new Set());
  const [mini, setMini] = useState(() => monthStart(todayIST()));
  useEffect(() => setMini(monthStart(picked)), [picked]);
  /** Kept, so going back to the search shows the same list. */
  const [sought, setSought] = useState('');
  const dirty = useRef(false);
  useEffect(() => {
    setHidden(readHidden());
    const saved = VIEWS.find((v) => v.key === recall(VIEW_KEY));
    // A phone starts with the list of what is coming; a computer with the month.
    if (saved) setViewState(saved.key); else if (window.matchMedia?.(PHONE).matches) setViewState('schedule');
  }, []);

  const days = useMemo(() => daysFor(view, picked), [view, picked]);
  const q = useCompanyFeed(days[0], days[days.length - 1]);
  const refresh = useRefreshCalendar();
  const today = q.data?.today ?? todayIST();
  const you = q.data?.you;
  const canAdd = !!you && kindsOf(you).length > 0;
  // Someone with only their own events has nothing in the shared history.
  const runs = !!you?.canAdd.some((k) => k !== 'personal');

  // A notification's link opens its event once, then leaves a clean address.
  useEffect(() => {
    if (!linked) return;
    if (/^[a-f\d]{24}$/i.test(linked)) setOpen({ kind: 'company', id: linked });
    router.replace(pathname, { scroll: false });
  }, [linked, pathname, router]);

  const items = useMemo(() => (q.data?.items ?? []).filter((i) => !hidden.has(tickOf(i))).map((i) => {
    // Without a colour of its own it takes its calendar's.
    const colour = i.kind === 'company' && i.calendar && !i.colour ? q.data?.calendars?.find((c) => c.id === i.calendar)?.colour : undefined;
    return colour ? { ...i, colour } as FeedItem : i;
  }), [q.data, hidden]);
  const byDay = useMemo(() => groupByDay(items, days), [items, days]);
  /** Sundays and holidays, drawn darker, also when the holidays themselves are hidden. */
  const closed = useMemo(() => new Set([...days.filter(isSunday), ...(q.data?.items ?? []).filter((i) => i.kind === 'hr' && i.category === 'holiday' && !i.optional).map((i) => i.day)]), [q.data, days]);
  const calendars = q.data?.calendars ?? [];
  const layers = LAYER_KEYS.filter((k) => k !== 'sales' || you?.sales);

  const setView = (v: View) => { setViewState(v); remember(VIEW_KEY, v); };
  const step = (n: number) => {
    if (view === 'month' || view === 'year') {
      const next = addMonths(monthStart(picked), view === 'year' ? 12 * n : n);
      setPicked(today.startsWith(next.slice(0, 7)) ? today : next);
    } else setPicked(addDays(picked, n * (view === 'week' ? 7 : days.length)));
  };
  const hide = (next: Set<Tick>) => { setHidden(next); remember(HIDDEN_KEY, JSON.stringify([...next])); };
  const toggle = (l: Tick) => {
    const next = new Set(hidden);
    if (!next.delete(l)) next.add(l);
    hide(next);
  };
  /** Only this one; pressed again, all of them. */
  const only = (l: Tick) => { const rest = [...layers, ...calendars.map((c): Tick => `cal:${c.id}`)].filter((k) => k !== l); hide(new Set(rest.every((k) => hidden.has(k)) && !hidden.has(l) ? [] : rest)); };

  const setDirty = useCallback((d: boolean) => { dirty.current = d; }, []);
  const show = (next: Open, at: DOMRect | null = null) => { dirty.current = false; setMessage(null); setAnchor(at); setOpen(next); };
  const close = useCallback(() => {
    if (dirty.current && !window.confirm('Close without saving?')) return;
    dirty.current = false;
    setOpen(null);
  }, []);
  const changed = (text: string, undo?: Undo) => { refresh(false); if (text) setMessage({ text, undo }); };
  const created = (res: EventWrite) => {
    dirty.current = false;
    changed(res.outcome === 'duplicate' ? 'This was already saved.' : `“${res.event.title}” saved for ${longDayLabel(res.event.day)}.`);
    setPicked(res.event.day);
    setAnchor(null);
    // A retry can meet the first save: show what was really stored.
    setOpen(res.outcome === 'duplicate' ? { kind: 'company', id: res.event.id } : null);
  };
  const openItem = (i: FeedItem, at: DOMRect | null) => show(i.kind === 'company' ? { kind: 'company', id: i.id, on: i } : i.kind === 'hr' ? { kind: 'hr', item: i } : { kind: 'sales', item: i }, at);
  const qc = useQueryClient();
  /** Shown in its new place at once; the server decides, and a refusal puts it back. */
  const save = async (item: CompanyOccurrence, to: When, scope: MoveScope, e: CompanyEvent | null) => {
    setOpen(null);
    setMessage({ text: 'Saving…' });
    await qc.cancelQueries({ queryKey: staffKeys.companyDays() });
    qc.setQueriesData<CompanyFeed>({ queryKey: staffKeys.companyDays() }, (feed) => feed && { ...feed, items: feed.items.map((i) => (i.key === item.key ? { ...item, ...to } : i)) });
    try {
      const { outcome, event } = await updateCompanyEvent(item.id, { rev: e?.rev ?? item.rev, ...moveBody(e, item, to, scope) });
      const back = outcome === 'saved' ? undoBody(e, item, scope) : null;
      changed(`“${item.title}” is now ${whenWords(to)}${scope === 'one' || !e ? '' : scope === 'all' ? ', on all dates' : ', and the later dates too'}.`, back ? () => updateCompanyEvent(event.id, { rev: event.rev, ...back }) : undefined);
    } catch (err) {
      changed(conflictOf(err) ? 'Someone changed this event just now, so it was not moved. Look at it again.' : errorMessage(err, 'Could not move it. Check your internet and try again.'));
    }
  };
  const move = (item: CompanyOccurrence, to: When) => {
    if (sameWhen(item, to)) return;
    if (item.repeat) show({ kind: 'move', item, to }); else void save(item, to, 'all', null);
  };
  const openDay = (day: string) => { setPicked(day); setView('day'); };

  const what = VIEWS.find((v) => v.key === view)!.what;
  const nothing = view !== 'schedule' && view !== 'year' && !!q.data && !q.isPlaceholderData && ![...byDay.entries()].some(([d, l]) => l.length && (view !== 'month' || d.startsWith(picked.slice(0, 7))));
  const create = () => show({ kind: 'create', day: picked < today ? today : picked });
  useHotkeys([
    ...Object.entries(VIEW_KEYS).map(([key, v]) => ({ key, run: () => setView(v) })),
    { key: 't', run: () => setPicked(today) }, { key: 'j', run: () => step(1) }, { key: 'n', run: () => step(1) }, { key: 'k', run: () => step(-1) }, { key: 'p', run: () => step(-1) },
    { key: 'c', run: (e) => { e.preventDefault(); if (canAdd) create(); } },
    { key: 's', run: (e) => { e.preventDefault(); show({ kind: 'search' }); } },
    { key: '?', run: () => show({ kind: 'keys' }) },
  ], !open);
  const filters = (
    <fieldset>
      <legend className="mb-1 text-sm font-semibold text-gray-900">Calendars</legend>
      {layers.map((l) => {
        const look = LAYERS[l];
        return (
          <div key={l} className="group flex min-h-8 items-center rounded-lg pr-1 hover:bg-gray-100"><label className="flex min-w-0 flex-1 items-center gap-2.5 py-1 pl-1 text-sm text-gray-800"><input type="checkbox" checked={!hidden.has(l)} onChange={() => toggle(l)} style={{ accentColor: look.main }} className="h-4 w-4" />
            <span aria-hidden className="rounded p-0.5 text-[#ffffff]" style={{ background: look.main }}><look.icon className="h-3.5 w-3.5" /></span><span className="truncate">{look.label}</span></label>
            <button type="button" onClick={() => only(l)} aria-label={`Only ${look.label.toLowerCase()}`} className="rounded px-1.5 py-0.5 text-xs font-medium text-gray-700 opacity-0 hover:bg-gray-200 focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-100">Only</button></div>
        );
      })}
      {(calendars.length > 0 || you?.canShare) && (
        <div className="mt-3">
          <div className="flex items-center justify-between"><h3 className="text-sm font-semibold text-gray-900">Shared calendars</h3>
            {you?.canShare && <button type="button" onClick={() => show({ kind: 'calendar' })} aria-label="New shared calendar" title="New shared calendar" className={ICON_SMALL}><Plus aria-hidden className="h-4 w-4" /></button>}</div>
          {!calendars.length && <p className="text-xs text-gray-600">None yet. For example: Training, or Showroom events.</p>}
          {calendars.map((c) => (
            <div key={c.id} className="group flex min-h-8 items-center rounded-lg pr-1 hover:bg-gray-100"><label className="flex min-w-0 flex-1 items-center gap-2.5 py-1 pl-1 text-sm text-gray-800"><input type="checkbox" checked={!hidden.has(`cal:${c.id}`)} onChange={() => toggle(`cal:${c.id}`)} style={{ accentColor: EVENT_COLOURS[c.colour].main }} className="h-4 w-4" />
              <span aria-hidden className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ background: EVENT_COLOURS[c.colour].main }} /><span className="truncate" title={`Seen by: ${c.label}`}>{c.name}</span></label>
              <button type="button" onClick={() => only(`cal:${c.id}`)} aria-label={`Only ${c.name}`} className="rounded px-1.5 py-0.5 text-xs font-medium text-gray-700 opacity-0 hover:bg-gray-200 focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-100">Only</button>
              {c.can.run && <button type="button" onClick={() => show({ kind: 'calendar', calendar: c })} aria-label={`Change calendar ${c.name}`} title="Name, colour and sharing" className={`${ICON_SMALL} opacity-0 focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-100`}><Pencil aria-hidden className="h-3.5 w-3.5" /></button>}</div>
          ))}
        </div>
      )}
    </fieldset>
  );

  return (
    <div className="pb-24 lg:pb-0">
      <h1 className="sr-only">Company calendar</h1>
      <header className="mb-3 flex flex-wrap items-center gap-1 sm:gap-2">
        <button type="button" onClick={() => setPicked(today)} className={PLAIN}>Today</button>
        <button type="button" onClick={() => step(-1)} aria-label={`Previous ${what}`} className={ICON_BTN}><ChevronLeft className="h-5 w-5" /></button>
        <button type="button" onClick={() => step(1)} aria-label={`Next ${what}`} className={ICON_BTN}><ChevronRight className="h-5 w-5" /></button>
        {view === 'year' ? <span aria-live="polite" className="px-2 text-lg font-semibold text-gray-900">{picked.slice(0, 4)}</span>
          : <MonthPicker first={monthStart(view === 'week' ? days[3] : picked)} onPick={(f) => setPicked(today.startsWith(f.slice(0, 7)) ? today : f)} />}
        <div className="ml-auto flex items-center gap-2 max-sm:w-full">
          <details className="relative lg:hidden"><summary className={`${PLAIN} cursor-pointer`}>Calendars</summary><div className="absolute left-0 z-30 mt-1 w-72 rounded-xl border border-gray-200 bg-white p-3 shadow-xl sm:left-auto sm:right-0">{filters}</div></details>
          <button type="button" onClick={() => show({ kind: 'search' })} aria-label="Search" title="Search (S)" className={ICON_BTN}><Search aria-hidden className="h-5 w-5" /></button>
          {runs && <button type="button" onClick={() => show({ kind: 'history' })} aria-label="History" title="History of changes" className={ICON_BTN}><History aria-hidden className="h-5 w-5" /></button>}
          <select aria-label="View" value={view} onChange={(e) => setView(e.target.value as View)} className="min-h-10 rounded-lg border border-gray-300 bg-white px-3 text-sm font-semibold text-gray-800 max-sm:ml-auto">{VIEWS.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}</select>
        </div>
      </header>

      <Snack message={message} onDone={(text) => { refresh(false); setMessage(text ? { text } : null); }} />
      {q.isError && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {errorMessage(q.error, 'Could not load the calendar.')}{q.data && ' You are seeing the last version.'}
          <button type="button" className="font-semibold underline" onClick={() => q.refetch()}>Try again</button>
        </div>
      )}
      {!!q.data?.missing.length && <p role="alert" className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Could not load {sourcesText(q.data.missing)} just now, so they are not shown. We will keep trying.</p>}
      {!!q.data?.capped.length && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">There are too many {sourcesText(q.data.capped)} on these days to show them all.</p>}

      <div className="gap-5 lg:grid lg:grid-cols-[14rem_minmax(0,1fr)]">
        <aside className="hidden space-y-5 lg:block">
          {canAdd && <button type="button" onClick={create} className={`${PRIMARY} min-h-12 rounded-2xl px-5 shadow-md`}><Plus aria-hidden className="h-5 w-5" /> Create</button>}
          <MiniMonth first={mini} today={today} on={view === 'month' || view === 'year' ? NO_DAYS : days} onPick={(d) => setPicked(d)} heading={(
            <div className="flex items-center justify-between"><h2 className="pl-1 text-sm font-semibold text-gray-900">{monthLabel(mini)}</h2>
              <span><button type="button" aria-label="Small calendar: previous month" onClick={() => setMini(addMonths(mini, -1))} className={ICON_SMALL}><ChevronLeft aria-hidden className="h-4 w-4" /></button>
                <button type="button" aria-label="Small calendar: next month" onClick={() => setMini(addMonths(mini, 1))} className={ICON_SMALL}><ChevronRight aria-hidden className="h-4 w-4" /></button></span></div>
          )} />
          {filters}
          <button type="button" onClick={() => show({ kind: 'keys' })} className="inline-flex items-center gap-2 rounded-lg px-1 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100"><Keyboard aria-hidden className="h-4 w-4" /> Keyboard shortcuts</button>
        </aside>
        <div aria-busy={q.isLoading || q.isPlaceholderData} className={q.isPlaceholderData ? 'opacity-60' : ''}>
          {view === 'month' ? (
            <MonthView {...{ days, today, items, byDay, closed, picked, setPicked, canAdd }} month={picked.slice(0, 7)} onItem={openItem} onDay={openDay}
              onMore={(day, at) => show({ kind: 'day', day }, at)} onEmpty={(day, at) => show({ kind: 'quick', day }, at)} onMove={move} />
          ) : view === 'year' ? <YearView year={picked.slice(0, 4)} today={today} onDay={openDay} onMonth={(first) => { setPicked(first); setView('month'); }} />
            : view === 'schedule' ? <ScheduleView {...{ days, today, byDay }} onItem={openItem} onDay={openDay} />
              : <TimeView {...{ days, today, items, byDay, closed, canAdd }} onItem={openItem} onDay={openDay} onSlot={(day, time, at, endTime) => show({ kind: 'quick', day, time, endTime }, at)} onMove={move} />}
          {q.isLoading && <p className="mt-3 text-sm text-gray-600">Loading…</p>}
          {nothing && <p className="mt-3 text-sm text-gray-600">Nothing {view === 'month' ? `in ${monthLabel(monthStart(picked))}` : view === 'week' ? 'this week' : view === 'days4' ? 'on these days' : 'on this day'}{hidden.size ? ' with these ticks' : ''}.{canAdd && ' Press Create to add something.'}</p>}
        </div>
      </div>

      {canAdd && <button type="button" aria-label="Create" onClick={create}
        className="fixed bottom-6 right-5 z-20 flex h-14 w-14 items-center justify-center rounded-full bg-[#0a6b3b] text-[#ffffff] shadow-lg lg:hidden"><Plus className="h-7 w-7" /></button>}

      {open?.kind === 'quick' && you && (
        <Popup title="New on the calendar" anchor={anchor} onClose={close}>
          <QuickAdd day={open.day} time={open.time} endTime={open.endTime} you={you} onSaved={created} onDirty={setDirty} onMore={(draft) => { show({ kind: 'create', day: draft.day, time: draft.time, draft }); dirty.current = !!draft.title; }} />
        </Popup>
      )}
      {open?.kind === 'create' && you && (
        <Popup title="New on the calendar" onClose={close}><AddPopup day={open.day} time={open.time} draft={open.draft} copyOf={open.copyOf} you={you} calendars={calendars} onSaved={created} onHrSaved={(text) => { dirty.current = false; changed(text); setOpen(null); }} onDirty={() => setDirty(true)} onClose={close} /></Popup>
      )}
      {open?.kind === 'day' && (
        <Popup title={longDayLabel(open.day)} anchor={anchor} onClose={close}>
          <ItemList items={byDay.get(open.day) ?? []} onOpen={openItem} />
          {canAdd && open.day >= today && <button type="button" data-autofocus onClick={() => show({ kind: 'create', day: open.day })} className={`${PRIMARY} mt-4`}><Plus className="h-4 w-4" /> Add to this day</button>}
        </Popup>
      )}
      {open?.kind === 'move' && (
        <Popup title="Move a repeating event" onClose={close}><MoveBox item={open.item} to={open.to} today={today} onPick={(scope, e) => void save(open.item, open.to, scope, e)} onClose={close} /></Popup>
      )}
      {open?.kind === 'calendar' && you && (
        <Popup title={open.calendar ? 'Shared calendar' : 'New shared calendar'} onClose={close}><CalendarForm you={you} existing={open.calendar} onSaved={(text, undo) => { dirty.current = false; changed(text, undo); setOpen(null); }} onDirty={() => setDirty(true)} onCancel={close} /></Popup>
      )}
      {open?.kind === 'search' && (
        <Popup title="Search" onClose={close}><SearchPanel text={sought} onText={setSought} onOpen={(i) => { setPicked(i.day); openItem(i, null); }} /></Popup>
      )}
      {open?.kind === 'keys' && <ShortcutsDialog groups={SHORTCUTS} onClose={close} />}
      {open?.kind === 'history' && (
        <Popup title="History of changes" onClose={close}><HistoryPanel onOpen={(id) => show({ kind: 'company', id })} /></Popup>
      )}
      {open?.kind === 'company' && you && (
        <Popup title="Details" anchor={anchor} onClose={close}><CompanyEventPopup id={open.id} on={open.on} you={you} calendars={calendars} onChanged={changed} onDuplicate={(e) => { const day = open.on?.day ?? e.day; show({ kind: 'create', day: day < today ? today : day, copyOf: e }); }} onDirty={setDirty} onClose={close} /></Popup>
      )}
      {open?.kind === 'hr' && (
        <Popup title="Details" anchor={anchor} onClose={close}><HrItemPopup item={open.item} onSaved={(text) => { dirty.current = false; changed(text); setOpen(null); }} onDirty={() => setDirty(true)} onClose={close} /></Popup>
      )}
      {open?.kind === 'sales' && you && (
        // The sales calendar's own pop-up and rights. Giving it to someone else is done on that calendar.
        <Popup title={open.item.title} anchor={anchor} onClose={close}>
          <ItemPopup item={open.item} you={{ id: you.id, name: you.name, role: 'member', canAssign: false }} people={[]} isAdmin={you.role === 'admin'} onChanged={(m, leads) => { refresh(leads); if (m) showActionMessage(m); }} onDirty={setDirty} onClose={close} />
        </Popup>
      )}
    </div>
  );
}
