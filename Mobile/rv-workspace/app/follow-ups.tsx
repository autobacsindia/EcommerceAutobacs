/**
 * Follow-ups (RV web /team/follow-ups) — GTM: today's target, then a tab per lead
 * source and a sub-tab where a source has parts (lib/followUps.ts):
 *   Waplify     every customer WhatsApp chat (src/chats/ChatInbox, as RV web shows its chats page here)
 *   Meta        the Meta lead sheet (/staff/meta-leads)
 *   Rexa        website leads the WhatsApp AI handed over (?source=whatsapp_chat)
 *   Projects    website consultations, or the Meta sheet's project tab
 *   Website     Rescue (didn't pay) · failed at checkout · stuck at payment ·
 *               abandoned cart · cancelled orders
 * Every list is the SAME list as the Leads tab (src/leads/LeadLists.tsx), so a
 * follow-up recorded anywhere shows everywhere. The server decides who sees and
 * does what on each.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, leadsApi, type LeadSort, type LeadView } from '../src/api';
import { useAccess } from '../src/auth/session';
import { FIRST_LEAD_VIEW } from '../src/lib/leads';
import { projectTabOf, subOf, tabOf } from '../src/lib/followUps';
import { followUpTabsFor } from '../src/lib/metaSwitch';
import { FIRST_SORT, NO_FILTERS, type LeadFilters } from '../src/lib/leadFilters';
import { LeadFilterRow } from '../src/leads/LeadFilterRow';
import { MetaList, WebsiteList } from '../src/leads/LeadLists';
import { CheckoutRescueList } from '../src/sales/CheckoutRescueList';
import { DailyTargetCard } from '../src/sales/DailyTargetCard';
import { ChatInbox } from '../src/chats/ChatInbox';
import { WA_KEY } from '../src/chats/keys';
import { useScreenFocused } from '../src/ui/useScreenFocused';
import { RESCUE_KEY, SALES_ACTIVITY_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Card, ErrorState, Screen, Segmented, T } from '../src/ui';
import { ListSkeleton } from '../src/ui/kit';
import { ChipRow, FilterChip, SearchBar } from '../src/ui/premium';
import { useDebounced } from '../src/ui/useDebounced';
import { usePullRefresh } from '../src/ui/usePullRefresh';

const VIEWS: { value: LeadView; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'free', label: 'Free' },
  { value: 'mine', label: 'Mine' },
  { value: 'resolved', label: 'Resolved' },
];

/** Project enquiries from Meta ads: the sheet tab named for them (RV web PROJECT_TAB). */
function ProjectMetaLeads({ view, q, filters, onSeeFree }: { view: LeadView; q: string; filters: LeadFilters; onSeeFree: () => void }) {
  const tabs = useQuery({ queryKey: ['lead-sheet-tabs'], queryFn: () => leadsApi.metaList({ view: 'all' }), staleTime: 5 * 60_000 });
  if (tabs.isPending) return <ListSkeleton />;
  if (tabs.error && !tabs.data) return <ErrorState message={errorMessage(tabs.error)} onRetry={() => void tabs.refetch()} />;
  const tab = projectTabOf(tabs.data?.tabs);
  return (
    <>
      {!tab ? (
        <Card><T kind="small" style={{ color: colors.warn }}>No sheet tab is named for project enquiries yet, so every Meta lead is shown.</T></Card>
      ) : null}
      <MetaList view={view} q={q} filters={filters} tab={tab || undefined} onSeeFree={onSeeFree} />
    </>
  );
}

