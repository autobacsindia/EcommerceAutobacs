/**
 * Leads tab — the GTM leads sheets from RV web:
 *   Website   people who almost bought or asked for help (/staff/leads, open ones),
 *             by source: Rexa (AI hand-overs), project enquiries, failed checkout,
 *             stuck at payment, abandoned cart, cancelled orders (?source=)
 *   Meta      Facebook/Meta form leads with a "next follow-up by" (/staff/meta-leads)
 * Who sees which is lib/roles.ts; who may follow up is the server's answer.
 * Views: All · Free (nobody following up) · Mine · Resolved (closed by the team). Opens
 * on All, newest first. Filters are RV web's own (lib/leadFilters.ts), run by the server.
 * Meta keeps two shortcuts, My overdue / My due today, which are parts of Mine.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { leadsApi, type LeadSort, type LeadView } from '../../src/api';
import { useAccess } from '../../src/auth/session';
import { FIRST_LEAD_VIEW, LEAD_SOURCES } from '../../src/lib/leads';
import { MetaList, WebsiteList, type MetaView } from '../../src/leads/LeadLists';
import { anyFilter, CAME_IN_FILTERS, DUE_FILTERS, FOLLOW_UP_FILTERS, NO_FILTERS, SORT_OPTIONS, STATUS_FILTERS, type LeadFilters } from '../../src/lib/leadFilters';
import { Screen, Segmented, T } from '../../src/ui';
import { FilterRow, FilterSelect } from '../../src/ui/FilterSelect';
import { ChipRow, FilterChip, SearchBar } from '../../src/ui/premium';
import { useDebounced } from '../../src/ui/useDebounced';
import { FeatureOff, FeatureScreen } from '../../src/featureFlags';

type Kind = 'website' | 'meta';

function LeadsTabContent() {
  const access = useAccess();
  const kinds: Kind[] = [...(access.websiteLeads ? ['website' as const] : []), ...(access.metaLeads ? ['meta' as const] : [])];
  const [picked, setKind] = useState<Kind>(kinds[0] ?? 'website');
  // The Meta switch can go off while this tab is open.
  const kind = kinds.includes(picked) ? picked : kinds[0] ?? 'website';
  const [view, setView] = useState<MetaView>(FIRST_LEAD_VIEW);
  const [sort, setSort] = useState<LeadSort>('newest');
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const [filters, setFilters] = useState<LeadFilters>(NO_FILTERS);
  const [source, setSource] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const qc = useQueryClient();
  const views: { value: MetaView; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'free', label: 'Free' },
    { value: 'mine', label: 'Mine' },
    { value: 'resolved', label: 'Resolved' },
  ];
  const pick = (f: Partial<LeadFilters>) => setFilters((now) => ({ ...now, ...f }));
  const metaPeople = useQuery({ queryKey: ['lead-filter-people', 'meta'], queryFn: () => leadsApi.metaFilterPeople(), enabled: access.metaLeads, staleTime: 5 * 60_000 });
  const webPeople = useQuery({ queryKey: ['lead-filter-people', 'website'], queryFn: () => leadsApi.websiteFilterPeople(), enabled: access.websiteLeads, staleTime: 5 * 60_000 });
  // The sheet's tabs with their counts come with every Meta page; one unfiltered read fills the picker.
  const sheet = useQuery({ queryKey: ['lead-sheet-tabs'], queryFn: () => leadsApi.metaList({ view: 'all' }), enabled: access.metaLeads, staleTime: 5 * 60_000 });
  const due = view === 'overdue' || view === 'today';
  const safeView: MetaView = kind === 'website' && due ? FIRST_LEAD_VIEW : view;

  const seeFree = () => { setView('free'); setFilters(NO_FILTERS); };
  const resolved = safeView === 'resolved';
  // As on RV web: picking a person looks through every lead, so Free or Mine is dropped.
  const choosePerson = (person: string) => {
    if (person && !resolved) setView('all');
    pick({ person });
  };

  if (!kinds.length) return <FeatureOff name="Leads" />;
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try {
          await qc.invalidateQueries({ queryKey: ['leads', kind] });
        } finally {
          setRefreshing(false);
        }
      }}
    >
      <T kind="h1">Leads</T>
      {kinds.length > 1 ? (
        <Segmented value={kind} onChange={(k) => { setKind(k); setFilters(NO_FILTERS); }} options={[{ value: 'website', label: 'Website' }, { value: 'meta', label: 'Meta' }]} />
      ) : null}
      <Segmented value={safeView === 'overdue' || safeView === 'today' ? 'mine' : safeView} onChange={(x) => { setView(x); if (x !== 'resolved') pick({ person: '' }); }} options={views} />
      <SearchBar value={text} onChange={setText} placeholder={kind === 'meta' ? 'Name, phone, product or status' : 'Name, phone or email'} />
      {kind === 'website' ? (
        <ChipRow>
          {LEAD_SOURCES.map((o) => <FilterChip key={o.value || 'all'} label={o.label} on={source === o.value} onPress={() => setSource(o.value)} />)}
        </ChipRow>
      ) : null}
      <FilterRow active={anyFilter(kind, filters, resolved)} onClear={() => setFilters(NO_FILTERS)}>
        {kind === 'meta' ? (
          <>
            {resolved ? null : <FilterChip label="My overdue" on={view === 'overdue'} onPress={() => { setView(view === 'overdue' ? 'mine' : 'overdue'); pick({ person: '', due: '' }); }} />}
            {resolved ? null : <FilterChip label="My due today" on={view === 'today'} onPress={() => { setView(view === 'today' ? 'mine' : 'today'); pick({ person: '', due: '' }); }} />}
            <FilterSelect label="Person" allLabel="Anyone" value={filters.person} onChange={(person) => choosePerson(person)} options={metaPeople.data ?? []} />
            <FilterSelect label="Follow-up" allLabel="Any follow-up" value={filters.followUp} onChange={(followUp) => pick({ followUp })} options={FOLLOW_UP_FILTERS} />
            {resolved ? null : <FilterSelect label="Deadline" allLabel="Any deadline" value={filters.due} onChange={(d) => { if (due) setView('mine'); pick({ due: d as LeadFilters['due'] }); }} options={DUE_FILTERS} />}
            <FilterSelect label="Sheet tab" allLabel="All tabs" value={filters.tab} onChange={(tab) => pick({ tab })} options={(sheet.data?.tabs ?? []).map((t) => ({ value: t.name, label: t.name, count: t.rows }))} />
          </>
        ) : (
          <>
            {resolved ? null : <FilterSelect label="Order" value={sort} onChange={(x) => setSort(x as LeadSort)} options={SORT_OPTIONS} />}
            <FilterSelect label="Person" allLabel="Anyone" value={filters.person} onChange={(person) => choosePerson(person)} options={webPeople.data ?? []} />
            {resolved ? null : <FilterSelect label="Status" allLabel="Open leads" value={filters.status} onChange={(status) => pick({ status })} options={STATUS_FILTERS} />}
            <FilterSelect label="Follow-up" allLabel="Any follow-up" value={filters.followUp} onChange={(followUp) => pick({ followUp })} options={FOLLOW_UP_FILTERS} />
            <FilterSelect label="Came in" allLabel="Any day" value={filters.cameIn} onChange={(cameIn) => pick({ cameIn })} options={CAME_IN_FILTERS} />
          </>
        )}
      </FilterRow>
      {kind === 'website' ? <WebsiteList view={safeView as LeadView} q={q} source={source} sort={sort} filters={filters} onSeeFree={seeFree} /> : <MetaList view={safeView} q={q} filters={filters} onSeeFree={seeFree} />}
    </Screen>
  );
}

/** Feature switch "Leads" (Developer head, staff panel → Feature switches). */
export default function LeadsTab() {
  return <FeatureScreen feature="leads" name="Leads"><LeadsTabContent /></FeatureScreen>;
}
