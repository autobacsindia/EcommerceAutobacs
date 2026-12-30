/**
 * "Customer rating of our team" on an order, and the link a salesman sends the
 * customer to rate us (RV web orderRating/PanelOrderRating). The server decides
 * who sees the rating and who may make a link. Nothing is sent from here: the
 * salesman presses send in WhatsApp.
 */
import { useState } from 'react';
import { Linking, Share, View } from 'react-native';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiError, errorMessage, salesApi } from '../api';
import { useMe } from '../auth/session';
import { ratingFrom, ratingView } from '../lib/orderRating';
import { onTrip } from '../settings/lockRules';
import { colors, spacing } from '../theme';
import { Button, Card, T } from '../ui';

function ShareLink({ orderId, onRefused }: { orderId: string; onRefused: () => void }) {
  const [error, setError] = useState('');
  // Refused as already rated: the block re-reads and shows that instead.
  const make = useMutation({ meta: { haptic: true }, mutationFn: () => salesApi.ratingLink(orderId), onError: onRefused });
  const link = make.data;
  if (!link) {
    return (
      <>
        <T kind="small">Not rated yet. Send the customer a link to rate our team.</T>
        <Button label="Get rating link" icon="link-outline" loading={make.isPending} onPress={() => make.mutate()} />
        {make.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(make.error)}</T> : null}
      </>
    );
  }
  return (
    <>
      <T kind="small" selectable>{link.message}</T>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Send on WhatsApp" icon="logo-whatsapp" variant="primary" style={{ flex: 1 }}
          onPress={() => { setError(''); Linking.openURL(link.whatsappUrl).catch(() => setError('Could not open WhatsApp.')); }} />
        <Button label="Share message" icon="share-outline" style={{ flex: 1 }}
          onPress={() => { setError(''); onTrip(() => Share.share({ message: link.message })).catch(() => setError('Could not open the share sheet.')); }} />
      </View>
      <T kind="caption">Only the customer should open this link. A rating sent from the same internet connection as this link is flagged to the managers.</T>
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </>
  );
}

export function OrderRating({ orderId }: { orderId: string }) {
  const me = useMe();
  const q = useQuery({
    queryKey: ['order', orderId, 'rating'], queryFn: () => salesApi.orderRating(orderId),
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 1,
  });
  // Not this person's to see, or not loaded: the order itself is not held up by it (as on RV web).
  if (!q.data) return null;
  const view = ratingView(q.data, me?.role === 'admin' || me?.staff?.isHead === true);
  if (view === 'hidden') return null;
  const r = q.data.rating;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">Customer rating of our team</T>
      {r ? (
        <>
          <T kind="bodyBold">{r.stars} of 5 stars{r.salesperson ? ` for ${r.salesperson.name}` : ''}</T>
          {r.comment ? <T>{r.comment}</T> : null}
          <T kind="caption">{ratingFrom(r)}</T>
          {r.sameNetworkAsSender ? (
            <T kind="small" style={{ color: colors.warn }}>Rated from the same internet connection the link was made on. Check with the customer before counting it.</T>
          ) : null}
        </>
      ) : null}
      {view === 'share' ? <ShareLink key={orderId} orderId={orderId} onRefused={() => void q.refetch()} /> : null}
      {view === 'rated' ? <T kind="small">The customer has rated this order.</T> : null}
      {view === 'none' ? <T kind="small">Not rated yet.</T> : null}
      {q.data.canShareLink ? <Button label="Check again" icon="refresh-outline" loading={q.isRefetching} onPress={() => void q.refetch()} /> : null}
    </Card>
  );
}
