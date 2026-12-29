/**
 * One website error (GET /client-errors/:id, RV web WebsiteErrorsPage
 * ErrorDetail): what it is, whether a fix held, and the latest examples with the
 * browser, customer, order and stack trace. Everything a browser sent is shown
 * as plain text. Marking it resolved shows only when the server says this person
 * may, and never for a filtered one.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, queuesApi, type SiteErrorSample } from '../src/api';
import { useAccess } from '../src/auth/session';
import { formatWhen } from '../src/lib/dates';
import { loaded } from '../src/lib/queryState';
import { contextLine, featureLabel, latestSamples, sampleCustomer, sampleDevice, statusLine, stepLabel } from '../src/lib/siteErrors';
import { MarkError } from '../src/marketing/MarkError';
import { SITE_ERRORS_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, ErrorState, Screen, T } from '../src/ui';
import { DetailSkeleton, Section } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';

function Line({ label, value }: { label: string; value?: string | null }) {
  return value ? <View style={{ gap: 2 }}><T kind="caption">{label}</T><T kind="small" selectable>{value}</T></View> : null;
}

function Sample({ s, message, opensOrders }: { s: SiteErrorSample; message: string; opensOrders: boolean }) {
  const [stack, setStack] = useState(false);
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{formatWhen(s.at)}</T>
      <T kind="small">{sampleDevice(s)}</T>
      {s.url ? <T kind="caption" selectable>{s.url}</T> : null}
      <T kind="small" selectable>Customer: {sampleCustomer(s)}</T>
      {s.message && s.message !== message ? <T kind="small" selectable>{s.message}</T> : null}
      {contextLine(s) ? <T kind="caption" selectable>{contextLine(s)}</T> : null}
      {s.orderId ? (
        opensOrders
          ? <Button label={`Open order ${s.orderId.slice(-8)}`} onPress={() => router.push({ pathname: '/orders/[id]', params: { id: s.orderId! } })} />
          : <T kind="small" selectable>Order {s.orderId}</T>
      ) : null}
      {s.stack ? <Button label={stack ? 'Hide stack trace' : 'Show stack trace'} variant="ghost" onPress={() => setStack(!stack)} /> : null}
      {stack ? <T kind="caption" selectable>{s.stack}</T> : null}
    </Card>
  );
}

export default function SiteErrorScreen() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const opensOrders = useAccess().orderLists.includes('processing');
  const q = useQuery({ queryKey: [...SITE_ERRORS_KEY, 'one', id], queryFn: () => queuesApi.siteError(id) });
  const pull = usePullRefresh(() => q.refetch());
  const v = loaded(q);
  if (v.kind === 'loading') return <DetailSkeleton />;
  if (v.kind === 'failed') return <Screen><ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /></Screen>;
  const { error: e, canResolve } = v.data;
  const samples = latestSamples(e);
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Website error' }} />
      {q.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(q.error)} Showing what was loaded.</T> : null}
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">{stepLabel(e.step)}</T>
        <Line label="Error" value={[e.name, e.message].filter(Boolean).join(': ')} />
        <Line label="Feature" value={featureLabel(e.feature)} />
        <Line label="Page" value={e.path} />
        <Line label="Times" value={e.count.toLocaleString('en-IN')} />
        <Line label="First seen" value={formatWhen(e.firstSeenAt)} />
        <Line label="Last seen" value={formatWhen(e.lastSeenAt)} />
        <Line label="Deploy" value={e.lastRelease} />
        <Line label="Status" value={statusLine(e, formatWhen)} />
      </Card>
      {canResolve && e.status !== 'noise' ? <Section title={e.status === 'open' ? 'Fixed?' : 'Not fixed?'}><MarkError key={e.status} id={e._id} status={e.status} /></Section> : null}
      <T kind="label">Latest examples</T>
      {samples.length ? samples.map((s, i) => <Sample key={`${s.at}-${i}`} s={s} message={e.message} opensOrders={opensOrders} />) : <T kind="small">No examples kept.</T>}
    </Screen>
  );
}
