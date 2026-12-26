import { formatDueTime, timeIST } from '@/components/tasks/types';
import { dayLabel, longDayLabel } from '@/lib/monthGrid';
import { Chip, ItemList } from './ItemChip';
import { HOUR_PX, hoursFor, placeDay } from './timeLayout';
import { allDayOn, lookOf, spoken, timeText, type FeedItem } from './types';

const hourLabel = (h: number) => (h === 24 ? '' : `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`);

/** The week (7 days) or one day, by the hour. On a phone the week is a list, day after day. */
export default function TimeView({ days, today, byDay, canAdd, onItem, onDay, onSlot }: {
  days: string[]; today: string; byDay: Map<string, FeedItem[]>; canAdd: boolean;
  onItem: (i: FeedItem) => void; onDay: (day: string) => void; onSlot: (day: string, time: string) => void;
}) {
  const week = days.length > 1;
  const timed = (d: string) => (byDay.get(d) ?? []).filter((i) => !allDayOn(i));
  const { from, to } = hoursFor(days.flatMap(timed));
  const hours = Array.from({ length: to - from }, (_, n) => from + n);
  const cols = { gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` };
  const now = timeIST(new Date());
  const nowTop = ((Number(now.slice(0, 2)) * 60 + Number(now.slice(3, 5)) - from * 60) / 60) * HOUR_PX;

  return (
    <>
      <div data-testid="time-grid" className={`overflow-hidden rounded-xl border border-gray-200 bg-white ${week ? 'hidden md:block' : ''}`}>
        {week && (
          <div className="grid border-b border-gray-200 bg-gray-50 text-xs" style={cols}>
            <span />
            {days.map((d) => (
              <button key={d} type="button" onClick={() => onDay(d)} aria-label={`Open ${longDayLabel(d)}`}
                className={`border-l border-gray-200 px-1 py-2 font-semibold hover:bg-gray-100 ${d === today ? 'text-[#0a6b3b]' : 'text-gray-700'}`}>{dayLabel(d)}{d === today && <span className="block text-[11px]">Today</span>}</button>
            ))}
          </div>
        )}
        <div className="grid border-b border-gray-200" style={cols}>
          <span className="px-1 py-1.5 text-right text-[11px] text-gray-600">All day</span>
          {days.map((d) => <div key={d} className="min-w-0 space-y-0.5 border-l border-gray-100 p-1">{(byDay.get(d) ?? []).filter(allDayOn).map((i) => <Chip key={i.key} item={i} onOpen={onItem} />)}</div>)}
        </div>
        <div className="grid" style={cols}>
          <div aria-hidden>{hours.map((h) => <div key={h} style={{ height: HOUR_PX }} className="pr-1.5 pt-0.5 text-right text-[11px] text-gray-600">{hourLabel(h)}</div>)}</div>
          {days.map((d) => (
            <div key={d} data-day={d} className="relative min-w-0 border-l border-gray-100">
              {hours.map((h) => {
                const time = `${String(h).padStart(2, '0')}:00`;
                // A shortcut for the mouse; the Create button does the same by keyboard.
                return <div key={h} data-slot={time} onClick={canAdd ? () => onSlot(d, time) : undefined} style={{ height: HOUR_PX }} className={`border-t border-gray-100 ${canAdd ? 'cursor-pointer hover:bg-gray-50' : ''}`} />;
              })}
              {d === today && nowTop >= 0 && nowTop <= hours.length * HOUR_PX && <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-red-600" style={{ top: nowTop }} />}
              {placeDay(timed(d), from).map(({ item, top, height, lane, lanes }) => {
                const look = lookOf(item);
                return (
                  <button key={item.key} type="button" onClick={() => onItem(item)} aria-label={spoken(item)} title={`${item.title} · ${timeText(item)}`}
                    style={{ top: top + 1, height: height - 2, left: `calc(${(lane / lanes) * 100}% + 2px)`, width: `calc(${100 / lanes}% - 4px)`, background: look.soft, color: look.ink, borderLeft: `3px solid ${look.main}` }}
                    className="absolute flex flex-col justify-start overflow-hidden rounded px-1.5 py-0.5 text-left text-xs leading-tight hover:brightness-95">
                    {/* Half an hour has room for one line. */}
                    <span className="block w-full truncate font-semibold">{height <= HOUR_PX / 2 && <span className="mr-1 font-normal">{formatDueTime(item.time)}</span>}{item.title}</span>
                    {height > HOUR_PX / 2 && <span className="block w-full truncate">{formatDueTime(item.time)}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {week && (
        <div data-testid="phone-week" className="space-y-4 md:hidden">
          {days.map((d) => (
            <section key={d} aria-label={longDayLabel(d)}>
              <h2 className={`mb-1.5 text-sm font-semibold ${d === today ? 'text-[#0a6b3b]' : 'text-gray-900'}`}>{d === today && 'Today, '}{dayLabel(d)}</h2>
              {(byDay.get(d) ?? []).length ? <ItemList items={byDay.get(d)!} onOpen={onItem} /> : <p className="text-xs text-gray-600">Nothing</p>}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
