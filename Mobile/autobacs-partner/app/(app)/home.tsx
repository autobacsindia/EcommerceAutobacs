/**
 * Home: the supplier's day at a glance — what needs them (enquiries to answer,
 * products to fix, stock running low), their stock (units and value at THEIR
 * cost), their products by status, and what Autobacs owes them. Every number
 * is the server's (GET /partner/dashboard).
 */
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage, type Dashboard } from '../../src/api';
import { useSession } from '../../src/auth/session';
import { MoveRow } from '../../src/features/StockCard';
import { dashboardKey } from '../../src/features/listingCache';
import { rolesOf, type PartnerRoles } from '../../src/features/roles';
import { formatPaise } from '../../src/lib/money';
import { colors, elevation, radius, spacing, themed } from '../../src/theme';
import { Button, Card, ErrorState, FadeIn, haptic, Logo, PressableScale, SkeletonDashboard, T, type IconName } from '../../src/ui';
import { useFeatureFlags } from '../../src/featureFlags';

export default function Home() {
  const { account } = useSession();
  const q = useQuery({ queryKey: dashboardKey, queryFn: () => api.dashboard() });
  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl }}
        refreshControl={
          <RefreshControl
            refreshing={q.isRefetching}
            onRefresh={() => {
              haptic.light();
              void q.refetch();
            }}
            tintColor={colors.green}
          />
        }
      >
        <View style={{ paddingVertical: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Logo size={34} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Pressable onPress={() => router.push('/settings')} style={styles.me} accessibilityRole="button" accessibilityLabel="Settings" hitSlop={8}>
              <Ionicons name="settings-outline" size={20} color={colors.green} />
            </Pressable>
            <Pressable onPress={() => router.navigate('/profile')} style={styles.me} accessibilityRole="button" accessibilityLabel="Profile and help" hitSlop={8}>
              <Ionicons name="business-outline" size={20} color={colors.green} />
            </Pressable>
          </View>
        </View>
        <T kind="small">Hello{account?.contactName ? `, ${account.contactName.split(' ')[0]}` : ''}</T>
        <T kind="display" style={{ fontSize: 26, marginBottom: spacing.md }} numberOfLines={1}>
          {account?.companyName ?? 'Your business'}
        </T>
        {q.isPending ? <SkeletonDashboard /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <Body d={q.data} roles={rolesOf(account)} />}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Carkart (our wholesale brand): bulk buying for buyer accounts. The shop itself comes next. */
function CarkartCard() {
  return (
    <Card style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <View style={[styles.todoIcon, { backgroundColor: colors.greenSoft }]}>
          <Ionicons name="cart-outline" size={18} color={colors.green} />
        </View>
        <T kind="label" style={{ flex: 1 }}>Buy from Carkart</T>
      </View>
      <T>Spare parts in bulk at trade prices, packed and shipped by Autobacs.</T>
      <T kind="caption">The Carkart shop opens here soon. Until then, call or WhatsApp our sales team to order.</T>
    </Card>
  );
}

function Body({ d, roles }: { d: Dashboard; roles: PartnerRoles }) {
  // Feature switches (Developer head): a switched-off tool's button is hidden. Unknown → shown.
  const flags = useFeatureFlags();
  const on = (key: string) => flags?.[key] !== false;
  if (!roles.warehouse) {
    return (
      <View style={{ gap: spacing.md }}>
        <FadeIn index={0}><CarkartCard /></FadeIn>
        {on('expenses') ? <Button label="My expenses" icon="receipt-outline" variant="ghost" onPress={() => router.push('/expenses')} /> : null}
      </View>
    );
  }
  const todo: { icon: IconName; text: string; href: Href; tone: string }[] = [];
  if (d.enquiriesWaiting > 0) todo.push({ icon: 'chatbubbles-outline', text: `${d.enquiriesWaiting}${d.enquiriesWaitingMore ? '+' : ''} enquir${d.enquiriesWaiting === 1 ? 'y' : 'ies'} waiting for your price`, href: '/enquiries', tone: colors.green });
  if (d.products.needsFix > 0) todo.push({ icon: 'construct-outline', text: d.products.needsFix === 1 ? '1 product needs a fix' : `${d.products.needsFix} products need a fix`, href: '/products', tone: colors.gold });
  if (d.stock.out > 0 && on('reorder')) todo.push({ icon: 'alert-circle-outline', text: `${d.stock.out} out of stock`, href: '/reorder', tone: colors.red });
  if (d.stock.low > 0 && on('reorder')) todo.push({ icon: 'trending-down-outline', text: `${d.stock.low} running low`, href: '/reorder', tone: colors.gold });

  return (
    <View style={{ gap: spacing.md }}>
      {roles.buyer ? <CarkartCard /> : null}
      <FadeIn index={0}>
      {todo.length ? (
        <Card style={{ gap: 2, paddingVertical: spacing.sm }}>
          <T kind="label" style={{ marginTop: 4 }}>Needs you</T>
          {todo.map((t) => (
            <PressableScale tick key={t.text} onPress={() => router.navigate(t.href)} style={styles.todo} accessibilityRole="button" accessibilityLabel={t.text}>
              <View style={[styles.todoIcon, { backgroundColor: t.tone === colors.green ? colors.greenSoft : t.tone === colors.red ? colors.redSoft : colors.goldSoft }]}>
                <Ionicons name={t.icon} size={18} color={t.tone} />
              </View>
              <T style={{ flex: 1 }}>{t.text}</T>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </PressableScale>
          ))}
        </Card>
      ) : (
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Ionicons name="checkmark-circle" size={22} color={colors.green} />
          <T>All caught up. Nothing needs you right now.</T>
        </Card>
      )}
      </FadeIn>

      <FadeIn index={1} style={styles.tiles}>
        <Tile label="Units in stock" value={d.stock.tracked ? d.stock.units.toLocaleString('en-IN') : '—'} sub={d.stock.tracked ? `${d.stock.tracked} product${d.stock.tracked === 1 ? '' : 's'} counted` : 'Use Received / Count on a product'} />
        <Tile label="Stock value" value={d.stock.tracked ? formatPaise(d.stock.valuePaise) : '—'} sub="at your cost, before GST" />
        <Tile label="Live on Autobacs" value={String(d.products.live)} sub={`${d.products.total} product${d.products.total === 1 ? '' : 's'} in all`} onPress={() => router.navigate('/products')} />
        <Tile label="Autobacs owes you" value={d.owedPaise == null ? '—' : formatPaise(d.owedPaise)} sub={d.linked ? 'open bills' : 'after we connect your account'} onPress={() => router.navigate('/payments')} />
      </FadeIn>

      <FadeIn index={2}>
      <Card style={{ gap: spacing.xs }}>
        <T kind="label">Products</T>
        <View style={styles.statusRow}>
          <Stat n={d.products.live} label="Live" color={colors.green} />
          <Stat n={d.products.waiting} label="Waiting" color={colors.ink2} />
          <Stat n={d.products.needsFix} label="To fix" color={colors.gold} />
          <Stat n={d.products.drafts} label="Drafts" color={colors.muted} />
        </View>
      </Card>
      </FadeIn>

      {d.lowStock.length ? (
        <Card style={{ gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <T kind="label">Running low</T>
            {on('reorder') ? (
              <Pressable onPress={() => router.push('/reorder')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Open the reorder list">
                <T kind="caption" style={{ color: colors.green }}>Reorder list ›</T>
              </Pressable>
            ) : null}
          </View>
          {d.lowStock.map((l) => (
            <Pressable key={l.id} onPress={() => router.push({ pathname: '/listing/[id]', params: { id: l.id } })} style={styles.lowRow} accessibilityRole="button" accessibilityLabel={`${l.title}, ${l.qty} left`}>
              <View style={{ flex: 1 }}>
                <T numberOfLines={1}>{l.title}</T>
                {l.sku ? <T kind="caption">{l.sku}</T> : null}
              </View>
              <View style={[styles.pill, { backgroundColor: l.state === 'out' ? colors.redSoft : colors.goldSoft }]}>
                <T kind="caption" style={{ color: l.state === 'out' ? colors.red : colors.gold }}>{l.state === 'out' ? 'None left' : `${l.qty} left`}</T>
              </View>
            </Pressable>
          ))}
        </Card>
      ) : null}

      {d.recentMoves.length ? (
        <Card style={{ gap: 2 }}>
          <T kind="label">Latest stock changes</T>
          {d.recentMoves.map((m) => <MoveRow key={m.id} m={m} showTitle />)}
        </Card>
      ) : null}

      <Card style={{ gap: spacing.sm }}>
        <T kind="label">Update your stock</T>
        {on('scan') ? <Button label="Scan to check a product" icon="scan-outline" onPress={() => router.push('/scan')} /> : null}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button small label="Receive stock" icon="download-outline" variant="outline" style={{ flex: 1 }}
            onPress={() => router.push({ pathname: '/stock-session', params: { mode: 'receive' } })} />
          {on('stock-count') ? (
            <Button small label="Stock count" icon="calculator-outline" variant="outline" style={{ flex: 1 }}
              onPress={() => router.push({ pathname: '/stock-session', params: { mode: 'count' } })} />
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button small label="Stock report" icon="bar-chart-outline" variant="ghost" style={{ flex: 1 }}
            onPress={() => router.push('/stock-report')} />
          <Button small label="What sells" icon="trending-up-outline" variant="ghost" style={{ flex: 1 }}
            onPress={() => router.push('/sales')} />
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {on('stock-count') ? (
            <Button small label="Stock takes" icon="clipboard-outline" variant="ghost" style={{ flex: 1 }}
              onPress={() => router.push('/stock-takes')} />
          ) : null}
          {on('labels') ? (
            <Button small label="Print labels" icon="barcode-outline" variant="ghost" style={{ flex: 1 }}
              onPress={() => router.push('/labels')} />
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {on('serials') ? (
            <Button small label="Find a serial" icon="search" variant="ghost" style={{ flex: 1 }}
              onPress={() => router.push('/serials')} />
          ) : null}
          <Button small label="Godowns" icon="business-outline" variant="ghost" style={{ flex: 1 }}
            onPress={() => router.push('/godowns')} />
        </View>
      </Card>

      <Button label="Add a product" icon="add" onPress={() => router.push('/listing/new')} />
      {on('expenses') ? <Button label="My expenses" icon="receipt-outline" variant="ghost" onPress={() => router.push('/expenses')} /> : null}
    </View>
  );
}

function Tile({ label, value, sub, onPress }: { label: string; value: string; sub: string; onPress?: () => void }) {
  const body = (
    <>
      <T kind="caption">{label}</T>
      <T kind="h1" style={{ color: colors.ink }} numberOfLines={1}>{value}</T>
      <T kind="caption" numberOfLines={2}>{sub}</T>
    </>
  );
  return onPress ? (
    <PressableScale tick onPress={onPress} style={styles.tile} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`}>
      {body}
    </PressableScale>
  ) : (
    <View style={styles.tile}>{body}</View>
  );
}

function Stat({ n, label, color }: { n: number; label: string; color: string }) {
  return (
    <View style={{ alignItems: 'center', flex: 1 }}>
      <T kind="h1" style={{ color }}>{n}</T>
      <T kind="caption">{label}</T>
    </View>
  );
}

const styles = themed(() => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  me: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
  todo: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 8 },
  todoIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  tile: { flexBasis: '47%', flexGrow: 1, backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: 2, ...elevation.e1 },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between' },
  lowRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 8 },
  pill: { borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 },
}));
