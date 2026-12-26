/**
 * Where the order ships from, as the customer reads it (RV web ShipsFrom). Choosing a
 * supplier tells the customer nothing: the city is filled in from the supplier, and
 * Confirm sends it. Shown only when the server sends the block (the feature is on).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, ordersApi, type WorkOrder, type WorkShipsFrom } from '../api';
import { cityOf, findCities, placeKey, shipsFromChoice } from '../lib/shipsFrom';
import { colors, spacing } from '../theme';
import { Button, Chip, Field, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Section } from '../ui/kit';
import { ChipRow, FilterChip } from '../ui/premium';

function CityPicker({ value, cities, onPick }: { value: string; cities: string[]; onPick: (c: string) => void }) {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState('');
  if (!open) return <Button label={value || 'Choose city'} icon="location-outline" onPress={() => { setWord(''); setOpen(true); }} />;
  const found = findCities(cities, word);
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label="Find the city" value={word} onChangeText={setWord} autoCorrect={false} />
      <ChipRow>{found.map((c) => <FilterChip key={c} label={c} on={c === value} onPress={() => { onPick(c); setOpen(false); }} />)}</ChipRow>
      {!found.length ? <T kind="caption">No such city in the list.</T> : null}
      <Button label="Close" variant="ghost" onPress={() => setOpen(false)} />
    </View>
  );
}

export function ShipsFrom({ order }: { order: WorkOrder }) {
  const s = order.shipsFrom;
  if (!s) return null;
  // Remounted after each confirm, so the choices always start from what is saved now.
  return <Body key={`${s.rev}|${s.lines.flatMap((l) => l.places.map((p) => `${placeKey(l.itemId, p)}:${p.suggestedCity}`)).join()}`} order={order} s={s} />;
}

function Body({ order, s }: { order: WorkOrder; s: WorkShipsFrom }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<Record<string, string>>({});
  const cities = useQuery({ queryKey: ['ships-from-cities'], queryFn: () => ordersApi.shipsFromCities(), staleTime: Infinity, enabled: s.canConfirm });
  const { places, changed, missing } = shipsFromChoice(s, picked);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => ordersApi.confirmShipsFrom(order.id, { rev: s.rev, places }),
    onSuccess: (next) => qc.setQueryData(['order', order.id, 'work'], next),
  });
  const names = new Map(order.lines.map((l) => [l.itemId, l.variantLabel ? `${l.name} (${l.variantLabel})` : l.name]));
  return (
    <Section title="Ships from">
      {s.canConfirm && missing ? <View style={{ flexDirection: 'row' }}><Chip label="City to confirm" tone="warn" /></View> : null}
      {s.lines.map((l) => (
        <View key={l.itemId} style={{ gap: 6 }}>
          <T kind="bodyBold">{names.get(l.itemId) || 'Item'}</T>
          {!l.places.length ? <T kind="small">{l.settable ? 'Choose the supplier or our warehouse first.' : 'No city was confirmed.'}</T> : null}
          {l.places.map((p) => {
            const key = placeKey(l.itemId, p);
            const who = p.own ? 'Our warehouse' : p.supplierName;
            if (!s.canConfirm || !l.settable) return <T key={key} kind="small">{who}: {p.confirmedCity || 'city not confirmed'}</T>;
            const city = cityOf(picked, l.itemId, p);
            return (
              <View key={key} style={{ gap: 6 }}>
                <T kind="small">{who}{p.confirmedCity && city === p.confirmedCity ? ' · confirmed' : ''}</T>
                <CityPicker value={city} cities={cities.data ?? []} onPick={(c) => setPicked((x) => ({ ...x, [key]: c }))} />
                {!p.own && !p.suggestedCity ? <T kind="caption">No city saved for this supplier. Add it in Suppliers on RV web to fill this in next time.</T> : null}
              </View>
            );
          })}
        </View>
      ))}
      <T kind="small">
        {s.customer ? `Customer sees: ${s.customer.from}${s.customer.to ? ` → ${s.customer.to}` : ''}` : 'The customer is not shown where this order ships from.'}
        {s.confirmedAt && s.confirmedBy ? ` · confirmed by ${s.confirmedBy}` : ''}
      </T>
      {s.canConfirm ? (
        <>
          <ConfirmButton label="Confirm and tell the customer" variant="primary" icon="checkmark" disabled={!changed} loading={save.isPending}
            question={`Tell the customer it ships from ${[...new Set(places.map((p) => p.city))].join(' and ')}?`} confirmLabel="Yes, tell them" onConfirm={() => save.mutate()} />
          <T kind="caption">The customer sees the city only, never the supplier. They get one message about 5 minutes later, and another only if the city changes.</T>
        </>
      ) : null}
      {cities.error ? <T kind="small" style={{ color: colors.bad }}>Could not load the cities. {errorMessage(cities.error)}</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
    </Section>
  );
}
