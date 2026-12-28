/**
 * The polished pieces every list and dashboard shares: skeleton placeholders
 * (never a blank screen), calm empty states, stat tiles, menu rows, an inline
 * "why?" box for declines, and PagedList — one place that turns a cursor-paged
 * React Query into skeleton → rows → "Show more", with offline / error + retry.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, StyleSheet, View, type DimensionValue } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { UseInfiniteQueryResult, InfiniteData } from '@tanstack/react-query';
import { ApiError, errorMessage } from '../api/http';
import { colors, font, radius, shadow, spacing } from '../theme';
import { Button, Card, ComingSoon, ErrorState, Field, T, type IconName } from './index';
import { Pressable } from './selectable';

// ── skeletons ────────────────────────────────────────────────────────────────

function usePulse() {
  const [v] = useState(() => new Animated.Value(0.55));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 650, useNativeDriver: true }),
        Animated.timing(v, { toValue: 0.55, duration: 650, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return v;
}

export function Bone({ width = '100%', height = 12, style }: { width?: DimensionValue; height?: number; style?: object }) {
  const opacity = usePulse();
  return <Animated.View style={[{ width, height, borderRadius: 6, backgroundColor: colors.line, opacity }, style]} />;
}

/** A card of placeholder rows shaped like the list that is loading. */
export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <Card style={{ gap: 0, paddingVertical: 4 }} >
      <View accessibilityLabel="Loading" accessible>
        {Array.from({ length: rows }, (_, i) => (
          <View key={i} style={[styles.skRow, i === rows - 1 && { borderBottomWidth: 0 }]}>
            <Bone width="55%" height={14} />
            <Bone width="85%" />
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Bone width={56} height={18} />
              <Bone width={72} height={18} />
            </View>
          </View>
        ))}
      </View>
    </Card>
  );
}

/** Placeholder for a detail screen (header card + two sections). */
export function DetailSkeleton() {
  return (
    <View style={{ padding: spacing.lg, gap: spacing.md }} accessibilityLabel="Loading" accessible>
      <Card style={{ gap: 10 }}>
        <Bone width="45%" height={18} />
        <Bone width="70%" />
        <View style={{ flexDirection: 'row', gap: 6 }}><Bone width={64} height={20} /><Bone width={80} height={20} /></View>
      </Card>
      <Card style={{ gap: 10 }}><Bone width="35%" /><Bone /><Bone width="80%" /></Card>
      <Card style={{ gap: 10 }}><Bone width="35%" /><Bone /><Bone width="60%" /></Card>
    </View>
  );
}

// ── empty / section ──────────────────────────────────────────────────────────

export function Empty({ icon = 'checkmark-done-outline', title, hint }: { icon?: IconName; title: string; hint?: string }) {
  return (
    <Card style={{ alignItems: 'center', gap: 6, paddingVertical: spacing.xl }}>
      <View style={styles.emptyIcon}><Ionicons name={icon} size={26} color={colors.green} /></View>
      <T kind="bodyBold" style={{ textAlign: 'center' }}>{title}</T>
      {hint ? <T kind="small" style={{ textAlign: 'center' }}>{hint}</T> : null}
    </Card>
  );
}

export function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <T kind="label">{title}</T>
        {right}
      </View>
      <Card style={{ gap: spacing.sm }}>{children}</Card>
    </View>
  );
}

// ── dashboard ────────────────────────────────────────────────────────────────

