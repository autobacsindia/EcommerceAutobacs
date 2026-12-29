/**
 * Messages sent to customers (RV web /admin/customer-messages) — admin and the
 * marketing team, READ ONLY: every email and WhatsApp message to a customer,
 * whether it went, and why not. Check the failed ones each day.
 * GET /customer-messages (src/api/customerMessages.ts). Counts are the server's,
 * for the period and channel picked (they do not narrow when a status is picked).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useAccess } from '../src/auth/session';
import { canOpenOrders } from '../src/lib/roles';
import { customerMessagesApi, type CustomerMessage } from '../src/api';
import { istToday, MESSAGE_PERIODS, MESSAGE_STATE, messageMonths, NO_MESSAGE_FILTERS, type MessageFilters, type MessagePeriod, type MessageState } from '../src/api/customerMessages';
import { formatWhen } from '../src/lib/dates';
import { colors, spacing } from '../src/theme';
import { Card, Chip, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { DateField } from '../src/ui/DateField';
import { ChipRow, FilterChip, SearchBar } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { FilterRow, FilterSelect } from '../src/ui/FilterSelect';
import { useDebounced } from '../src/ui/useDebounced';
import { Pressable } from '../src/ui/selectable';

/** In RV web's order: what needs a look first. */
const STATES: MessageState[] = ['failed', 'skipped', 'retrying', 'sent', 'test'];
const KEY = ['customer-messages'] as const;

function Row({ m, canOpenOrder }: { m: CustomerMessage; canOpenOrder: boolean }) {
  const [more, setMore] = useState(false);
  const st = MESSAGE_STATE[m.status];
  return (
    <Card style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <Chip label={st.label} tone={st.tone} />
        <Chip label={m.channel === 'email' ? 'Email' : 'WhatsApp'} tone="grey" />
        {m.delivery && m.channel === 'whatsapp' ? <T kind="caption">({m.delivery})</T> : null}
        <T kind="caption" style={{ marginLeft: 'auto' }}>{formatWhen(m.at)}</T>
      </View>
      <T kind="bodyBold">{m.typeLabel}</T>
      <T kind="small" selectable>{m.customer.name || 'Customer'}{m.to ? ` · ${m.to}` : ''}</T>
      {m.about ? <T kind="caption" numberOfLines={2}>{m.about}</T> : null}
      {m.order && !canOpenOrder ? <T kind="small" selectable>Order {m.order.ref}</T> : null}
      {m.order && canOpenOrder ? (
        <Pressable onPress={() => router.push({ pathname: '/orders/[id]', params: { id: m.order!.id } })} accessibilityRole="link" hitSlop={6}>
          <T kind="label" style={{ color: colors.green }}>Order {m.order.ref} ›</T>
        </Pressable>
      ) : null}
      {m.reason ? (
        <Pressable onPress={() => setMore(!more)} disabled={!m.detail} accessibilityRole={m.detail ? 'button' : undefined}>
          <T kind="small" style={{ color: m.status === 'failed' ? colors.bad : colors.warn }}>
            {m.reason}{m.attempts > 1 ? ` (tried ${m.attempts} times)` : ''}{m.detail && !more ? '  · show details' : ''}
          </T>
          {more && m.detail ? <T kind="caption" selectable>{m.detail}</T> : null}
        </Pressable>
      ) : null}
    </Card>
  );
}

export default function CustomerMessages() {
  // Only a team with an order list can open an order (the route guard in _layout.tsx); others see its number.
  const canOpenOrder = canOpenOrders(useAccess());
  const [picked, setF] = useState<MessageFilters>({ ...NO_MESSAGE_FILTERS, period: 'today' });
  const [typed, setTyped] = useState('');
  const [order, setOrder] = useState('');
  const q = useDebounced(typed.trim());
  const orderNo = useDebounced(order.trim());
  const f: MessageFilters = { ...picked, q, order: orderNo };
  const set = (patch: Partial<MessageFilters>) => setF((x) => ({ ...x, ...patch }));
  const query = useInfiniteQuery({
    queryKey: [...KEY, f],
    queryFn: ({ pageParam }) => customerMessagesApi.list(f, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const today = istToday();
  const { refreshing, onRefresh } = usePullRefresh(() => query.refetch());
  const c = query.data?.pages[0]?.counts;
  const types = query.data?.pages[0]?.types ?? [];
  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <Stack.Screen options={{ title: 'Messages to customers' }} />
      <T kind="caption">Every email and WhatsApp message to a customer — sent, failed or not sent, and why. Check the failed ones each day. Kept for 90 days. Nothing here sends a message.</T>
      <FilterRow>
        <FilterSelect label="Period" allLabel="All 90 days" value={f.period} onChange={(p) => set({ period: p as MessagePeriod })} options={MESSAGE_PERIODS} />
        {f.period === 'oneMonth' ? <FilterSelect label="Month" allLabel="Choose a month" value={f.month ?? ''} onChange={(month) => set({ month })} options={messageMonths(today)} /> : null}
      </FilterRow>
      {f.period === 'day' ? <DateField label="Day" value={f.day ?? ''} max={today} onChange={(day) => set({ day })} /> : null}
      {f.period === 'between' ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1 }}><DateField label="From" value={f.from ?? ''} max={today} onChange={(from) => set({ from })} /></View>
          <View style={{ flex: 1 }}><DateField label="To" value={f.to ?? ''} max={today} onChange={(to) => set({ to })} /></View>
        </View>
      ) : null}
      {f.from && f.to && f.period === 'between' && f.from > f.to ? <T kind="small" style={{ color: colors.bad }}>The From date is after the To date.</T> : null}
      <Segmented value={f.channel} onChange={(channel) => set({ channel })} options={[{ value: '', label: 'Email + WhatsApp' }, { value: 'email', label: 'Email' }, { value: 'whatsapp', label: 'WhatsApp' }]} />
      <SearchBar value={typed} onChange={setTyped} placeholder="Customer email, phone or name" />
      <SearchBar value={order} onChange={setOrder} placeholder="Order number" />
      <FilterRow active={!!(f.type || f.sort)} onClear={() => set({ type: '', sort: '' })}>
        <FilterSelect label="Message type" allLabel="Every message type" value={f.type ?? ''} onChange={(type) => set({ type })} options={types} />
        <FilterSelect label="Sort" allLabel="Newest first" value={f.sort ?? ''} onChange={(x) => set({ sort: x as MessageFilters['sort'] })} options={[{ value: 'oldest', label: 'Oldest first' }]} />
      </FilterRow>
      <ChipRow>
        <FilterChip label={c ? `All ${c.total}` : 'All'} on={!f.status} onPress={() => set({ status: '' })} />
        {STATES.map((st) => <FilterChip key={st} label={c ? `${MESSAGE_STATE[st].label} ${c[st]}` : MESSAGE_STATE[st].label} on={f.status === st} onPress={() => set({ status: st })} />)}
      </ChipRow>
      <PagedList
        query={query}
        what="Messages sent to customers"
        rowsOf={(p) => p.messages}
        empty={<Empty icon="mail-open-outline" title="No messages here" hint="Try a longer period or clear the search." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((m) => <Row key={m.id} m={m} canOpenOrder={canOpenOrder} />)}</View>}
      />
    </Screen>
  );
}
