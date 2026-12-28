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
import { filterQuery, isNarrowed, type FilterDef } from '../lib/listFilters';
import { FilterRow, FilterSelect } from './FilterSelect';
import { SearchBar } from './premium';
import { useDebounced } from './useDebounced';

export function useListFilters(defs: readonly FilterDef[], startText = '') {
  const [text, setText] = useState(startText);
  const [values, setValues] = useState<Record<string, string>>({});
  const q = useDebounced(text.trim());
  // Built from what is on screen, so the same picks always make the same cache key.
  const key = JSON.stringify(filterQuery(defs, values, q));
  const query = useMemo(() => JSON.parse(key) as ReturnType<typeof filterQuery>, [key]);
  return {
    defs, text, setText, values, query,
    /** Something hides rows, so an empty list means "no match". */
    narrowed: isNarrowed(query),
    set: (k: string, v: string) => setValues((now) => ({ ...now, [k]: v })),
    clear: () => { setValues({}); setText(''); },
  };
}

export function ListFilters({ list, placeholder }: { list: ReturnType<typeof useListFilters>; placeholder: string }) {
  const on = list.defs.some((d) => list.values[d.key]);
  return (
    <>
      <SearchBar value={list.text} onChange={list.setText} placeholder={placeholder} />
      {list.defs.length ? (
        <FilterRow active={on} onClear={list.clear}>
          {list.defs.map((d) => (
            <FilterSelect key={d.key} label={d.label} allLabel={d.allLabel} value={list.values[d.key] ?? ''} onChange={(v) => list.set(d.key, v)} options={d.options} />
          ))}
        </FilterRow>
      ) : null}
    </>
  );
}
