import { WEEKDAYS, daySpoken, walk } from '@/components/staff/calendar/SalesCalendar';
import { Chip } from './ItemChip';
import { lookOf, type FeedItem } from './types';

const SHOWN_PER_DAY = 3;
const DOTS = 3;
type Props = {
  days: string[]; month: string; today: string; byDay: Map<string, FeedItem[]>; picked: string; setPicked: (day: string) => void;
  canAdd: boolean; onItem: (i: FeedItem) => void; onDay: (day: string) => void; onEmpty: (day: string) => void;
};

/** Wide screens: names in the cells. Phones: dots, with the chosen day listed underneath by the page. */
export default function MonthView({ days, month, today, byDay, picked, setPicked, canAdd, onItem, onDay, onEmpty }: Props) {
  const tabDay = days.includes(picked) ? picked : days[0];
  return (
    <>
      <div data-grid data-testid="month-grid" className="hidden overflow-hidden rounded-xl border border-gray-200 bg-white md:block">
        <div aria-hidden className="grid grid-cols-7 border-b border-gray-200 bg-gray-50 text-xs font-semibold text-gray-600">{WEEKDAYS.map((w) => <div key={w} className="px-2 py-2">{w}</div>)}</div>
        <div className="grid grid-cols-7">
          {days.map((d) => {
            const list = byDay.get(d) ?? [];
            const other = !d.startsWith(month);
            return (
              // The empty space is a shortcut for the mouse; the day's own button does the same by keyboard.
              <div key={d} data-day={d} onClick={(e) => { if (canAdd && e.target === e.currentTarget) onEmpty(d); }}
                className={`min-h-28 min-w-0 border-b border-r border-gray-100 p-1 [&:nth-child(7n)]:border-r-0 ${canAdd ? 'cursor-pointer hover:bg-gray-50' : ''} ${other ? 'bg-gray-50/60' : ''}`}>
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
      <div data-grid data-testid="phone-month" className="rounded-xl border border-gray-200 bg-white p-2 md:hidden">
        <div aria-hidden className="grid grid-cols-7 text-center text-xs text-gray-600">{WEEKDAYS.map((w) => <span key={w} className="py-1">{w[0]}</span>)}</div>
        <div className="grid grid-cols-7">
          {days.map((d) => {
            const list = byDay.get(d) ?? [];
            return (
              <button key={d} type="button" data-daybtn={d} aria-pressed={d === picked} aria-label={daySpoken(d, list.length, today)}
                onClick={() => setPicked(d)} onKeyDown={(e) => walk(e, d, days, setPicked)}
                className={`flex h-12 flex-col items-center justify-center gap-0.5 rounded-lg text-sm ${d === picked ? 'bg-[#e2f3e9] font-semibold text-[#075030]' : d === today ? 'font-bold text-green-800' : d.startsWith(month) ? 'text-gray-900' : 'text-gray-400'}`}>
                {Number(d.slice(8))}
                <span className="flex h-1.5 gap-0.5">{list.slice(0, DOTS).map((i) => <span key={i.key} className="h-1.5 w-1.5 rounded-full" style={{ background: lookOf(i).main }} />)}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
