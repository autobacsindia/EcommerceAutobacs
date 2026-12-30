/**
 * Who is following up a coupon customer, and the button to pick them. Never optimistic:
 * "You" shows only after the server says so; if someone was quicker, it shows who.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, promoApi } from '../api';
import { lastText, whoText, type CouponFollowUp } from '../lib/couponFollowUp';
import { formatWhen } from '../lib/dates';
import { colors, spacing } from '../theme';
import { Button, T } from '../ui';
import { QR_KEY, SALES_ACTIVITY_KEY, SALES_COUPONS_KEY } from '../work/keys';

export function FollowUpCustomer({ kind, id, value, canPick }: { kind: 'qr' | 'gift'; id: string; value: CouponFollowUp; canPick: boolean }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<CouponFollowUp | null>(null);
  const [notice, setNotice] = useState('');
  const pick = useMutation({
    meta: { haptic: true },
    mutationFn: () => promoApi.pickCoupon(kind, id),
    onMutate: () => setNotice(''),
    onSuccess: (r) => { setPicked(r.followUp); setNotice(r.message ?? ''); },
    onError: (e) => setNotice(errorMessage(e)),
    onSettled: () => {
      for (const queryKey of [['leads'], SALES_ACTIVITY_KEY]) void qc.invalidateQueries({ queryKey });
      // The row stays in place now; the list is read again the next time it opens.
      for (const queryKey of [QR_KEY, SALES_COUPONS_KEY]) void qc.invalidateQueries({ queryKey, refetchType: 'none' });
    },
  });
  const f = picked ?? value;
  const last = lastText(f);
  const mine = f.state === 'held' && f.mine;
  return (
    <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
      {f.state === 'free' && canPick ? (
        <Button label="Follow up" variant="primary" icon="hand-left-outline" loading={pick.isPending} onPress={() => pick.mutate()} />
      ) : <T kind="bodyBold" style={mine ? { color: colors.green } : undefined}>{whoText(f)}</T>}
      {mine && f.nextAt ? <T kind="caption" style={f.overdue ? { color: colors.bad } : undefined}>{f.overdue ? 'Overdue since' : 'Next follow-up by'} {formatWhen(f.nextAt)}</T> : null}
      {last ? <T kind="caption">{last}</T> : null}
      {mine && canPick && f.leadId ? (
        <Button label="Open follow-up" icon="open-outline" onPress={() => router.push({ pathname: f.kind === 'meta' ? '/meta-leads/[id]' : '/leads/[id]', params: { id: f.leadId! } })} />
      ) : null}
      {notice ? <T kind="small" style={{ color: colors.warn }}>{notice}</T> : null}
    </View>
  );
}
