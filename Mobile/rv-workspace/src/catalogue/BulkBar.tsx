/**
 * One change for many chosen products (RV web FestivalOfferBulkBar and
 * ShippingClassBulkBar), at most 200 at a time:
 *   PATCH /products/festival-offer-setting { productIds, mode, percent? }
 *   PATCH /products/shipping-class { productIds, shippingClass }
 * The question says what the chosen products have now and what they will get.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage, type FestivalMode, type ShippingClass } from '../api';
import { CATALOGUE_KEYS } from '../api/catalogue';
import { bulkQuestion, bulkResult, choiceLabel, FESTIVAL_OPTIONS, MAX_BULK, parsePercent, PERCENT_ERROR, SIZE_CLASS_CHOICES } from '../lib/productOffers';
import { colors, spacing } from '../theme';
import { Button, Card, Field, Segmented, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { FilterSelect } from '../ui/FilterSelect';

/** What a chosen product has now, by its id. */
export type Chosen = Record<string, { festival?: string; size?: string }>;

export function toggleChosen(all: Chosen, id: string, now: Chosen[string]): Chosen {
  const { [id]: had, ...rest } = all;
  return had ? rest : { ...all, [id]: now };
}

export function BulkBar({ chosen, onDone, only }: { chosen: Chosen; onDone: () => void; only?: 'festival' | 'size' }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<'festival' | 'size'>(only ?? 'festival');
  const kind = only ?? picked;
  const [mode, setMode] = useState<FestivalMode>('none');
  const [text, setText] = useState('');
  const [size, setSize] = useState<ShippingClass | 'auto'>('small');
  const ids = Object.keys(chosen);
  const percent = mode === 'custom' ? parsePercent(text) : null;
  const wrong = kind === 'festival' && mode === 'custom' && percent === null;
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => (kind === 'festival' ? catalogueApi.setFestivalOffers(ids, mode, percent) : catalogueApi.setSizeClasses(ids, size)),
    onSuccess: onDone,
    onSettled: () => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.products }),
  });
  if (!ids.length) return save.data ? <T kind="small" style={{ color: save.data.notFound.length ? colors.warn : colors.green }}>{bulkResult(save.data)}</T> : null;
  const labels = Object.values(chosen).map((c) => (kind === 'festival' ? c.festival : c.size) ?? 'Not known');
  const to = kind === 'festival' ? choiceLabel(mode, percent) : SIZE_CLASS_CHOICES.find((o) => o.value === size)?.label ?? '';
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
        <T kind="bodyBold">{ids.length} chosen</T>
        <Button label="Clear" variant="ghost" disabled={save.isPending} onPress={onDone} />
      </View>
      {only ? null : <Segmented value={picked} onChange={setPicked} options={[{ value: 'festival', label: 'Diwali offer' }, { value: 'size', label: 'Size class' }]} />}
      {kind === 'festival' ? (
        <>
          <Segmented value={mode} onChange={setMode} options={FESTIVAL_OPTIONS} />
          {mode === 'custom' ? <Field label="Percent (1 to 30)" value={text} onChangeText={setText} keyboardType="number-pad" maxLength={2} error={text && wrong ? PERCENT_ERROR : undefined} /> : null}
        </>
      ) : (
        <FilterSelect label="Size class" value={size} onChange={(v) => setSize(v as ShippingClass | 'auto')} options={SIZE_CLASS_CHOICES} />
      )}
      {ids.length > MAX_BULK ? <T kind="small" style={{ color: colors.bad }}>Choose at most {MAX_BULK} products at a time.</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      <ConfirmButton
        label={kind === 'festival' ? 'Set the Diwali offer' : 'Set the size class'} question={bulkQuestion(kind === 'festival' ? 'Diwali offer' : 'size class', labels, to)}
        confirmLabel="Yes, change them" disabled={wrong || ids.length > MAX_BULK || save.isPending} loading={save.isPending} onConfirm={() => save.mutate()}
      />
    </Card>
  );
}
