import DateField from '@/components/ui/DateField';
import { FIELD, LABEL } from '@/components/staff/calendar/Popup';
import { COUNT_MAX, EVERY_MAX, WEEK_ORDER, presetsFor, ruleText, weekdayName, weekdayOf, type PresetKey, type RepeatForm } from './recurrence';
import type { Rule } from './types';

const SMALL = 'rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900';
const FREQS: { value: Rule['freq']; one: string; many: string }[] = [
  { value: 'day', one: 'day', many: 'days' }, { value: 'week', one: 'week', many: 'weeks' }, { value: 'month', one: 'month', many: 'months' }, { value: 'year', one: 'year', many: 'years' },
];
const number = (raw: string) => (raw === '' ? NaN : Number(raw));

/** How often, on which days, and until when. */
export default function RepeatFields({ day, value, onChange }: { day: string; value: RepeatForm; onChange: (next: RepeatForm) => void }) {
  const f = value;
  const set = (change: Partial<RepeatForm>) => onChange({ ...f, ...change });
  const setRule = (change: Partial<Rule>) => set({ rule: { ...f.rule, ...change } });
  const presets = presetsFor(day);
  const pick = (key: PresetKey) => {
    // Custom starts from what was chosen before it.
    const from = presets.find((p) => p.key === f.key)?.rule;
    set({ key, ...(key === 'custom' && from ? { rule: { ...from, weekdays: from.weekdays.length ? from.weekdays : [weekdayOf(day)] } } : {}), ...(key === 'workdays' && f.ends === 'after' ? { ends: 'never' as const } : {}) });
  };
  const monthly = presetsFor(day).filter((p) => p.rule?.freq === 'month').map((p) => p.rule!);
  return (
    <div className="space-y-3">
      <div><label htmlFor="cc-repeat" className={LABEL}>Repeat</label>
        <select id="cc-repeat" value={f.key} onChange={(e) => pick(e.target.value as PresetKey)} className={`${FIELD} sm:w-80`}>{presets.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></div>
      {f.key === 'custom' && (
        <div className="space-y-3 rounded-lg bg-gray-50 p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm text-gray-800">
            <span>Every</span>
            <input type="number" inputMode="numeric" min={1} max={EVERY_MAX} aria-label="Repeat every" value={Number.isNaN(f.rule.every) ? '' : f.rule.every} onChange={(e) => setRule({ every: number(e.target.value) })} className={`${SMALL} w-16`} />
            <select aria-label="Days, weeks, months or years" value={f.rule.freq} onChange={(e) => setRule({ freq: e.target.value as Rule['freq'], ...(f.rule.weekdays.length ? {} : { weekdays: [weekdayOf(day)] }) })} className={SMALL}>
              {FREQS.map((x) => <option key={x.value} value={x.value}>{f.rule.every === 1 ? x.one : x.many}</option>)}</select>
          </div>
          {f.rule.freq === 'week' && (
            <div role="group" aria-label="On these days" className="flex flex-wrap gap-1.5">
              {WEEK_ORDER.map((w) => {
                const on = f.rule.weekdays.includes(w);
                return <button key={w} type="button" aria-pressed={on} aria-label={weekdayName(w)} onClick={() => setRule({ weekdays: (on ? f.rule.weekdays.filter((x) => x !== w) : [...f.rule.weekdays, w]).sort() })}
                  className="h-9 min-w-9 rounded-full border border-gray-300 bg-white px-2 text-xs font-semibold text-gray-700 aria-pressed:border-[#0a6b3b] aria-pressed:bg-[#0a6b3b] aria-pressed:text-[#ffffff]">{weekdayName(w).slice(0, 2)}</button>;
              })}
            </div>
          )}
          {f.rule.freq === 'month' && (
            <select aria-label="Which day of the month" value={f.rule.by} onChange={(e) => setRule({ by: e.target.value as Rule['by'] })} className={SMALL}>
              {monthly.map((r) => <option key={r.by} value={r.by}>{ruleText(r, day).replace('Every month on', 'On')}</option>)}</select>
          )}
        </div>
      )}
      {f.key && (
        <fieldset>
          <legend className={LABEL}>Ends</legend>
          <div className="mt-1.5 flex flex-wrap items-start gap-3 text-sm text-gray-800">
            <select aria-label="Ends" value={f.ends} onChange={(e) => set({ ends: e.target.value as RepeatForm['ends'] })} className={SMALL}>
              <option value="never">Never</option><option value="on">On a date</option>{f.key !== 'workdays' && <option value="after">After a number of times</option>}</select>
            {f.ends === 'on' && <DateField value={f.until} min={day} onChange={(v) => set({ until: v })} aria-label="Repeat until" className="w-40 rounded-lg border border-gray-300 px-3 py-2 text-sm" />}
            {f.ends === 'after' && <span className="inline-flex items-center gap-2"><input type="number" inputMode="numeric" min={1} max={COUNT_MAX} aria-label="Number of times" value={Number.isNaN(f.count) ? '' : f.count} onChange={(e) => set({ count: number(e.target.value) })} className={`${SMALL} w-20`} /> times</span>}
          </div>
        </fieldset>
      )}
    </div>
  );
}
