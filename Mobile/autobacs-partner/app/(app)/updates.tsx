/**
 * Updates: what changed for this supplier in the last 30 days — product checks,
 * new enquiries, payments sent, account review. Opening the tab marks them read.
 */
import { useCallback } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, type Update } from '../../src/api';
import { shortDate } from '../../src/features/enquiry';
import { openTarget, updatesKey } from '../../src/features/updates';
import { colors, elevation, radius, spacing } from '../../src/theme';
import { EmptyState, ErrorState, Logo, SkeletonList, T, type IconName } from '../../src/ui';

const ICON: Record<Update['kind'], IconName> = {
  account: 'business-outline',
  listing: 'cube-outline',
  enquiry: 'chatbubbles-outline',
  payment: 'wallet-outline',
  stock: 'alert-circle-outline',
};

export default function Updates() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: updatesKey, queryFn: () => api.updates() });
  const seen = useMutation({
    mutationFn: () => api.markUpdatesSeen(),
    meta: { haptic: false },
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

  const seenAt = q.data?.seenAt ? new Date(q.data.seenAt).getTime() : 0;

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.header}>
        <Logo size={34} />
      </View>
      <View style={{ paddingHorizontal: spacing.lg, marginBottom: spacing.md }}>
        <T kind="display" style={{ fontSize: 26 }}>
          Updates
        </T>
      </View>
      {q.isPending ? (
        <SkeletonList rows={6} />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <FlatList
          data={q.data.notifications}
          keyExtractor={(u) => u.id}
          renderItem={({ item }) => <Row u={item} isNew={new Date(item.at).getTime() > seenAt} />}
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 }}
          ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
          ListEmptyComponent={<EmptyState icon="notifications-outline" title="Nothing new" body="Product checks, new enquiries and payments from the last 30 days show here." />}
        />
      )}
    </SafeAreaView>
  );
}

function Row({ u, isNew }: { u: Update; isNew: boolean }) {
  return (
    <Pressable onPress={() => openTarget(u.target)} style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]} accessibilityRole="button" accessibilityLabel={`${u.title}. ${u.body}`}>
      <View style={styles.icon}>
        <Ionicons name={ICON[u.kind]} size={20} color={colors.green} />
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
      {isNew ? <View style={styles.dot} accessibilityLabel="New" /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  card: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.md, ...elevation.e1 },
  icon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.green, marginTop: 6 },
});
