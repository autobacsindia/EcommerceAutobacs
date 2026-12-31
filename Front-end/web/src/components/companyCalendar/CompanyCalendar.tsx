'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, History, Plus } from 'lucide-react';
import { useRefreshCalendar } from '@/components/staff/calendar/api';
import { showActionMessage } from '@/components/ui/ActionMessage';
import ItemPopup from '@/components/staff/calendar/ItemPopup';
import Popup, { PLAIN, PRIMARY } from '@/components/staff/calendar/Popup';
import { MonthPicker } from '@/components/staff/calendar/SalesCalendar';
import { errorMessage } from '@/components/staff/sales/types';
import { todayIST } from '@/components/tasks/types';
import { addDays, addMonths, dayLabel, longDayLabel, monthGrid, monthLabel, monthStart } from '@/lib/monthGrid';
import { useCompanyFeed } from './api';
import AddPopup from './AddPopup';
import CompanyEventPopup, { type Undo } from './CompanyEventPopup';
import HistoryPanel from './HistoryPanel';
import HrItemPopup from './HrItemPopup';
import { ItemList } from './ItemChip';
import MonthView from './MonthView';
import Snack, { type SnackMessage } from './Snack';
import TimeView from './TimeView';
import { LAYERS, LAYER_KEYS, groupByDay, layerOf, sourcesText, type CompanyEvent, type CompanyOccurrence, type EventWrite, type FeedItem, type HrItem, type Layer, type SalesItem } from './types';

/**
 * The company calendar, for every team, in the staff, admin and HR panels. The server decides
 * who sees and changes what; the ticks only narrow what it sent.
 */
type View = 'month' | 'week' | 'day';
const VIEWS: { key: View; label: string }[] = [{ key: 'month', label: 'Month' }, { key: 'week', label: 'Week' }, { key: 'day', label: 'Day' }];
const HIDDEN_KEY = 'company-calendar-hidden';
const VIEW_KEY = 'company-calendar-view';
const ICON_BTN = 'rounded-lg p-2 text-gray-700 hover:bg-gray-100';

type Open =
  | { kind: 'create'; day: string; time?: string; copyOf?: CompanyEvent }
  | { kind: 'day'; day: string }
  | { kind: 'history' }
  | { kind: 'company'; id: string; on?: CompanyOccurrence }
  | { kind: 'hr'; item: HrItem }
  | { kind: 'sales'; item: SalesItem };

const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* not remembered, still applied */ } };
const recall = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
function readHidden(): Set<Layer> {
  try { const raw: unknown = JSON.parse(recall(HIDDEN_KEY) ?? '[]'); return new Set(Array.isArray(raw) ? LAYER_KEYS.filter((k) => raw.includes(k)) : []); } catch { return new Set(); }
}
const weekOf = (day: string) => {
  const start = addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, n) => addDays(start, n));
};
const daysFor = (view: View, day: string) => (view === 'month' ? monthGrid(monthStart(day)) : view === 'week' ? weekOf(day) : [day]);

