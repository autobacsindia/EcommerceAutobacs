import type { ReactNode } from 'react';
import { WEEKDAYS, walk } from '@/components/staff/calendar/SalesCalendar';
import { longDayLabel, monthGrid, monthLabel } from '@/lib/monthGrid';

/** A small month to pick a day from: beside the calendar, and twelve of them as the year. `marked` = holidays. */
export default function MiniMonth({ first, today, on, marked, heading, onPick }: {
  first: string; today: string; /** The days the calendar is showing. */ on: string[]; marked?: Map<string, string>; heading: ReactNode; onPick: (day: string) => void;
}) {
  const days = monthGrid(first);
  const month = first.slice(0, 7);
  const own = days.filter((d) => d.startsWith(month));
  const tabDay = own.find((d) => on.includes(d)) ?? (own.includes(today) ? today : own[0]);
  return (
    <section aria-label={monthLabel(first)}>
      {heading}
      <div data-grid className="grid grid-cols-7 text-center text-[11px]">
        {WEEKDAYS.map((w) => <span key={w} aria-hidden className="py-1 text-gray-600">{w[0]}</span>)}
        {days.map((d) => (d.startsWith(month) ? (
          <button key={d} type="button" data-daybtn={d} tabIndex={d === tabDay ? 0 : -1} title={marked?.get(d)} onKeyDown={(e) => walk(e, d, own, () => undefined)} onClick={() => onPick(d)}
            aria-label={[d === today ? 'Today' : '', longDayLabel(d), marked?.get(d)].filter(Boolean).join(', ')} aria-current={d === today ? 'date' : undefined}
            className={`mx-auto grid h-6 w-6 place-items-center rounded-full ${d === today ? 'bg-[#0a6b3b] font-bold text-[#ffffff]' : marked?.has(d) ? 'bg-[#fde8e8] font-semibold text-[#991b1b]' : on.includes(d) ? 'bg-[#e2f3e9] font-semibold text-[#075030]' : 'text-gray-900 hover:bg-gray-200'}`}>{Number(d.slice(8))}</button>
        ) : <span key={d} />))}
      </div>
    </section>
  );
}
