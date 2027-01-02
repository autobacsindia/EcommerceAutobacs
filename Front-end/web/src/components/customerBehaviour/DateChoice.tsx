import { ListDateRange } from '@/components/panel/ListControls';
import { istToday } from './words';

const RANGES = [{ days: 1, label: 'Today' }, { days: 7, label: '7 days' }, { days: 30, label: '30 days' }, { days: 90, label: '90 days' }];

/** Recording began part-way through this day (11:52 AM), so it is not a full day either. */
const FIRST_DAY = '2027-01-01';

/** Quick ranges ending today, or any two dates. No dates in the address = the last 7 days. */
export default function DateChoice({ from, to, onChange }: { from: string; to: string; onChange: (dates: { from: string; to: string }) => void }) {
  const today = istToday();
  return (
    <>
      <div role="group" aria-label="Dates" className="flex flex-wrap gap-1.5">
        {RANGES.map((r) => {
          const start = istToday(r.days - 1);
          const active = to === today && from === start;
          return (
            <button key={r.days} type="button" aria-pressed={active} onClick={() => onChange({ from: r.days === 7 ? '' : start, to: '' })}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${active ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
              {r.label}
            </button>
          );
        })}
      </div>
      <ListDateRange label="Dates" from={from} to={to} onChange={(a, b) => onChange({ from: a, to: b })} />
      {from <= FIRST_DAY && (
        <p role="note" className="w-full rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <strong className="font-semibold">Counting since 1 January 2027, 11:52 AM.</strong> Visits before that were not recorded. Paid orders are counted for all the dates you chose.
        </p>
      )}
    </>
  );
}
