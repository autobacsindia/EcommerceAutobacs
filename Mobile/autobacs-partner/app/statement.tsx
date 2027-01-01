/**
 * One month's payment statement: what Autobacs paid, the bills dated that month,
 * and what is owed today. READ ONLY; the server adds everything up, on this screen
 * and in the PDF / CSV it makes.
 */
import { useState } from 'react';
import { Linking, Platform, ScrollView, Share, View } from 'react-native';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { shortDate } from '../src/features/enquiry';
import { monthLabel, stepMonth, thisMonth } from '../src/features/statement';
import { formatMoney, formatPaise } from '../src/lib/money';
import { colors, spacing, themed } from '../src/theme';
import { Banner, Button, Card, EmptyState, ErrorState, T } from '../src/ui';
import { Bone } from '../src/ui/Skeleton';

const amount = (paise: number | null, currency = 'INR') => (paise === null ? 'Amount not entered' : formatMoney(paise, currency));

export default function Statement() {
  const [month, setMonth] = useState(() => stepMonth(thisMonth(), -1)); // last month is the finished one
  const q = useQuery({ queryKey: ['payments', 'statement', month], queryFn: () => api.paymentStatement(month) });
  const [demo, setDemo] = useState(false);
  const file = useMutation({
    mutationFn: (v: { format: 'pdf' | 'csv'; share: boolean }) => api.statementLink(month, v.format),
    onSuccess: async ({ url }, v) => {
      if (!url) return setDemo(true);
      if (v.share && Platform.OS !== 'web') await Share.share({ message: `Payment statement, ${monthLabel(month)} (link works for 10 minutes): ${url}` });
      else await Linking.openURL(url);
    },
  });
  const go = (by: number) => { setMonth(stepMonth(month, by)); setDemo(false); file.reset(); };
  const s = q.data;
  return (
    <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }}>
      <View style={styles.row}>
        <Button small variant="outline" icon="chevron-back" label="Before" onPress={() => go(-1)} />
        <T kind="bodyBold" style={{ flex: 1, textAlign: 'center' }}>{monthLabel(month)}</T>
        <Button small variant="outline" icon="chevron-forward" label="Next" disabled={month >= thisMonth()} onPress={() => go(1)} />
      </View>
      {q.isPending ? <><Bone h={120} r={16} /><Bone h={120} r={16} /></> : q.isError || !s ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : !s.linked ? (
        <EmptyState icon="link-outline" title="Not connected yet" body="Our procurement team still has to connect your account to their supplier list." />
      ) : (
        <>
          <Card style={{ gap: spacing.xs }}>
            <T kind="label">Paid to you this month</T>
            {s.totals.length ? s.totals.map((t) => (
              <View key={t.currency}>
                <T kind="h1" style={{ color: colors.green }}>{formatMoney(t.paidPaise, t.currency)}</T>
                {t.creditUsedPaise ? <T kind="caption">plus {formatMoney(t.creditUsedPaise, t.currency)} set off against what you owed us</T> : null}
                {t.amountMissing ? <T kind="caption">{t.amountMissing} payment{t.amountMissing === 1 ? '' : 's'} without an amount yet</T> : null}
              </View>
            )) : <T kind="small">No payments this month.</T>}
            {s.payments.map((p) => (
              <View key={p.id} style={styles.line}>
                <View style={{ flex: 1 }}>
                  <T>{p.byCredit ? 'Set off, no transfer' : amount(p.amountPaise, p.currency)}</T>
                  <T kind="caption" selectable>{[p.paidAt ? shortDate(p.paidAt) : '', p.number, p.reference].filter(Boolean).join(' · ')}</T>
                </View>
                {p.orderNumber ? <T kind="caption">{p.orderNumber}</T> : null}
              </View>
            ))}
          </Card>
          <Card style={{ gap: spacing.xs }}>
            <T kind="label">Your bills dated this month</T>
            {s.bills.length ? (
              <>
                <T kind="h2">{formatPaise(s.billsTotalPaise)}</T>
                {s.billsAmountMissing ? <T kind="caption">{s.billsAmountMissing} without an amount yet</T> : null}
              </>
            ) : <T kind="small">No bills dated this month.</T>}
            {s.bills.map((b) => (
              <View key={b.id} style={styles.line}>
                <View style={{ flex: 1 }}>
                  <T>{b.billNumber || b.number}</T>
                  <T kind="caption">{shortDate(`${b.billDate}T00:00:00+05:30`)}</T>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <T>{amount(b.amountPaise)}</T>
                  <T kind="caption">{b.owedPaise === null ? '' : b.owedPaise ? `${formatPaise(b.owedPaise)} still owed` : 'Paid'}</T>
                </View>
              </View>
            ))}
          </Card>
          <Card style={{ gap: spacing.xs }}>
            <T kind="label">Today</T>
            <T>Autobacs owes you {formatPaise(s.owedNow.totalPaise)}{s.owedNow.more ? ' or more' : ''}</T>
            {s.owedNow.amountMissing ? <T kind="caption">{s.owedNow.amountMissing} bill{s.owedNow.amountMissing === 1 ? '' : 's'} without an amount yet</T> : null}
            {s.creditNow.map((c) => <T key={c.currency}>You owe Autobacs {formatMoney(c.owedToUsPaise, c.currency)}</T>)}
          </Card>
          {s.more ? <Banner tone="warn">This month has more than 500 entries. Only the first 500 are listed and added up.</Banner> : null}
          {file.isError ? <Banner tone="error">{errorMessage(file.error)}</Banner> : null}
          {demo ? <Banner tone="info">Demo mode: the real app opens the file here.</Banner> : null}
          <Button label="Open PDF" icon="document-text-outline" loading={file.isPending} onPress={() => file.mutate({ format: 'pdf', share: false })} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {Platform.OS !== 'web' ? <Button small variant="outline" icon="share-outline" label="Share PDF link" style={{ flexGrow: 1 }} disabled={file.isPending} onPress={() => file.mutate({ format: 'pdf', share: true })} /> : null}
            <Button small variant="outline" icon="grid-outline" label="Open spreadsheet" style={{ flexGrow: 1 }} disabled={file.isPending} onPress={() => file.mutate({ format: 'csv', share: false })} />
          </View>
          {Platform.OS !== 'web' ? <T kind="caption">Anyone with the link can open the statement for 10 minutes. To send the file itself, open the PDF and share it from there.</T> : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = themed(() => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line },
}));
