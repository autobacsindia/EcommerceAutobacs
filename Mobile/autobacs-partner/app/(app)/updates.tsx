/**
 * Updates: what changed for this supplier in the last 30 days — product checks,
 * new enquiries, payments sent, account review. Opening the tab marks them read.
 */
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, SectionList, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, type Update } from '../../src/api';
import { shortDate } from '../../src/features/enquiry';
import { openTarget, updatesKey } from '../../src/features/updates';
import { groupUpdates, newLabel } from '../../src/features/updateGroups';
import { colors, elevation, radius, spacing, themed } from '../../src/theme';
import { EmptyState, ErrorState, FadeIn, haptic, Logo, PressableScale, SkeletonList, T, type IconName } from '../../src/ui';

/** Icon + colour per kind, so a payment reads differently from a fix at a glance. */
const KIND: Record<Update['kind'], { icon: IconName; fg: string; bg: string }> = {
  account: { icon: 'business-outline', get fg() { return colors.blue; }, get bg() { return colors.blueSoft; } },
  listing: { icon: 'cube-outline', get fg() { return colors.green; }, get bg() { return colors.greenSoft; } },
  enquiry: { icon: 'chatbubbles-outline', get fg() { return colors.green; }, get bg() { return colors.greenSoft; } },
  payment: { icon: 'wallet-outline', get fg() { return colors.green; }, get bg() { return colors.greenSoft; } },
  stock: { icon: 'alert-circle-outline', get fg() { return colors.gold; }, get bg() { return colors.goldSoft; } },
};
const FALLBACK = KIND.listing;

export default function Updates() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: updatesKey, queryFn: () => api.updates() });
  // "Read up to" as it was when this visit marked things read. The feed is
  // refetched on open, and a refetch that lands after "seen" carries the NEW
  // read time — the dots would vanish before the supplier saw them.
  const [visitSeenAt, setVisitSeenAt] = useState<number | null>(null);
  const seen = useMutation({
    mutationFn: () => api.markUpdatesSeen(),
    meta: { haptic: false },
    onMutate: () => {
      const before = qc.getQueryData<Awaited<ReturnType<typeof api.updates>>>(updatesKey)?.seenAt;
      setVisitSeenAt(before ? new Date(before).getTime() : 0);
    },
    // Keep the dots visible on this visit; the badge clears.
    onSuccess: () => qc.setQueryData(updatesKey, (old: Awaited<ReturnType<typeof api.updates>> | undefined) => (old ? { ...old, unread: 0 } : old)),
  });

  // Mark read when the tab is shown and there is something unread (one call per visit).
  const unread = q.data?.unread ?? 0;
  useFocusEffect(
    useCallback(() => {
      if (unread > 0 && !seen.isPending) seen.mutate();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [unread]),
  );
  // Leaving the tab ends the visit: next time, the server's read time applies.
  useFocusEffect(useCallback(() => () => setVisitSeenAt(null), []));

  const seenAt = visitSeenAt ?? (q.data?.seenAt ? new Date(q.data.seenAt).getTime() : 0);
  const items = q.data?.notifications;
  const sections = useMemo(() => groupUpdates(items ?? []), [items]);
  // Counts the dots on screen (they stay for this visit even after "seen" is sent).
  const fresh = useMemo(() => (items ?? []).filter((u) => new Date(u.at).getTime() > seenAt).length, [items, seenAt]);
  const refresh = () => {
    haptic.light();
    void q.refetch();
  };

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.header}>
        <Logo size={34} />
      </View>
      <View style={styles.titleRow}>
        <T kind="display" style={{ fontSize: 26 }}>
          Updates
        </T>
        {fresh ? (
          <View style={styles.newPill}>
            <T kind="caption" style={{ color: colors.onPrimary }}>{newLabel(fresh)}</T>
          </View>
        ) : null}
      </View>
      {q.isPending ? (
        <SkeletonList rows={6} />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(u) => u.id}
          renderSectionHeader={({ section }) => <T kind="overline" style={styles.section}>{section.title}</T>}
          renderItem={({ item, index }) => (
            <FadeIn index={index}>
              <Row u={item} isNew={new Date(item.at).getTime() > seenAt} />
            </FadeIn>
          )}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 }}
          ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={refresh} tintColor={colors.green} />}
          ListEmptyComponent={
            <EmptyState
              icon="notifications-outline"
              title="You're all caught up"
              body="When procurement checks a product, sends you an enquiry or pays a bill, it shows here — and on your phone if notifications are on."
            />
          }
        />
      )}
    </SafeAreaView>
  );
}

function Row({ u, isNew }: { u: Update; isNew: boolean }) {
  const k = KIND[u.kind] ?? FALLBACK;
  return (
    <PressableScale tick onPress={() => openTarget(u.target)} style={[styles.card, isNew && styles.cardNew]} accessibilityRole="button" accessibilityLabel={`${isNew ? 'New. ' : ''}${u.title}. ${u.body}`}>
      <View style={[styles.icon, { backgroundColor: k.bg }]}>
        <Ionicons name={k.icon} size={20} color={k.fg} />
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }}>
            {u.title}
          </T>
          <T kind="caption">{shortDate(u.at)}</T>
        </View>
        <T kind="small">{u.body}</T>
        {u.note ? <T kind="small" style={{ color: colors.gold }}>“{u.note}”</T> : null}
      </View>
      {isNew ? <View style={styles.dot} /> : null}
    </PressableScale>
  );
}

const styles = themed(() => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, marginBottom: spacing.xs },
  newPill: { backgroundColor: colors.green, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3 },
  section: { marginTop: spacing.md, marginBottom: spacing.sm },
  cardNew: { borderColor: colors.greenSoft, backgroundColor: colors.greenFaint },
  card: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.md, ...elevation.e1 },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.green, marginTop: 6 },
}));
