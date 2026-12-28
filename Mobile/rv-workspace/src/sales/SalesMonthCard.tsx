/**
 * GTM Home: "no sale closed in 3 working days", and in the last 10 days of the month the
 * team's target, sold and left (GET /staff/sales-activity/month). The same as RV web's
 * SalesMonthCard. Every figure is the server's; nothing shows the rest of the time, or
 * when it cannot be read.
 */
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { gtmApi } from '../api';
import { formatDay, istDate } from '../lib/dates';
import { monthHeading, progressOf, salesText, wholeRupees } from '../lib/salesActivity';
import { SALES_ACTIVITY_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, T } from '../ui';

function Figure({ label, value }: { label: string; value: number }) {
  return <View style={{ flex: 1 }}><T kind="caption">{label}</T><T kind="bodyBold">{wholeRupees(value)}</T></View>;
}

export function SalesMonthCard() {
  const { data: m } = useQuery({ queryKey: [...SALES_ACTIVITY_KEY, 'month'], queryFn: () => gtmApi.salesMonth(), refetchInterval: 5 * 60_000, retry: 0 });
  if (!m || (!m.countdown && !m.noSale)) return null;
  return (
    <>
      {m.noSale ? (
        <Card style={{ gap: spacing.sm, backgroundColor: colors.warnSoft }}>
          <T kind="bodyBold" style={{ color: colors.warn }}>No sale closed in {m.noSale.days} working days</T>
          <T kind="small">{m.noSale.lastSaleAt ? `Your last sale was paid on ${formatDay(istDate(new Date(m.noSale.lastSaleAt)))}. ` : ''}Pick your most likely customer and try to close one today.</T>
          <Button label="Open my quotations" icon="document-text-outline" onPress={() => router.push('/quotations')} />
        </Card>
      ) : null}
      {m.countdown ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="h2">{monthHeading(m)}</T>
          <View accessible accessibilityLabel="GTM team target" style={{ height: 8, borderRadius: 4, backgroundColor: colors.line, overflow: 'hidden' }}>
            <View style={{ width: `${progressOf(m.done, m.target) * 100}%`, height: 8, backgroundColor: colors.green }} />
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Figure label="Team target" value={m.target} />
            <Figure label="Team sold" value={m.done} />
            <Figure label="Left" value={m.left} />
          </View>
          {m.me ? <T kind="small">Your own: {salesText(m.me.sales, m.me.value)}</T> : null}
        </Card>
      ) : null}
    </>
  );
}
