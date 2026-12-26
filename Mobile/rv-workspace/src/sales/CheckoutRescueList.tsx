/**
 * Follow-ups → Website → Rescue: customers whose website payment failed, expired or
 * was cancelled, biggest first (GET /staff/checkout-rescue), with a fresh payment link
 * on WhatsApp. The same flow as RV web's CheckoutRescueList, and money is never
 * optimistic:
 *   1. "Send WhatsApp link" asks the server for today's price (…/quote);
 *   2. the seller sees that total and confirms;
 *   3. …/send carries the total they saw (expectedTotal) — the server re-prices and
 *      refuses if it moved, so nobody sends a price they did not see.
 * The row changes only once the server answers; the list is re-read after a send.
 */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, gtmApi, type RescueQuote, type RescueRow } from '../api';
import { formatWhen } from '../lib/dates';
import { dialable, rupees } from '../lib/format';
import { itemsLine, rescueStatusLine } from '../lib/followUps';
import { RESCUE_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, T } from '../ui';
import { Empty, PagedList } from '../ui/kit';
import { useNoteCall } from './useNoteCall';

function RescueCard({ row }: { row: RescueRow }) {
  const qc = useQueryClient();
  const noteCall = useNoteCall();
  const [quote, setQuote] = useState<RescueQuote | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const check = useMutation({
    mutationFn: () => gtmApi.rescueQuote(row.leadId),
    onSuccess: (q) => { setQuote(q); setNotice(null); },
    onError: (e) => setNotice({ ok: false, text: errorMessage(e) || 'Could not check the price. Try again.' }),
  });
  const send = useMutation({
    meta: { haptic: true },
    mutationFn: (expectedTotal: number) => gtmApi.rescueSend(row.leadId, expectedTotal),
    onSuccess: (res) => {
      setQuote(null);
      setNotice({ ok: res.outcome === 'sent', text: res.message });
    },
    onError: (e) => {
      setQuote(null);
      setNotice({ ok: false, text: errorMessage(e) || 'Not sent. Refresh the list and try again.' });
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: RESCUE_KEY });
      void qc.invalidateQueries({ queryKey: ['leads'] });
    },
  });
  const busy = check.isPending || send.isPending;
  const status = rescueStatusLine(row.rescue, formatWhen);
  const tel = dialable(row.phone);

  return (
    <Card style={{ gap: spacing.xs }}>
      <T kind="bodyBold">{row.name} <T kind="small">· {row.phone ?? `…${row.phoneEnd}`}</T></T>
      <T kind="small">
        <T kind="bodyBold">{rupees(row.amount)}</T> · {row.reason} {formatWhen(row.lastAt)}{row.attempts > 1 ? ` · tried ${row.attempts} times` : ''}
      </T>
      {row.items.length ? <T kind="caption" numberOfLines={2}>{itemsLine(row.items)}</T> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {row.followingUp ? <Chip icon="person-outline" tone={row.followingUp.mine ? 'info' : 'grey'} label={row.followingUp.mine ? 'You are following up' : `${row.followingUp.name} is following up`} /> : null}
      </View>
      <T kind="caption" style={status.tone === 'bad' ? { color: colors.bad } : undefined}>{status.text}</T>

      {quote ? (
        <View style={{ gap: spacing.xs, backgroundColor: colors.bg, borderRadius: 10, padding: spacing.sm }} accessibilityLabel="Confirm the payment link">
          <T kind="small">
            New link for <T kind="bodyBold">{rupees(quote.total)}</T>
            {quote.changed ? <T kind="small" style={{ color: colors.warn }}> (they tried to pay {rupees(quote.previousTotal)})</T> : null}
          </T>
          {quote.lines.map((l, i) => (
            <T key={i} kind="caption">{l.name}{l.variant ? ` (${l.variant})` : ''} × {l.quantity} — {rupees(l.price)} each</T>
          ))}
          {quote.note ? <T kind="caption">{quote.note}</T> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" onPress={() => setQuote(null)} disabled={send.isPending} style={{ flex: 1 }} />
            <Button label={`Send ${rupees(quote.total)} link`} variant="primary" icon="logo-whatsapp" loading={send.isPending} onPress={() => send.mutate(quote.total)} style={{ flex: 2 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {tel ? <Button label="Call" icon="call-outline" onPress={() => { noteCall('lead', row.leadId); void Linking.openURL(`tel:${tel}`); }} style={{ flex: 1 }} /> : null}
          <Button label="Send WhatsApp link" icon="send-outline" variant="primary" disabled={!row.canSend || busy} loading={check.isPending} onPress={() => check.mutate()} style={{ flex: 2 }} />
        </View>
      )}
      {!row.canSend && row.blocked ? <T kind="caption">{row.blocked}</T> : null}
      {notice ? <T kind="small" style={{ color: notice.ok ? colors.green : colors.bad }}>{notice.text}</T> : null}
    </Card>
  );
}

export function CheckoutRescueList() {
  const query = useInfiniteQuery({
    queryKey: [...RESCUE_KEY],
    queryFn: ({ pageParam }) => gtmApi.rescueList(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const first = query.data?.pages[0];
  return (
    <View style={{ gap: spacing.sm }}>
      {first && !first.templateReady ? (
        <Card><T kind="small" style={{ color: colors.warn }}>The WhatsApp message is waiting for Meta to approve it, so Send is off for now. Call these customers instead.</T></Card>
      ) : null}
      <PagedList
        query={query}
        what="Checkout rescue"
        rowsOf={(p) => p.rows}
        empty={<Empty icon="happy-outline" title="Nobody to rescue right now" />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((r) => <RescueCard key={r.leadId} row={r} />)}</View>}
      />
    </View>
  );
}
