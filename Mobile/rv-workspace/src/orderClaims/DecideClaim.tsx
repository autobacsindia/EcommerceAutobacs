/**
 * The marketing head or admin decides one claim: choose the real order, then approve,
 * or reject with a reason. Points are never typed; nothing shows as done until the
 * server answers.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, orderClaimsApi } from '../api';
import { estimateText, pickedOrder, pointsText, type OrderClaim } from '../lib/orderClaims';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { ReasonBox } from '../ui/kit';
import { APPROVALS_KEY, CLAIMS_KEY } from '../work/keys';
import { OrderPick } from './OrderPick';

export function DecideClaim({ claim, onDone }: { claim: OrderClaim; onDone: (message: string) => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const orders = useQuery({ queryKey: [...CLAIMS_KEY, 'orders', claim.id, search], queryFn: () => orderClaimsApi.orders(claim.id, search) });
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: CLAIMS_KEY }), qc.invalidateQueries({ queryKey: APPROVALS_KEY })]);
  const approve = useMutation({
    meta: { haptic: true },
    mutationFn: (orderId: string) => orderClaimsApi.approve(claim.id, orderId),
    onSuccess: (c) => onDone(`Approved. ${c.order?.orderNumber ?? 'The order'} is credited to ${c.submittedBy.name}${c.points === null ? '' : ` with ${pointsText(c.points)}`}.`),
    onSettled: refresh,
  });
  const reject = useMutation({
    meta: { haptic: true },
    mutationFn: (reason: string) => orderClaimsApi.reject(claim.id, reason),
    onSuccess: (c) => onDone(`Rejected. ${c.submittedBy.name} will see the reason.`),
    onSettled: refresh,
  });
  const list = orders.data ?? [];
  const pick = pickedOrder(list, chosen);
  const err = approve.error ?? reject.error;

  return (
    <View style={{ gap: spacing.sm }}>
      <Field label="Search by order ID or phone" value={text} maxLength={60} autoCorrect={false} onChangeText={setText} />
      <Button label="Search" icon="search" onPress={() => { setChosen(null); setSearch(text.trim()); }} disabled={!text.trim() || approve.isPending} loading={orders.isFetching && !!search} />
      {orders.isPending ? <T kind="small">Looking for the order…</T>
        : orders.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(orders.error)}</T>
          : list.length === 0 ? <T kind="small">{search ? 'No order found for that. Check the order ID or phone.' : 'No order is linked yet. Search for it above; points need a real order.'}</T>
            : list.map((o) => (
              <OrderPick key={o.id} order={o} on={pick?.id === o.id} disabled={!!o.block || approve.isPending} onPress={() => setChosen(o.id)}>
                {o.phoneMatches ? <T kind="caption" style={{ color: colors.green }}>Same phone number as the claim</T> : null}
                {o.block ? <T kind="small" style={{ color: colors.warn }}>{o.block.text}</T> : <T kind="bodyBold">{estimateText(o)}</T>}
              </OrderPick>
            ))}
      {err ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(err)}</T> : null}
      {rejecting ? (
        <ReasonBox label="Why is it rejected? (the salesperson sees this)" confirmLabel="Reject" busy={reject.isPending} onCancel={() => setRejecting(false)} onConfirm={(r) => reject.mutate(r)} />
      ) : (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Reject" variant="danger" onPress={() => setRejecting(true)} disabled={approve.isPending} style={{ flex: 1 }} />
          <Button label="Approve" variant="primary" icon="checkmark" onPress={() => pick && approve.mutate(pick.id)} disabled={!pick} loading={approve.isPending} style={{ flex: 1 }} />
        </View>
      )}
    </View>
  );
}