export default function FollowUps() {
  const qc = useQueryClient();
  const tabs = followUpTabsFor(useAccess().metaLeads);
  const [tabKey, setTabKey] = useState<string>(tabs[1].key);
  const [subKey, setSubKey] = useState<string | null>(null);
  const [view, setView] = useState<LeadView>(FIRST_LEAD_VIEW);
  const tab = tabOf(tabKey, tabs);
  const sub = subOf(tab, subKey);
  const focused = useScreenFocused(() => void qc.invalidateQueries({ queryKey: WA_KEY }));
  const pull = usePullRefresh(
    () => qc.invalidateQueries({ queryKey: WA_KEY }),
    () => qc.invalidateQueries({ queryKey: SALES_ACTIVITY_KEY }),
    () => qc.invalidateQueries({ queryKey: ['leads'] }),
    () => qc.invalidateQueries({ queryKey: RESCUE_KEY }),
  );
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const [filters, setFilters] = useState<LeadFilters>(NO_FILTERS);
  const [sort, setSort] = useState<LeadSort>(FIRST_SORT);
  const metaLeads = tab.key === 'meta' || (tab.key === 'projects' && !!sub && !sub.source);
  // The two kinds of lead know people by different ids, so filters start fresh on a new tab.
  const pick = (key: string) => { setTabKey(key); setSubKey(null); setFilters(NO_FILTERS); };
  const pickSub = (key: string) => { setSubKey(key); setFilters(NO_FILTERS); };
  const seeFree = () => { setView('free'); setFilters(NO_FILTERS); setText(''); };
  const pickView = (v: LeadView) => { setView(v); if (v !== 'resolved') setFilters((f) => ({ ...f, person: '' })); };
  const rescue = tab.key === 'website' && sub?.key === 'rescue';
  const showsLeadList = tab.key !== 'waplify' && !rescue;

  return (
    <Screen {...pull}>
      <DailyTargetCard />
      <ChipRow>
        {tabs.map((t) => <FilterChip key={t.key} label={t.label} on={t.key === tab.key} onPress={() => pick(t.key)} />)}
      </ChipRow>
      <T kind="small">{tab.hint}</T>
      {tab.subs ? (
        <ChipRow>
          {tab.subs.map((s) => <FilterChip key={s.key} label={s.label} on={s.key === sub?.key} onPress={() => pickSub(s.key)} />)}
        </ChipRow>
      ) : null}
      {sub?.note ? <Card><T kind="small" style={{ color: colors.info }}>{sub.note}</T></Card> : null}
      {showsLeadList ? (
        <>
          <Segmented value={view} onChange={pickView} options={VIEWS} />
          <SearchBar value={text} onChange={setText} placeholder={metaLeads ? 'Name, phone, product or status' : 'Name, phone or email'} />
          <LeadFilterRow
            kind={metaLeads ? 'meta' : 'website'}
            resolved={view === 'resolved'}
            filters={filters}
            fixedTab={tab.key === 'projects'}
            onChange={(f) => setFilters((now) => ({ ...now, ...f }))}
            onPerson={(person) => { if (person && view !== 'resolved') setView('all'); setFilters((now) => ({ ...now, person })); }}
            onClear={() => { setFilters(NO_FILTERS); setSort(FIRST_SORT); }}
            sort={!metaLeads && view !== 'resolved' ? { value: sort, onChange: setSort } : undefined}
          />
        </>
      ) : null}

      {/* key: a new tab is a new list (fresh paging), never the old one's pages. */}
      <View key={`${tab.key}:${sub?.key ?? ''}`} style={{ gap: spacing.sm }}>
        {tab.key === 'waplify' ? <ChatInbox focused={focused} /> : null}
        {tab.key === 'meta' ? <MetaList view={view} q={q} filters={filters} onSeeFree={seeFree} /> : null}
        {tab.key === 'rexa' ? <WebsiteList view={view} q={q} sort={sort} filters={filters} source="whatsapp_chat" onSeeFree={seeFree} /> : null}
        {tab.key === 'projects' && sub?.source ? <WebsiteList view={view} q={q} sort={sort} filters={filters} source={sub.source} onSeeFree={seeFree} /> : null}
        {tab.key === 'projects' && sub && !sub.source ? <ProjectMetaLeads view={view} q={q} filters={filters} onSeeFree={seeFree} /> : null}
        {rescue ? <CheckoutRescueList /> : null}
        {tab.key === 'website' && sub?.source ? <WebsiteList view={view} q={q} sort={sort} filters={filters} source={sub.source} onSeeFree={seeFree} /> : null}
      </View>
    </Screen>
  );
}
