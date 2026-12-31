import { monthLabel } from '@/lib/monthGrid';
import { useYearHolidays } from './api';
import MiniMonth from './MiniMonth';

const NONE: string[] = [];

/** Twelve months with the holidays marked. A day opens that day, a month's name that month. */
export default function YearView({ year, today, onDay, onMonth }: { year: string; today: string; onDay: (day: string) => void; onMonth: (first: string) => void }) {
  const q = useYearHolidays(year);
  const marked = new Map((q.data ?? []).filter((h) => !h.optional).map((h) => [h.day, h.name]));
  return (
    <div data-testid="year" className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2 xl:grid-cols-4 md:grid-cols-3">
        {Array.from({ length: 12 }, (_, m) => `${year}-${String(m + 1).padStart(2, '0')}-01`).map((first) => (
          <MiniMonth key={first} first={first} today={today} on={NONE} marked={marked} onPick={onDay}
            heading={<h2><button type="button" onClick={() => onMonth(first)} className="rounded px-1 text-sm font-semibold text-gray-900 hover:underline">{monthLabel(first).split(' ')[0]}</button></h2>} />
        ))}
      </div>
      <p className="mt-4 text-xs text-gray-600">{q.isError ? 'Could not load the holidays just now.' : 'Holidays are marked in red.'}</p>
    </div>
  );
}
