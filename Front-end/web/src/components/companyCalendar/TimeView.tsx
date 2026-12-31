'use client';

import { useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { formatDueTime, timeIST } from '@/components/tasks/types';
import { hoursOn, useOfficeHours } from '@/hooks/queries/useOfficeHours';
import { dayLabel, longDayLabel } from '@/lib/monthGrid';
import { Chip, isDone, placeOf, type GrabItem, type OpenItem } from './ItemChip';
import { byDays, canMove, daysBetween, stretch, toEnd, toStart, type When } from './move';
import { HOUR_PX, minutes, placeDay, slotAt } from './timeLayout';
import { allDayOn, isWaiting, lookOf, spoken, timeText, type CompanyOccurrence, type FeedItem } from './types';
import { dayAt, useDrag } from './useDrag';
import { layoutRow } from './weekLayout';
import { elsewhere, hereTime } from './zone';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => (h === 0 ? '' : `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`);
const OPENS_AT_HOUR = 8;
const NOW_EVERY_MS = 60_000;
/** Dragging this near the top or bottom scrolls the hours. */
const EDGE_PX = 40;
const SCROLL_PX = 12;
const pxOf = (time: string) => (minutes(time) / 60) * HOUR_PX;

/** One day, four days or a week, by the hour. It opens at the working day; the rest is a scroll away. */
export default function TimeView({ days, today, items, byDay, closed, canAdd, onItem, onDay, onSlot, onMove }: {
  days: string[]; today: string; items: FeedItem[]; byDay: Map<string, FeedItem[]>; closed: Set<string>; canAdd: boolean;
  onItem: OpenItem; onDay: (day: string) => void; onSlot: (day: string, time: string, at: DOMRect, endTime?: string) => void; onMove: (item: CompanyOccurrence, to: When) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const hours = useOfficeHours();
  const [now, setNow] = useState(() => timeIST(new Date()));
  useEffect(() => { const t = setInterval(() => setNow(timeIST(new Date())), NOW_EVERY_MS); return () => clearInterval(t); }, []);
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = OPENS_AT_HOUR * HOUR_PX; }, []);

  const allDay = layoutRow(items.filter(allDayOn), days);
  const abroad = elsewhere(days[0]);
  const cols = { gridTemplateColumns: `${abroad ? '6rem' : '3rem'} repeat(${days.length}, minmax(0, 1fr))` };
  const slot = (e: MouseEvent<HTMLElement>, day: string) => {
    if (e.target !== e.currentTarget) return;
    const box = placeOf(e);
    const time = slotAt(e.clientY - box.top);
    onSlot(day, time, new DOMRect(box.left, box.top + (minutes(time) / 60) * HOUR_PX, box.width, HOUR_PX));
  };

  const grid = useRef<HTMLDivElement>(null);
  const drag = useDrag<{ key: string; to: When }>();
  /** The day and the minute under the pointer. */
  const under = (x: number, y: number) => {
    const box = scroller.current?.getBoundingClientRect();
    if (box && y > box.bottom - EDGE_PX) scroller.current!.scrollTop += SCROLL_PX;
    else if (box && y < box.top + EDGE_PX * 3) scroller.current!.scrollTop -= SCROLL_PX;
    const at = dayAt(grid.current, x);
    return at && { day: at.day, min: ((y - at.top) / HOUR_PX) * 60 };
  };
  const grab: GrabItem = (e, item) => {
    if (!canMove(item)) return;
    const from = under(e.clientX, e.clientY);
    if (!from) return;
    const held = from.min - minutes(item.time ?? '00:00');
    drag.begin(e, (x, y) => {
      const at = under(x, y);
      return at && { key: item.key, to: allDayOn(item) ? byDays(item, daysBetween(from.day, at.day)) : toStart(item, at.day, at.min - held) };
    }, ({ to }) => onMove(item, to));
  };
  const stretchEnd: GrabItem = (e, item) => {
    e.stopPropagation();
    if (canMove(item)) drag.begin(e, (x, y) => { const at = under(x, y); return at && { key: item.key, to: toEnd(item, at.min) }; }, ({ to }) => onMove(item, to));
  };
  /** Drawn on the empty hours: a new event from here to there. */
  const draw = (e: ReactPointerEvent<HTMLElement>, day: string) => {
    if (e.target !== e.currentTarget) return;
    const from = under(e.clientX, e.clientY);
    const column = placeOf(e);
    if (from) drag.begin(e, (x, y) => { const at = under(x, y); return at && { key: '', to: stretch(day, from.min, at.min) }; }, ({ to }) => {
      const top = (grid.current?.getBoundingClientRect().top ?? 0) + pxOf(to.time!);
      onSlot(day, to.time!, new DOMRect(column.left, top, column.width, pxOf(to.endTime!) - pxOf(to.time!)), to.endTime!);
    });
  };
  const landing = drag.preview?.to;

  return (
    <div data-testid="time-grid" className="isolate overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div ref={scroller} tabIndex={0} role="region" aria-label="Hours of the day" className="max-h-[calc(100dvh-13rem)] min-h-96 overflow-y-auto lg:max-h-[calc(100dvh-10.5rem)]">
        <div className="sticky top-0 z-20 border-b border-gray-200 bg-white">
          <div className="grid" style={cols}>
            <span className="self-end pb-1 pr-1.5 text-right text-[10px] text-gray-600">{abroad && <span className="mr-2">You</span>}India</span>
            {days.map((d) => (
              <button key={d} type="button" onClick={() => onDay(d)} aria-label={`${d === today ? 'Today, ' : ''}open ${longDayLabel(d)}`} className="group border-l border-gray-200 py-1 text-center">
                <span className={`block text-[11px] font-medium uppercase ${d === today ? 'text-green-800' : 'text-gray-600'}`}>{dayLabel(d).slice(0, 3)}</span>
                <span className={`mx-auto grid h-8 w-8 place-items-center rounded-full text-lg sm:h-9 sm:w-9 sm:text-xl ${d === today ? 'bg-[#0a6b3b] text-[#ffffff]' : 'text-gray-900 group-hover:bg-gray-200'}`}>{Number(d.slice(8))}</span>
              </button>
            ))}
          </div>
          {allDay.lanes > 0 && (
            <div className="grid" style={cols}>
              <span className="pr-1.5 pt-0.5 text-right text-[10px] text-gray-600">All day</span>
              <div className="max-h-28 overflow-y-auto pb-1" style={{ gridColumn: `2 / span ${days.length}` }}>
                <div className="grid gap-y-0.5" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
                  {allDay.segments.map((s) => <div key={s.item.key} className={`min-w-0 ${s.before ? '' : 'pl-0.5'} ${s.after ? '' : 'pr-1'}`} style={{ gridColumn: `${s.col + 1} / span ${s.span}`, gridRow: s.lane + 1 }}><Chip item={s.item} onOpen={onItem} onGrab={grab} ghost={drag.preview?.key === s.item.key} before={s.before} after={s.after} /></div>)}
                </div>
              </div>
            </div>
          )}
        </div>
        <div ref={grid} className="grid" style={cols}>
          <div aria-hidden>{HOURS.map((h) => <div key={h} style={{ height: HOUR_PX }} className="relative"><span className="absolute -top-2 right-1.5 text-[10px] text-gray-600 sm:text-[11px]">{abroad && h > 0 && <span className="mr-1.5 text-gray-500">{hereTime(days[0], `${String(h).padStart(2, '0')}:00`)}</span>}{hourLabel(h)}</span></div>)}</div>
          {days.map((d) => {
            const adds = canAdd && d >= today;
            // The office day is drawn lighter than the rest.
            const open = hoursOn(hours, d);
            const office = closed.has(d) ? 'var(--color-gray-100) 0 100%' : open ? `var(--color-gray-50) 0 ${pxOf(open.start)}px, transparent 0 ${pxOf(open.end)}px, var(--color-gray-50) 0 100%` : 'transparent 0 100%';
            return (
              // A shortcut for the mouse; the Create button does the same by keyboard.
              <div key={d} data-day={d} onClick={adds ? (e) => slot(e, d) : undefined} onPointerDown={adds ? (e) => draw(e, d) : undefined} className={`relative min-w-0 border-l border-gray-200 ${adds ? 'cursor-pointer' : ''}`}
                style={{ height: 24 * HOUR_PX, backgroundImage: `repeating-linear-gradient(to bottom, var(--color-gray-200) 0 1px, transparent 1px ${HOUR_PX}px), linear-gradient(to bottom, ${office})` }}>
                {d === today && <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-[#dc2626]" style={{ top: (minutes(now) / 60) * HOUR_PX }}><span className="absolute -left-1.5 -top-[5px] h-3 w-3 rounded-full bg-[#dc2626]" /></div>}
                {landing && (landing.time && landing.day === landing.endDay ? landing.day === d && (
                  <div aria-hidden data-testid="landing" className="pointer-events-none absolute left-0.5 right-1.5 z-10 overflow-hidden rounded bg-[#0a6b3b] px-1.5 py-0.5 text-xs font-semibold text-[#ffffff] opacity-90 shadow-lg"
                    style={{ top: pxOf(landing.time), height: Math.max(landing.endTime ? pxOf(landing.endTime) - pxOf(landing.time) : 0, HOUR_PX / 2) }}>{timeText(landing)}</div>
                ) : d >= landing.day && d <= landing.endDay && <div aria-hidden data-testid="landing" className="pointer-events-none absolute inset-0 shadow-[inset_0_0_0_2px_#0a6b3b]" />)}
                {placeDay((byDay.get(d) ?? []).filter((i) => !allDayOn(i))).map(({ item, top: y, height, lane, lanes }) => {
                  const look = lookOf(item);
                  return (
                    <button key={item.key} type="button" data-item={item.key} onClick={(e) => onItem(item, placeOf(e))} onPointerDown={(e) => grab(e, item)} aria-label={spoken(item)} title={`${item.title} · ${timeText(item)}`}
                      style={{ top: y + 1, height: height - 2, left: `calc(${(lane / lanes) * 100}% + 1px)`, width: `calc(${100 / lanes}% - 6px)`, background: isWaiting(item) ? 'var(--color-white)' : look.soft, color: isWaiting(item) ? 'var(--color-gray-900)' : look.ink, borderColor: look.main, borderStyle: isWaiting(item) ? 'dashed dashed dashed solid' : 'solid', borderWidth: isWaiting(item) ? '1px 1px 1px 3px' : '0 0 0 3px' }}
                      className={`absolute flex flex-col justify-start overflow-hidden rounded px-1 py-0.5 text-left text-xs leading-tight hover:brightness-95 sm:px-1.5 ${isDone(item) ? 'line-through opacity-60' : ''} ${drag.preview?.key === item.key ? 'opacity-40' : ''}`}>
                      {/* Half an hour has room for one line. */}
                      <span className={`block w-full font-semibold ${height < HOUR_PX ? 'truncate' : 'line-clamp-2'}`}>{item.title}{height < HOUR_PX && <span className="font-normal">, {formatDueTime(item.time)}</span>}</span>
                      {height >= HOUR_PX && <span className="block w-full truncate">{timeText(item)}</span>}
                      {height > HOUR_PX * 1.4 && item.kind === 'company' && item.location && <span className="block w-full truncate">{item.location}</span>}
                      {canMove(item) && item.time && <span aria-hidden data-resize onPointerDown={(e) => stretchEnd(e, item)} className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize" />}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
