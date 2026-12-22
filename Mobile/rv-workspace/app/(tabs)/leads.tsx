/**
 * Leads tab — the GTM leads sheets from RV web:
 *   Website   people who almost bought or asked for help (/staff/leads, open ones),
 *             by source: Rexa (AI hand-overs), project enquiries, failed checkout,
 *             stuck at payment, abandoned cart, cancelled orders (?source=)
 *   Meta      Facebook/Meta form leads with a "next follow-up by" (/staff/meta-leads)
 * Who sees which is lib/roles.ts; who may follow up is the server's answer.
 * Views: All · Free (nobody following up) · Mine. Meta adds Overdue / Due today.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { type LeadView } from '../../src/api';
import { useMe, useAccess } from '../../src/auth/session';
import { LEAD_SOURCES } from '../../src/lib/leads';
import { MetaList, WebsiteList, type MetaView } from '../../src/leads/LeadLists';
import { spacing } from '../../src/theme';
import { Field, Screen, Segmented, T } from '../../src/ui';
import { ChipRow, FilterChip } from '../../src/ui/premium';
import { FeatureOff, FeatureScreen } from '../../src/featureFlags';

type Kind = 'website' | 'meta';

function LeadsTabContent() {
  const access = useAccess();
  const kinds: Kind[] = [...(access.websiteLeads ? ['website' as const] : []), ...(access.metaLeads ? ['meta' as const] : [])];
  const [picked, setKind] = useState<Kind>(kinds[0] ?? 'website');
  // The Meta switch can go off while this tab is open.
  const kind = kinds.includes(picked) ? picked : kinds[0] ?? 'website';
  // The admin follows up no leads, so “Mine” is always empty for them: open on All.
  const [view, setView] = useState<MetaView>(useMe().role === 'admin' ? 'all' : 'mine');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [source, setSource] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const qc = useQueryClient();
  const views: { value: MetaView; label: string }[] = [
    { value: 'mine', label: 'Mine' },
    { value: 'free', label: 'Free' },
    { value: 'all', label: 'All' },
    ...(kind === 'meta' ? [{ value: 'overdue' as const, label: 'Overdue' }, { value: 'today' as const, label: 'Today' }] : []),
  ];
  const safeView: MetaView = kind === 'website' && (view === 'overdue' || view === 'today') ? 'mine' : view;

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
        <Segmented value={kind} onChange={setKind} options={[{ value: 'website', label: 'Website' }, { value: 'meta', label: 'Meta' }]} />
      ) : null}
      <Segmented value={safeView} onChange={setView} options={views} />
      {kind === 'website' ? (
        <ChipRow>
          {LEAD_SOURCES.map((o) => <FilterChip key={o.value || 'all'} label={o.label} on={source === o.value} onPress={() => setSource(o.value)} />)}
        </ChipRow>
      ) : null}
      <View style={{ gap: spacing.xs }}>
        <Field
          label="Search"
          placeholder="Name, phone or product"
          value={text}
          onChangeText={(v) => {
            setText(v);
            if (!v.trim()) setQ('');
          }}
          onSubmitEditing={() => setQ(text.trim())}
          returnKeyType="search"
          autoCorrect={false}
        />
      </View>
      {kind === 'website' ? <WebsiteList view={safeView as LeadView} q={q} source={source} /> : <MetaList view={safeView} q={q} />}
    </Screen>
  );
}

/** Feature switch "Leads" (Developer head, staff panel → Feature switches). */
export default function LeadsTab() {
  return <FeatureScreen feature="leads" name="Leads"><LeadsTabContent /></FeatureScreen>;
}
