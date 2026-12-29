/**
 * Company revenue (RV web admin/revenue), the summary only. The admin only.
 * Every figure is the server's and counts each sale once, GST included. Zoho
 * uploads, the bills to check and the list of every sale are on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { adminCompanyApi, errorMessage } from '../src/api';
import type { RevenuePeriod, RevenueSummary } from '../src/api/adminCompany';
import { formatMonth, formatWhen } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { loaded } from '../src/lib/queryState';
import { colors } from '../src/theme';
import { Card, ErrorState, Li, Screen, Segmented, T } from '../src/ui';
import { DetailSkeleton, Section } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { REVENUE_KEY } from '../src/work/keys';

function Row({ label, value, warn, last }: { label: string; value: string; warn?: boolean; last?: boolean }) {
  return <Li last={last}><T kind="small" style={{ flex: 1 }}>{label}</T><T kind="bodyBold" style={warn ? { color: colors.warn } : undefined}>{value}</T></Li>;
}

function Body({ s }: { s: RevenueSummary }) {
  const { website: w, zoho: z, unbilled: u } = s.revenue;
  const sw = s.sales.website;
  return (
    <>
      <Card style={{ gap: 4 }}>
        <T kind="caption">Revenue · {s.period.label} · GST included</T>
        <T kind="h1">{rupees(s.revenue.total)}</T>
      </Card>
      <Section title="Where it comes from">
        <Row label="Zoho Books bills" value={rupees(z.total)} />
        <Row label="Website and sales orders not yet in Zoho" value={rupees(w.total)} />
        <Row label="Paid, no sale bill yet" value={rupees(u.total)} last={!u.needsCheck.count} />
        {u.needsCheck.count ? <Row label={`To check, not counted (${u.needsCheck.count})`} value={rupees(u.needsCheck.total)} warn last /> : null}
      </Section>
      <Section title={`Sales: ${s.sales.total}`}>
        <Row label="Billed in Zoho" value={String(s.sales.zoho)} />
        <Row label="Orders not yet in Zoho, delivered" value={String(sw.delivered)} />
        <Row label="Orders not yet in Zoho, on the way" value={String(sw.shipped + sw.processing)} />
        <Row label="Paid, no sale bill yet" value={String(s.sales.unbilled)} last={!s.sales.zohoCancelled} />
        {s.sales.zohoCancelled ? <Row label="Zoho bills cancelled by credit note, not counted" value={String(s.sales.zohoCancelled)} last /> : null}
      </Section>
      <Section title="Orders not yet in Zoho">
        <Row label={`Website (${w.bySource.web.count})`} value={rupees(w.bySource.web.total)} />
        <Row label={`Old website (${w.bySource.woocommerce.count})`} value={rupees(w.bySource.woocommerce.total)} />
        <Row label={`Sales panel (${w.bySource.offline.count})`} value={rupees(w.bySource.offline.total)} last={!w.extraCharges} />
        {w.extraCharges ? <Row label="Extra charges paid" value={rupees(w.extraCharges)} last /> : null}
      </Section>
      <Section title="Zoho Books bills">
        <Row label={`Bills after refunds (${z.count})`} value={rupees(z.total)} />
        <Row label="Refunds already taken off" value={rupees(z.creditNotes)} />
        <Row label="Same bills without GST" value={rupees(z.exGst)} />
        <Row label="Of which still unpaid" value={rupees(z.unpaid)} />
        <Row label={`Of which bills for website orders (${s.zohoMatched.linked.count})`} value={rupees(s.zohoMatched.linked.total)} />
        <Row label={`Of which probably website orders, to check (${s.zohoMatched.needsCheck.count})`} value={rupees(s.zohoMatched.needsCheck.total)} warn={!!s.zohoMatched.needsCheck.count} last />
      </Section>
      <T kind="caption">{s.lastImport ? `Last Zoho upload ${formatWhen(s.lastImport.at)}${s.lastImport.byName ? ` by ${s.lastImport.byName}` : ''}.` : 'No Zoho bills uploaded yet.'}</T>
      <Section title="Month by month">
        {s.months.length ? null : <T kind="small">No sales in this period.</T>}
        {s.months.map((m, i) => (
          <Li key={m.month} last={i === s.months.length - 1}>
            <View style={{ flex: 1, gap: 2 }}>
              <T kind="bodyBold">{formatMonth(m.month)}</T>
              <T kind="caption">{m.sales} sales · website {rupees(m.website)} · Zoho {rupees(m.zoho)}{m.unbilled ? ` · no bill yet ${rupees(m.unbilled)}` : ''}</T>
              {m.needsCheck ? <T kind="caption" style={{ color: colors.warn }}>{m.needsCheck} to check</T> : null}
            </View>
            <T kind="bodyBold">{rupees(m.total)}</T>
          </Li>
        ))}
      </Section>
      <T kind="caption">Cancelled, returned and refunded orders are left out. Uploading Zoho bills, checking them and the list of every sale are on RV web.</T>
    </>
  );
}

export default function Revenue() {
  const qc = useQueryClient();
  const [period, setPeriod] = useState<RevenuePeriod>('fy');
  const query = useQuery({ queryKey: [...REVENUE_KEY, period], queryFn: () => adminCompanyApi.revenue(period) });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: REVENUE_KEY }));
  const state = loaded(query);
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Company revenue' }} />
      <Segmented value={period} onChange={setPeriod} options={[{ value: 'fy', label: 'This financial year' }, { value: 'all', label: 'All time' }]} />
      {state.kind === 'loading' ? <DetailSkeleton /> : state.kind === 'failed' ? <ErrorState message={errorMessage(state.error)} onRetry={() => void query.refetch()} /> : (
        <>
          {query.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(query.error)} Showing what was loaded.</T> : null}
          <Body s={state.data} />
        </>
      )}
    </Screen>
  );
}
