/**
 * "Move to courier partner" on an ordinary expense that is really a courier charge (RV web
 * MoveToCourier). The amount and approval stay; the server replaces who is paid with the
 * partner's saved details, shown here before saving. Only when the server's can.moveToCourier says so.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { errorMessage, opsApi, payDeskApi, type PayDetail } from '../api';
import { courierPayLine, movePayLine } from '../lib/couriers';
import { rupees } from '../lib/format';
import { COURIERS_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, T } from '../ui';
import { Section } from '../ui/kit';
import { ChipRow, FilterChip } from '../ui/premium';

export function MoveToCourier({ r, onSaved }: { r: PayDetail; onSaved: (next: PayDetail) => void }) {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState('');
  const q = useInfiniteQuery({
    queryKey: [...COURIERS_KEY, 'pick'], enabled: open,
    queryFn: ({ pageParam }) => opsApi.couriers('active', pageParam),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextAfter,
  });
  const save = useMutation({ meta: { haptic: true }, mutationFn: () => payDeskApi.moveToCourier(r, id), onSuccess: (next) => { setOpen(false); onSaved(next); } });
  if (!r.can?.moveToCourier) return null;
  if (!open) return <Button label="Move to courier partner" icon="car-outline" onPress={() => setOpen(true)} />;
  const partners = q.data?.pages.flatMap((p) => p.partners) ?? [];
  const picked = partners.find((p) => p.id === id);
  const line = picked ? movePayLine(picked) : '';
  return (
    <Section title="Move to courier partner">
      <T kind="small">Then it can be paid together with their other payments. The amount ({rupees(r.amount)}) and approval stay the same.</T>
      {q.isPending ? <T kind="caption">Loading…</T> : null}
      {q.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(q.error)}</T> : null}
      <ChipRow>{partners.map((p) => <FilterChip key={p.id} label={p.name} on={p.id === id} onPress={() => { setId(p.id); save.reset(); }} />)}</ChipRow>
      {q.hasNextPage ? <Button label="Show more" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} /> : null}
      {q.isSuccess && !partners.length ? <T kind="small">No courier partners saved yet. Add one in Courier partners first.</T> : null}
      {picked ? (
        <T kind="small" style={{ color: colors.warn }}>
          {line ? `It will be paid to their saved details: ${line}. These replace the details and QR on this payment.` : courierPayLine(picked) ? 'Their QR picture is not uploaded yet. Add it in Courier partners first.' : 'No pay details are saved for them yet. Add them in Courier partners first.'}
        </T>
      ) : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" style={{ flex: 1 }} disabled={save.isPending} onPress={() => { setOpen(false); setId(''); }} />
        <Button label="Move" variant="primary" style={{ flex: 1 }} disabled={!line} loading={save.isPending} onPress={() => save.mutate()} />
      </View>
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
    </Section>
  );
}
