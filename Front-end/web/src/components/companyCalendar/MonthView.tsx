'use client';

import { useEffect, useRef, useState } from 'react';
import { WEEKDAYS, daySpoken, walk } from '@/components/staff/calendar/SalesCalendar';
import { longDayLabel } from '@/lib/monthGrid';
import { Chip, placeOf, type GrabItem, type OpenItem } from './ItemChip';
import { byDays, canMove, daysBetween, type When } from './move';
import type { CompanyOccurrence, FeedItem } from './types';
import { dayAt, useDrag } from './useDrag';
import { fitRow, layoutRow } from './weekLayout';

/** One line of a day, and the space the day's number takes. */
const LINE_PX = 22;
const NUMBER_PX = 32;
const ROOM_BEFORE_MEASURED = 4;

type Props = {
  days: string[]; month: string; today: string; items: FeedItem[]; byDay: Map<string, FeedItem[]>; closed: Set<string>; picked: string; setPicked: (day: string) => void;
  canAdd: boolean; onItem: OpenItem; onDay: (day: string) => void; onMore: (day: string, at: DOMRect) => void; onEmpty: (day: string, at: DOMRect) => void; onMove: (item: CompanyOccurrence, to: When) => void;
};

/** The month fills the window; each week shows as many lines as fit, then "+N more". */
export default function MonthView({ days, month, today, items, byDay, closed, picked, setPicked, canAdd, onItem, onDay, onMore, onEmpty, onMove }: Props) {
  const tabDay = days.includes(picked) ? picked : days[0];
  const weeks = Array.from({ length: days.length / 7 }, (_, n) => days.slice(n * 7, n * 7 + 7));
  const body = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(ROOM_BEFORE_MEASURED);
  useEffect(() => {
    const el = body.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(([entry]) => setRoom(Math.max(Math.floor((entry.contentRect.height / weeks.length - NUMBER_PX) / LINE_PX), 1)));
    watch.observe(el);
    return () => watch.disconnect();
  }, [weeks.length]);

  const drag = useDrag<{ key: string; to: When }>();
  const grab: GrabItem = (e, item) => {
    if (!canMove(item)) return;
    const from = dayAt(body.current, e.clientX, e.clientY)?.day;
    if (!from) return;
    drag.begin(e, (x, y) => { const at = dayAt(body.current, x, y); return at && { key: item.key, to: byDays(item, daysBetween(from, at.day)) }; }, ({ to }) => onMove(item, to));
  };
  const landing = drag.preview?.to;

  return (
    <div data-grid data-testid="month-grid" className="flex min-h-[34rem] flex-col overflow-hidden rounded-xl border border-gray-200 bg-white lg:h-[calc(100dvh-10.5rem)]">
      <div aria-hidden className="grid grid-cols-7 border-b border-gray-200 text-center text-xs font-medium text-gray-600">{WEEKDAYS.map((w) => <div key={w} className="py-1.5"><span className="sm:hidden">{w[0]}</span><span className="hidden sm:inline">{w}</span></div>)}</div>
      <div ref={body} className="grid flex-1" style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(6rem, 1fr))` }}>
        {weeks.map((week) => {
          const { shown, more } = fitRow(layoutRow(items, week), room, 7);
          return (
            <div key={week[0]} className="relative grid min-w-0 grid-cols-7">
              {week.map((d) => {
                const other = !d.startsWith(month);
                const adds = canAdd && d >= today;
                return (
                  // The empty space is a shortcut for the mouse; the Create button does the same by keyboard.
                  <div key={d} data-day={d} onClick={(e) => { if (adds && e.target === e.currentTarget) onEmpty(d, placeOf(e)); }}
                    className={`min-w-0 border-b border-r border-gray-200 pt-1 text-center [&:nth-child(7n)]:border-r-0 ${adds ? 'cursor-pointer' : ''} ${closed.has(d) ? 'bg-gray-100/70' : ''} ${landing && d >= landing.day && d <= landing.endDay ? 'shadow-[inset_0_0_0_2px_#0a6b3b]' : ''}`}>
                    <button type="button" data-daybtn={d} tabIndex={d === tabDay ? 0 : -1} aria-label={daySpoken(d, byDay.get(d)?.length ?? 0, today)}
                      onFocus={() => setPicked(d)} onKeyDown={(e) => walk(e, d, days, setPicked)} onClick={() => onDay(d)}
                      className={`h-6 w-6 rounded-full text-xs font-medium ${d === today ? 'bg-[#0a6b3b] font-bold text-[#ffffff]' : `${other ? 'text-gray-500' : 'text-gray-900'} hover:bg-gray-200`}`}>{Number(d.slice(8))}</button>
                  </div>
                );
              })}
              <div className="pointer-events-none absolute inset-x-0 grid grid-cols-7 gap-y-0.5" style={{ top: NUMBER_PX, gridAutoRows: LINE_PX - 2 }}>
                {shown.map((s) => (
                  <div key={s.item.key} className={`pointer-events-auto min-w-0 ${s.before ? '' : 'pl-0.5'} ${s.after ? '' : 'pr-1'}`} style={{ gridColumn: `${s.col + 1} / span ${s.span}`, gridRow: s.lane + 1 }}>
                    <Chip item={s.item} onOpen={onItem} onGrab={grab} ghost={drag.preview?.key === s.item.key} before={s.before} after={s.after} />
                  </div>
                ))}
                {more.map((n, col) => n > 0 && (
                  <button key={week[col]} type="button" aria-label={`${n} more on ${longDayLabel(week[col])}`} onClick={(e) => onMore(week[col], placeOf(e))} style={{ gridColumn: col + 1, gridRow: Math.max(room, 1) }}
                    className="pointer-events-auto mx-0.5 truncate rounded px-1 text-left text-xs font-semibold text-gray-700 hover:bg-gray-200">+{n}<span className="hidden sm:inline"> more</span></button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