export default function CompanyCalendar() {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const linked = useSearchParams()?.get('event') ?? null;
  const [view, setViewState] = useState<View>('month');
  const [picked, setPicked] = useState(todayIST);
  const [open, setOpen] = useState<Open | null>(null);
  const [message, setMessage] = useState<SnackMessage | null>(null);
  const [hidden, setHidden] = useState<Set<Layer>>(new Set());
  const dirty = useRef(false);
  useEffect(() => {
    setHidden(readHidden());
    const saved = VIEWS.find((v) => v.key === recall(VIEW_KEY));
    if (saved) setViewState(saved.key);
  }, []);

  const days = useMemo(() => daysFor(view, picked), [view, picked]);
  const q = useCompanyFeed(days[0], days[days.length - 1]);
  const refresh = useRefreshCalendar();
  const today = q.data?.today ?? todayIST();
  const you = q.data?.you;
  const canAdd = !!you?.canAdd.length;
  // Someone with only their own events has nothing in the shared history.
  const runs = !!you?.canAdd.some((k) => k !== 'personal');

  // A notification's link opens its event once, then leaves a clean address.
  useEffect(() => {
    if (!linked) return;
    if (/^[a-f\d]{24}$/i.test(linked)) setOpen({ kind: 'company', id: linked });
    router.replace(pathname, { scroll: false });
  }, [linked, pathname, router]);

  const byDay = useMemo(() => groupByDay((q.data?.items ?? []).filter((i) => !hidden.has(layerOf(i))), days), [q.data, hidden, days]);
  const layers = LAYER_KEYS.filter((k) => k !== 'sales' || you?.sales);

  const setView = (v: View) => { setViewState(v); remember(VIEW_KEY, v); };
  const step = (n: number) => {
    if (view !== 'month') { setPicked(addDays(picked, view === 'week' ? 7 * n : n)); return; }
    const next = addMonths(monthStart(picked), n);
    setPicked(today.startsWith(next.slice(0, 7)) ? today : next);
  };
  const toggle = (l: Layer) => {
    const next = new Set(hidden);
    if (!next.delete(l)) next.add(l);
    setHidden(next);
    remember(HIDDEN_KEY, JSON.stringify([...next]));
  };

  const setDirty = useCallback((d: boolean) => { dirty.current = d; }, []);
  const show = (next: Open) => { dirty.current = false; setMessage(null); setOpen(next); };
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
    // A retry can meet the first save: show what was really stored.
    setOpen(res.outcome === 'duplicate' ? { kind: 'company', id: res.event.id } : null);
  };
  const openItem = (i: FeedItem) => show(i.kind === 'company' ? { kind: 'company', id: i.id, on: i } : i.kind === 'hr' ? { kind: 'hr', item: i } : { kind: 'sales', item: i });
  const openDay = (day: string) => { setPicked(day); setView('day'); };

  const what = view === 'month' ? 'month' : view === 'week' ? 'week' : 'day';
  const heading = view === 'week' ? `${dayLabel(days[0])} – ${dayLabel(days[6])}` : longDayLabel(picked);
  const nothing = !!q.data && !q.isPlaceholderData && ![...byDay.entries()].some(([d, l]) => l.length && (view !== 'month' || d.startsWith(picked.slice(0, 7))));
  const filters = (
    <fieldset>
      <legend className="mb-1 text-xs font-semibold text-gray-600">Show</legend>
      {layers.map((l) => {
        const look = LAYERS[l];
        return (
          <label key={l} className="flex min-h-8 items-center gap-2.5 text-sm text-gray-800"><input type="checkbox" checked={!hidden.has(l)} onChange={() => toggle(l)} style={{ accentColor: look.main }} className="h-4 w-4" />
            <span aria-hidden className="rounded p-0.5 text-[#ffffff]" style={{ background: look.main }}><look.icon className="h-3.5 w-3.5" /></span>{look.label}</label>
        );
      })}
    </fieldset>
  );

  return (
    <div className="pb-24 lg:pb-0">
      <header className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-bold text-gray-900">Company calendar</h1>
        <button type="button" onClick={() => setPicked(today)} className={PLAIN}>Today</button>
        <button type="button" onClick={() => step(-1)} aria-label={`Previous ${what}`} className={ICON_BTN}><ChevronLeft className="h-5 w-5" /></button>
        <button type="button" onClick={() => step(1)} aria-label={`Next ${what}`} className={ICON_BTN}><ChevronRight className="h-5 w-5" /></button>
        {view === 'month' ? <MonthPicker first={monthStart(picked)} onPick={(f) => setPicked(today.startsWith(f.slice(0, 7)) ? today : f)} /> : <span aria-live="polite" className="text-lg font-semibold text-gray-900">{heading}</span>}
        <div role="group" aria-label="View" className="ml-auto flex rounded-lg border border-gray-300 bg-white p-0.5">
          {VIEWS.map((v) => <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)} className="min-h-9 rounded-md px-3 text-sm font-medium text-gray-700 hover:bg-gray-100 aria-pressed:bg-[#0a6b3b] aria-pressed:text-[#ffffff]">{v.label}</button>)}
        </div>
        {runs && <button type="button" onClick={() => show({ kind: 'history' })} className={PLAIN}><History aria-hidden className="h-4 w-4" /> History</button>}
        {/* Phones have the round + button instead. The wrapper hides it: PRIMARY sets its own display. */}
        {canAdd && <div className="hidden sm:block"><button type="button" onClick={() => show({ kind: 'create', day: picked < today ? today : picked })} className={PRIMARY}><Plus className="h-4 w-4" /> Create</button></div>}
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

      <div className="gap-6 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)]">
        <aside className="hidden lg:block">{filters}</aside>
        <details className="mb-3 rounded-xl border border-gray-200 bg-white px-3 py-2 lg:hidden"><summary className="cursor-pointer text-sm font-medium text-gray-800">Show and hide</summary><div className="mt-3">{filters}</div></details>
        <div aria-busy={q.isLoading || q.isPlaceholderData} className={q.isPlaceholderData ? 'opacity-60' : ''}>
          {view === 'month' ? (
            <>
              <MonthView {...{ days, today, byDay, picked, setPicked, canAdd }} month={picked.slice(0, 7)} onItem={openItem}
                onDay={(day) => { setPicked(day); show({ kind: 'day', day }); }} onEmpty={(day) => { if (day >= today) show({ kind: 'create', day }); }} />
              <section aria-label="The chosen day" className="mt-4 md:hidden">
                <h2 className="mb-2 text-sm font-semibold text-gray-900">{picked === today ? 'Today, ' : ''}{dayLabel(picked)}</h2>
                {q.isLoading ? <p className="text-sm text-gray-600">Loading…</p> : <ItemList items={byDay.get(picked) ?? []} onOpen={openItem} />}
              </section>
            </>
          ) : <TimeView {...{ days, today, byDay, canAdd }} onItem={openItem} onDay={openDay} onSlot={(day, time) => { if (day >= today) show({ kind: 'create', day, time }); }} />}
          {q.isLoading && <p className="mt-3 text-sm text-gray-600">Loading…</p>}
          {nothing && <p className="mt-3 text-sm text-gray-600">Nothing {view === 'month' ? `in ${monthLabel(monthStart(picked))}` : view === 'week' ? 'this week' : 'on this day'}{hidden.size ? ' with these ticks' : ''}.{canAdd && ' Press Create to add something.'}</p>}
        </div>
      </div>

      {canAdd && <button type="button" aria-label="Create" onClick={() => show({ kind: 'create', day: picked < today ? today : picked })}
        className="fixed bottom-6 right-5 z-20 flex h-14 w-14 items-center justify-center rounded-full bg-[#0a6b3b] text-[#ffffff] shadow-lg sm:hidden"><Plus className="h-7 w-7" /></button>}

      {open?.kind === 'create' && you && (
        <Popup title="New on the calendar" onClose={close}><AddPopup day={open.day} time={open.time} copyOf={open.copyOf} you={you} onSaved={created} onHrSaved={(text) => { dirty.current = false; changed(text); setOpen(null); }} onDirty={() => setDirty(true)} onClose={close} /></Popup>
      )}
      {open?.kind === 'day' && (
        <Popup title={longDayLabel(open.day)} onClose={close}>
          <ItemList items={byDay.get(open.day) ?? []} onOpen={openItem} />
          {canAdd && open.day >= today && <button type="button" data-autofocus onClick={() => show({ kind: 'create', day: open.day })} className={`${PRIMARY} mt-4`}><Plus className="h-4 w-4" /> Add to this day</button>}
        </Popup>
      )}
      {open?.kind === 'history' && (
        <Popup title="History of changes" onClose={close}><HistoryPanel onOpen={(id) => show({ kind: 'company', id })} /></Popup>
      )}
      {open?.kind === 'company' && you && (
        <Popup title="Company calendar" onClose={close}><CompanyEventPopup id={open.id} on={open.on} you={you} onChanged={changed} onDuplicate={(e) => { const day = open.on?.day ?? e.day; show({ kind: 'create', day: day < today ? today : day, copyOf: e }); }} onDirty={setDirty} onClose={close} /></Popup>
      )}
      {open?.kind === 'hr' && (
        <Popup title="Company calendar" onClose={close}><HrItemPopup item={open.item} onSaved={(text) => { dirty.current = false; changed(text); setOpen(null); }} onDirty={() => setDirty(true)} onClose={close} /></Popup>
      )}
      {open?.kind === 'sales' && you && (
        // The sales calendar's own pop-up and rights. Giving it to someone else is done on that calendar.
        <Popup title={open.item.title} onClose={close}>
          <ItemPopup item={open.item} you={{ id: you.id, name: you.name, role: 'member', canAssign: false }} people={[]} isAdmin={you.role === 'admin'} onChanged={(m, leads) => { refresh(leads); if (m) showActionMessage(m); }} onDirty={setDirty} onClose={close} />
        </Popup>
      )}
    </div>
  );
}
