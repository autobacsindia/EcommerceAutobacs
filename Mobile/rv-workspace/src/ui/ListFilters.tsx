/**
 * Search box + filters over a list, used by every list that has them.
 *
 *   const list = useListFilters(listFilters.returns());
 *   useInfiniteQuery({ queryKey: [..., list.query], queryFn: … api(list.query) … })
 *   <ListFilters list={list} placeholder="Return no., order no. or customer" />
 *
 * `list.query` goes to the server as it is; it changes when typing pauses.
 */
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { CUSTOM_DAYS, filterQuery, isNarrowed, rangeProblem, type FilterDef } from '../lib/listFilters';
import { resultText, type ListCount } from '../lib/listResult';
import { colors, spacing } from '../theme';
import { DateField } from './DateField';
import { FilterRow, FilterSelect } from './FilterSelect';
import { Field, T } from './index';
import { SearchBar } from './premium';
import { useDebounced } from './useDebounced';

export function useListFilters(defs: readonly FilterDef[], startText = '') {
  const [text, setText] = useState(startText);
  const [values, setValues] = useState<Record<string, string>>({});
  const q = useDebounced(text.trim());
  // The amounts are typed too, so they wait for a pause like the search text.
  const min = useDebounced(values.min ?? '');
  const max = useDebounced(values.max ?? '');
  // Built from what is on screen, so the same picks always make the same cache key.
  const key = JSON.stringify(filterQuery(defs, { ...values, min, max }, q));
  const query = useMemo(() => JSON.parse(key) as ReturnType<typeof filterQuery>, [key]);
  return {
    defs, text, setText, values, query,
    /** Something hides rows, so an empty list means "no match". */
    narrowed: isNarrowed(query),
    set: (k: string, v: string) => setValues((now) => ({ ...now, [k]: v })),
    clear: () => { setValues({}); setText(''); },
  };
}

export function ListFilters({ list, placeholder }: { list: ReturnType<typeof useListFilters>; /** Leave out where the server has no search. */ placeholder?: string }) {
  const on = list.defs.some((d) => list.values[d.key]);
  return (
    <>
      {placeholder ? <SearchBar value={list.text} onChange={list.setText} placeholder={placeholder} /> : null}
      {list.defs.length ? (
        <FilterRow active={on} onClear={list.clear}>
          {list.defs.map((d) => (
            <FilterSelect key={d.key} label={d.label} allLabel={d.allLabel} value={list.values[d.key] ?? ''} onChange={(v) => list.set(d.key, v)} options={d.options} />
          ))}
        </FilterRow>
      ) : null}
      {list.defs.map((d) => <RangeBoxes key={d.key} d={d} list={list} />)}
    </>
  );
}

/** The two boxes "Choose dates" and "Choose amounts" open. Either may be left empty. */
function RangeBoxes({ d, list }: { d: FilterDef; list: ReturnType<typeof useListFilters> }) {
  const picked = list.values[d.key];
  const isDates = !!d.custom && picked === CUSTOM_DAYS;
  if (!isDates && !(d.amount && picked)) return null;
  const problem = rangeProblem(d, list.values);
  const [from, to] = [`${d.key}From`, `${d.key}To`];
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          {isDates
            ? <DateField label="From" value={list.values[from] ?? ''} onChange={(v) => list.set(from, v)} />
            : <Field label="From ₹" value={list.values.min ?? ''} onChangeText={(v) => list.set('min', v)} keyboardType="decimal-pad" maxLength={12} />}
        </View>
        <View style={{ flex: 1 }}>
          {isDates
            ? <DateField label="To" value={list.values[to] ?? ''} onChange={(v) => list.set(to, v)} />
            : <Field label="To ₹" value={list.values.max ?? ''} onChangeText={(v) => list.set('max', v)} keyboardType="decimal-pad" maxLength={12} />}
        </View>
      </View>
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
    </View>
  );
}

/** How many match and their total, from the server's own figures (lib/listResult). */
export function ResultLine({ summary, noun, money, owedOnly, also }: {
  summary: ListCount | null | undefined;
  noun: readonly [one: string, many: string];
  money?: boolean;
  owedOnly?: boolean;
  /** A second line, e.g. foreign bills left out of the total. */
  also?: string;
}) {
  const text = resultText(summary, noun, { money, owedOnly });
  if (!text) return null;
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 2 }}>
      <T kind="small">{text}</T>
      {also ? <T kind="caption">{also}</T> : null}
    </View>
  );
}
