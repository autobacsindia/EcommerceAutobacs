/**
 * The top of the Calls screen: calls ringing right now (who it is, while your phone
 * shows only the Exotel number) and my own Available / Busy / Offline.
 *
 * The phone alert "Ravi is calling" opens this screen. Live calls are read when the
 * screen is looked at and every 10 s while one is ringing; otherwise every 60 s.
 * An older server without these answers shows nothing here.
 */
import { View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, gtmApi } from '../api';
import { availabilityLine, type AvailabilityStatus } from '../lib/callAvailability';
import { CALLS_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, T } from '../ui';
import { ChipRow, FilterChip } from '../ui/premium';

export function LiveCalls() {
  const live = useQuery({
    queryKey: [...CALLS_KEY, 'live'],
    queryFn: () => gtmApi.liveCalls(),
    staleTime: 0,
    refetchInterval: (q) => (q.state.data?.length ? 10_000 : 60_000),
  });
  return (
    <>
      {(live.data ?? []).map((c) => (
        <Card key={c.id} style={{ gap: spacing.xs, borderColor: colors.green, borderWidth: 1 }}>
          <T kind="bodyBold">{c.customerName || 'New customer'} is calling now</T>
          <T kind="small">{c.phone || 'Number hidden'}</T>
          {c.with ? <T kind="caption">Usually with {c.with}</T> : null}
          {c.orders.length ? <T kind="caption">Orders: {c.orders.map((o) => `${o.ref} (${o.status})`).join(', ')}</T> : null}
          {c.leadId ? <Button label="Open lead" variant="ghost" onPress={() => router.push({ pathname: '/leads/[id]', params: { id: c.leadId as string } })} /> : null}
        </Card>
      ))}
    </>
  );
}

const CHOICES: { label: string; status: AvailabilityStatus; minutes?: number }[] = [
  { label: 'Available', status: 'available' },
  { label: 'Busy 15 min', status: 'busy', minutes: 15 },
  { label: 'Busy 1 hour', status: 'busy', minutes: 60 },
  { label: 'Offline today', status: 'offline' },
];

export function MyAvailability() {
  const qc = useQueryClient();
  const key = [...CALLS_KEY, 'availability'];
  const board = useQuery({ queryKey: key, queryFn: () => gtmApi.availability(), refetchInterval: 60_000 });
  const change = useMutation({
    meta: { haptic: true },
    mutationFn: (c: (typeof CHOICES)[number]) => gtmApi.setAvailability(c.status, c.minutes),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  const mine = board.data?.mine;
  if (!mine) return null;
  const fixed = mine.why === 'leave' || mine.why === 'closed';
  return (
    <View style={{ gap: spacing.xs }}>
      <T kind="bodyBold">Taking calls: {availabilityLine(mine)}</T>
      {fixed ? null : (
        <ChipRow>
          {CHOICES.map((c) => (
            <FilterChip key={c.label} label={c.label} on={c.status === 'available' && mine.status === 'available'} onPress={() => { if (!change.isPending) change.mutate(c); }} />
          ))}
        </ChipRow>
      )}
      {change.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(change.error)}</T> : null}
    </View>
  );
}
