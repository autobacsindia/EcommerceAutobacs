/**
 * What operations / procurement do to a parcel in transit, from the phone — the
 * same endpoints as RV web, shown only when the server's flags allow:
 *   canAddStep        operations: picked up / in transit / out for delivery / failed
 *                     (sends stepCount, so a screen older than the last step is refused)
 *   canSetEta         procurement / operations: the expected delivery date
 *                     (sends the date on screen as previousDate, same reason)
 *   canMarkDelivered  operations: delivered (asks once more first)
 *   canUndoDelivered  operations: it was marked delivered by mistake (asks once more first)
 * After any answer — saved or refused — the order is read again.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, PARCEL_STEPS, workApi, type ParcelStepStatus, type WorkOrder } from '../api';
import { addDays, istDate } from '../lib/dates';
import { colors, radius, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { Pressable } from '../ui/selectable';

type Parcel = WorkOrder['parcels'][number];
type Mode = null | 'step' | 'eta' | 'delivered' | 'undo';

export function ParcelActions({ orderId, parcel }: { orderId: string; parcel: Parcel }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>(null);
  const [step, setStep] = useState<ParcelStepStatus | null>(null);
  const [note, setNote] = useState('');
  const [date, setDate] = useState(parcel.eta?.date ?? addDays(istDate(), 2));

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async (m: Exclude<Mode, null>) => {
      if (m === 'step') {
        return workApi.addParcelStep(orderId, parcel.id, {
          status: step!, note, expectedSteps: parcel.stepCount ?? parcel.steps?.length ?? 0,
        });
      }
      if (m === 'eta') return workApi.setParcelEta(orderId, parcel.id, { date, previousDate: parcel.eta?.date ?? null });
      if (m === 'undo') return workApi.undoDelivered(orderId, parcel.id);
      return workApi.markDelivered(orderId, parcel.id);
    },
    onSuccess: () => {
      setMode(null);
      setStep(null);
      setNote('');
    },
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: ['order', orderId] }),
      qc.invalidateQueries({ queryKey: ['orders'] }),
    ]),
  });

  if (!parcel.canAddStep && !parcel.canSetEta && !parcel.canMarkDelivered && !parcel.canUndoDelivered) return null;

  const error = save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null;
  const back = <Button label="Back" onPress={() => { setMode(null); save.reset(); }} style={{ flex: 1 }} disabled={save.isPending} />;

  if (mode === 'step') {
    return (
      <View style={{ gap: spacing.sm }}>
        <T kind="label">Where is the parcel now?</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {PARCEL_STEPS.map((s) => {
            const on = step === s.value;
            return (
              <Pressable
                key={s.value}
                onPress={() => setStep(s.value)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={{
                  paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1,
                  borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card,
                }}
              >
                <T kind="label" style={{ color: on ? colors.green : colors.ink2 }}>{s.label}</T>
              </Pressable>
            );
          })}
        </View>
        <Field label="Note (optional)" placeholder="e.g. Reached Pune hub" value={note} onChangeText={setNote} maxLength={120} />
        {error}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {back}
          <Button label="Save step" variant="primary" disabled={!step} loading={save.isPending} onPress={() => save.mutate('step')} style={{ flex: 1 }} />
        </View>
      </View>
    );
  }
  if (mode === 'eta') {
    return (
      <View style={{ gap: spacing.sm }}>
        <DateField label="Expected delivery (after checking with the courier)" value={date} onChange={setDate} min={istDate()} />
        {error}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {back}
          <Button label="Save date" variant="primary" loading={save.isPending} onPress={() => save.mutate('eta')} style={{ flex: 1 }} />
        </View>
      </View>
    );
  }
  if (mode === 'undo') {
    return (
      <View style={{ gap: spacing.sm }}>
        <T kind="bodyBold">Put parcel {parcel.sequence} back in transit?</T>
        <T kind="small">Only if it was marked delivered by mistake. The customer keeps the email they already got. Their loyalty points stay, and none are given twice.</T>
        {error}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {back}
          <Button label="Yes, undo" variant="danger" loading={save.isPending} onPress={() => save.mutate('undo')} style={{ flex: 1 }} />
        </View>
      </View>
    );
  }
  if (mode === 'delivered') {
    return (
      <View style={{ gap: spacing.sm }}>
        <T kind="bodyBold">Parcel {parcel.sequence} reached the customer?</T>
        <T kind="small">The customer is told it was delivered.</T>
        {error}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {back}
          <Button label="Yes, delivered" variant="primary" loading={save.isPending} onPress={() => save.mutate('delivered')} style={{ flex: 1 }} />
        </View>
      </View>
    );
  }
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        {parcel.canAddStep ? <Button label="Add step" icon="navigate-outline" onPress={() => setMode('step')} style={{ flex: 1 }} /> : null}
        {parcel.canSetEta ? <Button label={parcel.eta ? 'Change date' : 'Set date'} icon="calendar-outline" onPress={() => setMode('eta')} style={{ flex: 1 }} /> : null}
      </View>
      {parcel.canMarkDelivered ? <Button label="Mark delivered" variant="primary" icon="checkmark-circle-outline" onPress={() => setMode('delivered')} /> : null}
      {parcel.canUndoDelivered ? <Button label="Undo delivered" icon="arrow-undo-outline" onPress={() => setMode('undo')} /> : null}
    </View>
  );
}
