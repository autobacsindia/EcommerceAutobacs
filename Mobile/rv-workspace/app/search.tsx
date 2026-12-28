/**
 * Search everything: orders, leads, customers, tasks and quotations in one box,
 * grouped by type. Each group is its own request (all at once), so a slow or failed
 * one never holds up the rest. Which groups, and what they ask: lib/globalSearch.ts.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, leadsApi, marketingApi, ordersApi, salesApi, tasksApi, workApi } from '../src/api';
import { GROUP_SHOW, MIN_CHARS, runGroup, searchPlaceholder, type SearchApis, type SearchGroup } from '../src/lib/globalSearch';
import { colors, spacing } from '../src/theme';
import { Button, Card, ErrorState, Li, Screen, T, type IconName } from '../src/ui';
import { Empty, ListSkeleton } from '../src/ui/kit';
import { SearchBar, SectionTitle } from '../src/ui/premium';
import { useDebounced } from '../src/ui/useDebounced';
import { useSearchGroups } from '../src/ui/useSearchGroups';
import { Pressable } from '../src/ui/selectable';

const APIS: SearchApis = { orders: ordersApi, leads: leadsApi, sales: salesApi, tasks: tasksApi, work: workApi, marketing: marketingApi };

function Group({ group, q }: { group: SearchGroup; q: string }) {
  const [all, setAll] = useState(false);
  // Switched-off lists change the group, so its size is part of the key.
  const found = useQuery({ queryKey: ['search', group.id, group.sources.length, q], queryFn: () => runGroup(group, APIS, q) });
  const d = found.data;
  const rows = all ? d?.hits ?? [] : d?.hits.slice(0, GROUP_SHOW) ?? [];
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionTitle title={group.title} />
      {found.isPending ? <ListSkeleton rows={1} /> : null}
      {found.error && !d ? <ErrorState message={errorMessage(found.error)} onRetry={() => void found.refetch()} /> : null}
      {d?.partial ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="small" style={{ color: colors.warn }}>Part of this search did not load, so something may be missing.</T>
          <Button label="Try again" onPress={() => void found.refetch()} loading={found.isFetching} />
        </Card>
      ) : null}
      {d && !d.hits.length ? <T kind="small">Nothing found.</T> : null}
      {rows.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {rows.map((h, i) => (
            <Pressable key={h.key} onPress={() => router.push(h.href)} accessibilityRole="button" accessibilityLabel={`${h.title}. ${h.sub}`}>
              <Li last={i === rows.length - 1}>
                <Ionicons name={group.icon as IconName} size={20} color={colors.green} />
                <View style={{ flex: 1, gap: 2 }}>
                  <T kind="bodyBold" numberOfLines={1}>{h.title}</T>
                  {h.sub ? <T kind="small" numberOfLines={1}>{h.sub}</T> : null}
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Li>
            </Pressable>
          ))}
        </Card>
      ) : null}
      {d && !all && d.hits.length > GROUP_SHOW ? <Button label={`Show all ${d.hits.length}`} onPress={() => setAll(true)} /> : null}
      {d?.more && (all || d.hits.length <= GROUP_SHOW) ? <T kind="caption">There are more. Type more of the name or number to narrow it down.</T> : null}
    </View>
  );
}

export default function Search() {
  const groups = useSearchGroups();
  const [text, setText] = useState('');
  const typed = text.trim();
  const q = useDebounced(typed);
  // Clearing the box clears the results at once, not after the pause.
  const ready = q.length >= MIN_CHARS && typed.length >= MIN_CHARS;
  return (
    <Screen>
      <SearchBar value={text} onChange={setText} placeholder={searchPlaceholder(groups)} autoFocus />
      {ready ? groups.map((g) => <Group key={`${g.id}:${q}`} group={g} q={q} />) : (
        <Empty icon="search-outline" title="Search everything in one place" hint="A name, phone number, order number, quotation number or task title." />
      )}
    </Screen>
  );
}
