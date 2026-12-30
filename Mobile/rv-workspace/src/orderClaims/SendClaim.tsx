/**
 * A GTM seller claims a website order they handled (POST /order-claims), as on RV web.
 * Every field is optional. "Sent" shows only after the server saved it; a failed send
 * keeps everything typed and retries as the same claim.
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, orderClaimsApi } from '../api';
import { EMPTY_CLAIM, isEmptyClaim, newClaimId, type ClaimForm } from '../lib/orderClaims';
import { colors } from '../theme';
import { Button, Field, T } from '../ui';
import { Section } from '../ui/kit';
import { CLAIMS_KEY } from '../work/keys';
import { OrderPick } from './OrderPick';

export function SendClaim() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<ClaimForm>(EMPTY_CLAIM);
  const [claimId, setClaimId] = useState(newClaimId);
  const [picked, setPicked] = useState<string | null>(null);
  const [problem, setProblem] = useState('');

  const find = useMutation({
    mutationFn: () => orderClaimsApi.match({ orderRef: f.orderRef, phone: f.customerPhone }),
    onSuccess: (orders) => setPicked(orders.length === 1 && orders[0].block?.code !== 'yours' ? orders[0].id : null),
  });
  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => orderClaimsApi.submit(f, claimId, picked),
    onSuccess: () => { setF(EMPTY_CLAIM); setClaimId(newClaimId()); setPicked(null); find.reset(); setOpen(false); },
    onSettled: () => qc.invalidateQueries({ queryKey: CLAIMS_KEY }),
  });
  const set = (patch: Partial<ClaimForm>) => {
    setF((x) => ({ ...x, ...patch }));
    setProblem('');
    // A different ID or phone names a different order: what was found no longer counts.
    if ('orderRef' in patch || 'customerPhone' in patch) { setPicked(null); find.reset(); }
  };
  const submit = () => {
    if (isEmptyClaim(f)) { setProblem('Fill in at least one detail.'); return; }
    send.mutate();
  };

  if (!open) {
    return (
      <>
        {send.data ? (
          <T kind="small" style={{ color: colors.green }}>
            {send.data.order ? `Sent for order ${send.data.order.orderNumber}. The marketing head will check it.` : 'Sent without an order. The marketing head will look for it.'}
          </T>
        ) : null}
        <Button label="Claim a website order" icon="add" variant="primary" onPress={() => { send.reset(); setOpen(true); }} />
      </>
    );
  }
  const bad = problem || (send.error ? errorMessage(send.error) : '') || (find.error ? errorMessage(find.error) : '');
  return (
    <Section title="Claim a website order">
      <T kind="small">Fill in what you know. Nothing is a must, but an order ID or phone number helps us find the order.</T>
      <Field label="Order ID" placeholder="AB-1A2B3C4D" value={f.orderRef} maxLength={60} autoCapitalize="characters" autoCorrect={false} onChangeText={(orderRef) => set({ orderRef })} />
      <Field label="Customer phone" value={f.customerPhone} maxLength={20} keyboardType="phone-pad" onChangeText={(customerPhone) => set({ customerPhone })} />
      <Button label="Find the order" icon="search" onPress={() => { setProblem(''); find.mutate(); }} loading={find.isPending} disabled={send.isPending || (!f.orderRef.trim() && !f.customerPhone.trim())} />
      {find.data?.length === 0 ? <T kind="small">No order found. You can still send the claim.</T> : null}
      {find.data?.map((o) => {
        const mine = o.block?.code === 'yours';
        return (
          <OrderPick key={o.id} order={o} on={picked === o.id} disabled={mine || send.isPending} onPress={() => setPicked(o.id)}>
            {o.block ? <T kind="caption" style={{ color: colors.warn }}>{mine ? 'This order is already credited to you.' : o.block.text}</T> : null}
          </OrderPick>
        );
      })}
      <Field label="Customer name" value={f.customerName} maxLength={100} onChangeText={(customerName) => set({ customerName })} />
      <Field label="Customer email" value={f.customerEmail} maxLength={200} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} onChangeText={(customerEmail) => set({ customerEmail })} />
      <Field label="Note" placeholder="How you helped the customer" value={f.note} maxLength={1000} multiline onChangeText={(note) => set({ note })} />
      {bad ? <T kind="small" style={{ color: colors.bad }}>{bad}</T> : null}
      <Button label="Send for approval" variant="primary" onPress={submit} loading={send.isPending} />
      <Button label="Close" variant="ghost" onPress={() => setOpen(false)} disabled={send.isPending} />
    </Section>
  );
}
