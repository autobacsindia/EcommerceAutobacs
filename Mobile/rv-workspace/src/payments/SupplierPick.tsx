/** Find a saved supplier by the start of its name (GET /suppliers?prefix=). Only its id is sent: the server copies its bank details itself. */
import { useQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { errorMessage, moneyApi, type PickedSupplier } from '../api';
import { RatingChip } from '../suppliers/RatingChip';
import { colors, radius, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { Pressable } from '../ui/selectable';
import { useDebounced } from '../ui/useDebounced';

export function payLine(s: PickedSupplier): string {
  const p = s.payment;
  if (!p?.method || p.method === 'none') return 'No bank or UPI saved yet. Add it in Suppliers before paying them';
  if (p.method === 'upi') return `UPI ${p.upiId ?? ''}`.trim();
  return ['Bank', p.bankName, p.accountMasked].filter(Boolean).join(' · ');
}

/** The one picked, with Change. */
export function PickedSupplierRow({ s, onChange, disabled }: { s: { name: string }; onChange: () => void; disabled?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
      <View style={{ flex: 1, gap: 2 }}>
        <T kind="bodyBold">{s.name}</T>
        {'payment' in s ? <T kind="small">{payLine(s as PickedSupplier)}</T> : null}
        {'rating' in s ? <RatingChip rating={(s as PickedSupplier).rating} /> : null}
      </View>
      <Button label="Change" variant="ghost" onPress={onChange} disabled={disabled} />
    </View>
  );
}

/** The name box: typing searches, picking links the payment to that supplier. The typed name stands when nothing is picked. */
export function SupplierPick({ name, onName, onPick, label }: { name: string; onName: (v: string) => void; onPick: (s: PickedSupplier) => void; label: string }) {
  const word = useDebounced(name.trim());
  const found = useQuery({
    queryKey: ['supplier-picker', word.toLowerCase()], queryFn: () => moneyApi.pickSuppliers(word), enabled: word.length >= 2, staleTime: 60_000,
  });
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label={label} value={name} onChangeText={onName} autoCapitalize="words" autoCorrect={false} maxLength={120} />
      {found.isFetching ? <T kind="caption">Searching saved suppliers…</T> : null}
      {found.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(found.error)}</T> : null}
      {word.length >= 2 ? (found.data ?? []).slice(0, 8).map((s) => (
        <Pressable key={s.id} onPress={() => onPick(s)} accessibilityRole="button" accessibilityLabel={`Choose ${s.name}`}
          style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 10, gap: 2 }}>
          <T kind="bodyBold">{s.name}</T>
          <T kind="caption">{payLine(s)}</T>
          <RatingChip rating={s.rating} />
        </Pressable>
      )) : null}
    </View>
  );
}
