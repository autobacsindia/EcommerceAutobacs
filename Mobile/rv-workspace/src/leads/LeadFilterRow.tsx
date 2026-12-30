/**
 * The filters over a list of leads, shared by the Leads tab and Follow-ups. The
 * choices are RV web's (lib/leadFilters.ts) and the server does the filtering.
 */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { leadsApi, type LeadSort } from '../api';
import { anyFilter, CAME_IN_FILTERS, DUE_FILTERS, FOLLOW_UP_FILTERS, PICK_DAYS, pickFrom, SORT_OPTIONS, STATUS_FILTERS, type LeadFilters } from '../lib/leadFilters';
import { spacing } from '../theme';
import { DateField } from '../ui/DateField';
import { FilterRow, FilterSelect } from '../ui/FilterSelect';

const STALE = 5 * 60_000;

export function LeadFilterRow({ kind, resolved, filters, onChange, onPerson, onClear, sort, lead, fixedTab = false }: {
  kind: 'website' | 'meta';
  /** The Resolved view: no status, deadline or order there. */
  resolved: boolean;
  filters: LeadFilters;
  onChange: (f: Partial<LeadFilters>) => void;
  /** Its own handler: picking a person also leaves Free / Mine. */
  onPerson: (person: string) => void;
  onClear: () => void;
  sort?: { value: LeadSort; onChange: (s: LeadSort) => void };
  /** Extra chips in front. */
  lead?: ReactNode;
  /** The screen itself fixes the sheet tab (Follow-ups: Projects). */
  fixedTab?: boolean;
}) {
  const meta = kind === 'meta';
  const people = useQuery({ queryKey: ['lead-filter-people', kind], queryFn: () => (meta ? leadsApi.metaFilterPeople() : leadsApi.websiteFilterPeople()), staleTime: STALE });
  // The sheet's tabs with their counts come with every Meta page; one unfiltered read fills the picker.
  const sheet = useQuery({ queryKey: ['lead-sheet-tabs'], queryFn: () => leadsApi.metaList({ view: 'all' }), enabled: meta && !fixedTab, staleTime: STALE });
  const person = <FilterSelect label="Person" allLabel="Anyone" value={filters.person} onChange={onPerson} options={people.data ?? []} />;
  const followUp = <FilterSelect label="Follow-up" allLabel="Any follow-up" value={filters.followUp} onChange={(x) => onChange({ followUp: x })} options={FOLLOW_UP_FILTERS} />;
  return (
    <>
    <FilterRow active={anyFilter(kind, filters, resolved)} onClear={onClear}>
      {lead}
      {sort ? <FilterSelect label="Sort" value={sort.value} onChange={(x) => sort.onChange(x as LeadSort)} options={SORT_OPTIONS} /> : null}
      {person}
      {meta ? (
        <>
          {followUp}
          {resolved ? null : <FilterSelect label="Deadline" allLabel="Any deadline" value={filters.due} onChange={(x) => onChange({ due: x as LeadFilters['due'] })} options={DUE_FILTERS} />}
          {fixedTab ? null : <FilterSelect label="Sheet tab" allLabel="All tabs" value={filters.tab} onChange={(tab) => onChange({ tab })} options={(sheet.data?.tabs ?? []).map((t) => ({ value: t.name, label: t.name, count: t.rows }))} />}
        </>
      ) : (
        <>
          {resolved ? null : <FilterSelect label="Status" allLabel="Open leads" value={filters.status} onChange={(status) => onChange({ status })} options={STATUS_FILTERS} />}
          {followUp}
          <FilterSelect label="Came in" allLabel="Any day" value={filters.cameIn} onChange={(cameIn) => onChange({ cameIn, from: '', to: '' })} options={CAME_IN_FILTERS} />
        </>
      )}
    </FilterRow>
    {!meta && filters.cameIn === PICK_DAYS ? (
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><DateField label="Came in from" value={filters.from} onChange={(from) => onChange(pickFrom(filters, from))} /></View>
        <View style={{ flex: 1 }}><DateField label="To" value={filters.to} min={filters.from || undefined} onChange={(to) => onChange({ to })} /></View>
      </View>
    ) : null}
    </>
  );
}