export function StatTile({
  label, value, tone = 'ink', icon, onPress, loading,
}: {
  label: string;
  value: number | string | null | undefined;
  tone?: 'ink' | 'bad' | 'warn' | 'ok' | 'info';
  icon: IconName;
  onPress?: () => void;
  loading?: boolean;
}) {
  const fg = tone === 'ink' ? colors.ink : tone === 'ok' ? colors.green : colors[tone];
  const body = (
    <View style={styles.tile}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Ionicons name={icon} size={18} color={fg} />
        {onPress ? <Ionicons name="chevron-forward" size={14} color={colors.muted} /> : null}
      </View>
      {loading ? <Bone width={36} height={24} /> : <T style={[styles.tileValue, { color: fg }]}>{value ?? '—'}</T>}
      <T kind="caption" numberOfLines={2}>{label}</T>
    </View>
  );
  if (!onPress) return <View style={{ flex: 1 }}>{body}</View>;
  return (
    <Pressable style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.75 }]} onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${value ?? ''}`}>
      {body}
    </Pressable>
  );
}

/** A tappable menu line with an icon and an optional count badge. */
export function NavRow({
  icon, label, hint, count, onPress, onLongPress, pinned, last,
}: { icon: IconName; label: string; hint?: string; count?: number | null; onPress: () => void; onLongPress?: () => void; pinned?: boolean; last?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={count ? `${label}, ${count}` : label}
      style={({ pressed }) => [styles.nav, last && { borderBottomWidth: 0 }, pressed && { backgroundColor: colors.bg }]}
    >
      <View style={styles.navIcon}><Ionicons name={icon} size={18} color={colors.green} /></View>
      <View style={{ flex: 1 }}>
        <T kind="bodyBold">{label}</T>
        {hint ? <T kind="caption">{hint}</T> : null}
      </View>
      {count ? <View style={styles.badge}><T style={styles.badgeText}>{count > 99 ? '99+' : count}</T></View> : null}
      {pinned ? <Ionicons name="bookmark" size={14} color={colors.greenBright} /> : null}
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

// ── reason box (decline / reject) ────────────────────────────────────────────

/**
 * "Why?" inline, instead of a native prompt (Android has none). The confirm
 * button stays off until the reason is long enough for the server.
 */
export function ReasonBox({
  label, placeholder, confirmLabel, busy, onCancel, onConfirm, min = 3,
}: {
  label: string; placeholder?: string; confirmLabel: string; busy?: boolean; min?: number;
  onCancel: () => void; onConfirm: (reason: string) => void;
}) {
  const [text, setText] = useState('');
  const ok = text.trim().length >= min;
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label={label} placeholder={placeholder} value={text} onChangeText={setText} multiline maxLength={500} autoFocus />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Back" onPress={onCancel} style={{ flex: 1 }} disabled={busy} />
        <Button label={confirmLabel} variant="danger" onPress={() => onConfirm(text.trim())} disabled={!ok} loading={busy} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

// ── paged list ───────────────────────────────────────────────────────────────

/**
 * Skeleton while the first page loads; the server's error (or "no internet")
 * with Try again; an empty card; then the rows and "Show more" for the next
 * cursor page. Refetch errors after data keep the rows and add a quiet line.
 */
export function PagedList<P, R>({
  query, rowsOf, render, empty, what,
}: {
  query: UseInfiniteQueryResult<InfiniteData<P>, Error>;
  rowsOf: (page: P) => R[];
  render: (rows: R[]) => ReactNode;
  empty: ReactNode;
  what: string;
}) {
  if (query.isPending) return <ListSkeleton />;
  if (query.error && !query.data) {
    if (query.error instanceof ApiError && query.error.notAvailable) return <ComingSoon what={what} />;
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  const rows = (query.data?.pages ?? []).flatMap(rowsOf);
  return (
    <>
      {query.error ? (
        <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(query.error)} Showing what was loaded.</T>
      ) : null}
      {rows.length ? render(rows) : empty}
      {query.hasNextPage ? (
        <Button label="Show more" onPress={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  skRow: { gap: 8, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
  tile: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 14, gap: 4, minHeight: 100, ...shadow.card },
  tileValue: { fontFamily: font.extrabold, fontSize: 24, lineHeight: 28 },
  nav: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 12, paddingHorizontal: 4,
    borderBottomWidth: 1, borderBottomColor: colors.line,
  },
  navIcon: { width: 38, height: 38, borderRadius: 13, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
  badge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: colors.bad, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: font.bold, fontSize: 11.5, color: colors.onPrimary, lineHeight: 14 },
});
