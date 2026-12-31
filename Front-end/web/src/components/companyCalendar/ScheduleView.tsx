import { dayLabel, longDayLabel } from '@/lib/monthGrid';
import { ItemList, type OpenItem } from './ItemChip';
import type { FeedItem } from './types';

/** What is coming, day after day; days with nothing are left out, today never is. */
export default function ScheduleView({ days, today, byDay, onItem, onDay }: { days: string[]; today: string; byDay: Map<string, FeedItem[]>; onItem: OpenItem; onDay: (day: string) => void }) {
  const shown = days.filter((d) => d === today || byDay.get(d)?.length);
  return (
    <div data-testid="schedule" className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white px-2 sm:px-4">
      {!shown.length && <p className="py-6 text-center text-sm text-gray-600">Nothing on these days.</p>}
      {shown.map((d) => {
        const [weekday, date, month] = dayLabel(d).split(' ');
        return (
          <section key={d} aria-label={longDayLabel(d)} className="flex gap-2 py-2 sm:gap-4">
            <button type="button" onClick={() => onDay(d)} aria-label={`${d === today ? 'Today, ' : ''}open ${longDayLabel(d)}`} className="flex w-14 shrink-0 flex-col items-center self-start rounded-lg py-1 hover:bg-gray-100 sm:w-32 sm:flex-row sm:gap-2 sm:px-1">
              <span className={`grid h-8 w-8 place-items-center rounded-full text-lg ${d === today ? 'bg-[#0a6b3b] text-[#ffffff]' : 'text-gray-900'}`}>{date}</span>
              <span className={`text-[11px] font-medium uppercase ${d === today ? 'text-[#0a6b3b]' : 'text-gray-600'}`}>{month}, {weekday}</span>
            </button>
            <div className="min-w-0 flex-1"><ItemList items={byDay.get(d) ?? []} onOpen={onItem} empty="Nothing today." /></div>
          </section>
        );
      })}
    </div>
  );
}
