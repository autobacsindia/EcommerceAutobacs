/**
 * GST invoices (RV web /team/gst-invoices): dispatched orders still waiting for
 * their GST invoice, so no order leaves without one. Accounts and the admin.
 *   GET /gst-invoices/pending?show=missing|unsent&cursor=   newest first, 25 a page
 *   POST /gst-invoices/orders/:id/send { expectedSends }    "Not sent" tab: email it. A double tap is one email.
 * A row opens the order, where the invoice is uploaded.
 * The total on a row is the server's.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { deskApi, errorMessage, type GstPendingRow, type GstShow } from '../src/api';
import { formatWhen } from '../src/lib/dates';
import { rupees, statusLabel } from '../src/lib/format';
import { canSendGst, gstEmailLine } from '../src/lib/gstInvoice';
import { GST_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { PressScale } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';

/** The send lives beside the card, not inside it, so a tap on it never opens the order. */
function Send({ r }: { r: GstPendingRow }) {
  const qc = useQueryClient();
  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => deskApi.gstSend(r.orderId, { expectedSends: r.sendCount ?? 0, confirmResend: false }),
    // Sent, queued or refused: the list and the order's card are read again.
    onSettled: () => qc.invalidateQueries({ queryKey: GST_KEY }),
  });
  const line = gstEmailLine(r);
  const inv = send.data?.invoice;
  return (
    <View style={{ gap: 4 }}>
      <T kind="small" style={line.bad ? { color: colors.bad } : undefined}>{line.text}</T>
      {inv ? <T kind="small" style={inv.lastSendFailed ? { color: colors.bad } : undefined}>{inv.lastSendFailed ? `Not sent: ${inv.sendError || 'the email did not go through'}` : 'Sending now. It leaves this list once the email goes.'}</T> : null}
      {send.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(send.error)}</T> : null}
      {canSendGst(r) ? <Button label={r.lastSendFailed ? 'Send again' : 'Send to customer'} icon="mail-outline" loading={send.isPending} onPress={() => send.mutate()} /> : null}
    </View>
  );
}

function Row({ r }: { r: GstPendingRow }) {
  return (
    <PressScale
      onPress={() => router.push({ pathname: '/orders/[id]', params: { id: r.orderId, list: 'processing' } })}
      accessibilityLabel={`Order ${r.orderRef}, ${r.customer}`}
    >
      <Card style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }}>{r.orderRef} · {r.customer || '—'}</T>
          {r.total != null ? <T kind="bodyBold">{rupees(r.total)}</T> : null}
        </View>
        {r.number ? <T kind="small">Invoice {r.number}</T> : null}
        <T kind="caption">
          {[statusLabel(r.status), r.dispatchedAt ? `dispatched ${formatWhen(r.dispatchedAt)}` : '', `placed ${formatWhen(r.placedAt)}`].filter(Boolean).join(' · ')}
        </T>
      </Card>
    </PressScale>
  );
}

export default function GstInvoices() {
  const [show, setShow] = useState<GstShow>('missing');
  const query = useInfiniteQuery({
    queryKey: [...GST_KEY, 'pending', show],
    queryFn: ({ pageParam }) => deskApi.gstPending(show, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const pull = usePullRefresh(() => query.refetch());
  const summary = query.data?.pages[0]?.summary;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'GST invoices' }} />
      <T kind="small">Orders that have left us but have no GST invoice yet. The invoice is made in Zoho; open an order here to upload the PDF and send it to the customer.</T>
      <Segmented
        value={show}
        onChange={setShow}
        options={[{ value: 'missing', label: 'Not uploaded' }, { value: 'unsent', label: 'Uploaded, not sent' }]}
      />
      {summary && summary.count > 0 ? <T kind="small">{summary.capped ? `${summary.count}+` : summary.count} order{summary.count === 1 ? '' : 's'}</T> : null}
      <PagedList
        query={query}
        what="GST invoices"
        rowsOf={(p) => p.orders}
        empty={<Empty title={show === 'missing' ? 'Nothing waiting' : 'All sent'} hint={show === 'missing' ? 'Every dispatched order has its GST invoice.' : 'Every uploaded invoice has been sent.'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((r) => <View key={r.orderId} style={{ gap: 6 }}><Row r={r} />{show === 'unsent' ? <Send r={r} /> : null}</View>)}</View>}
      />
    </Screen>
  );
}
