/**
 * Delivery fees (RV web /team/delivery-fees): the courier rate card customers
 * are charged from at checkout — procurement copies the real courier rates in.
 *   GET /staff/delivery-fees        procurement / admin
 *   PUT /staff/delivery-fees        the rates only. The two on/off switches are
 *                                   admin-only: shown here, never sent.
 *
 * The phone works out no fee: it sends the rates exactly as typed and the server
 * parses, range-checks and saves them (a blank is refused, never saved as ₹0).
 * Nothing on screen changes until the server answered. Because a save replaces
 * the whole card and the server keeps no version number, the card is read again
 * just before saving — if someone changed it meanwhile the save stops and you
 * reload, instead of silently overwriting their rates. The remote-area PIN list
 * stays on RV web (admin).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, deskApi, errorMessage, type RateCard } from '../src/api';
import { formatWhen } from '../src/lib/dates';
import { addBand, changedSince, MAX_BANDS, RATE_FIELDS, removeBand, TEXT_FIELDS, toBands, toForm, toPayload, type BandRow, type RateForm } from '../src/lib/deliveryFees';
import { DELIVERY_FEES_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../src/ui';
import { DetailSkeleton, Section } from '../src/ui/kit';
import { showToast } from '../src/ui/toast';
import { usePullRefresh } from '../src/ui/usePullRefresh';

const STALE = 'STALE_RATES';

function Editor({ card }: { card: RateCard }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<RateForm>(() => toForm(card));
  const [bands, setBands] = useState<BandRow[]>(() => toBands(card));
  const [asking, setAsking] = useState(false);
  const dirty = JSON.stringify(toPayload(form, bands)) !== JSON.stringify(toPayload(toForm(card), toBands(card)));

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      const fresh = await deskApi.deliveryFees();
      if (changedSince(card.updatedAt, fresh.updatedAt)) {
        throw new ApiError('Someone changed the delivery fees after you opened them. Load the latest rates, then make your change again.', 409, STALE);
      }
      return deskApi.saveDeliveryFees(toPayload(form, bands));
    },
    onSuccess: (next) => {
      qc.setQueryData(DELIVERY_FEES_KEY, next);
      setAsking(false);
      showToast({ text: 'Saved. Checkout uses the new rates straight away.', tone: 'ok', icon: 'checkmark-circle-outline' });
    },
    onError: () => setAsking(false),
  });
  const stale = save.error instanceof ApiError && save.error.code === STALE;
  const setBand = (i: number, patch: Partial<BandRow>) => setBands((bs) => bs.map((b, j) => (j === i ? { ...b, ...patch } : b)));

  return (
    <>
      <Section title="Switches (admin only)">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={`Charge at checkout: ${card.chargeAtCheckout ? 'On' : 'Off'}`} tone={card.chargeAtCheckout ? 'ok' : 'grey'} />
          <Chip label={`GST on delivery fees: ${card.gstOnFees.enabled ? 'On' : 'Off'}`} tone={card.gstOnFees.enabled ? 'ok' : 'grey'} />
        </View>
        <T kind="caption">Only an admin can turn these on or off (RV web). You can change every rate below.</T>
      </Section>

      {RATE_FIELDS.map((g) => (
        <Section key={g.title} title={g.title}>
          {g.rows.map(([path, label, hint]) => (
            <View key={path} style={{ gap: 2 }}>
              <Field
                label={label}
                value={form[path] ?? ''}
                onChangeText={(v) => setForm((f) => ({ ...f, [path]: v }))}
                keyboardType={TEXT_FIELDS.has(path) ? 'default' : path.startsWith('origin.l') ? 'numbers-and-punctuation' : 'decimal-pad'}
                maxLength={TEXT_FIELDS.has(path) ? 60 : 12}
              />
              {hint ? <T kind="caption">{hint}</T> : null}
            </View>
          ))}
        </Section>
      ))}

      <Section title="Delivery rate by distance">
        <T kind="caption">
          Distance is a straight line from the dispatch point to the customer’s PIN. A PIN we cannot place uses the last band. Leave “small parcel ₹ per slab” blank to use the all-India rate per slab. PIN locations loaded: {card.pinLocationCount ?? 0}.
        </T>
        {bands.map((b, i) => {
          const last = i === bands.length - 1;
          return (
            <View key={i} style={{ gap: spacing.sm, paddingTop: i ? spacing.sm : 0, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <T kind="label">Band {i + 1}{last ? ' — and above' : ''}</T>
                {!last && bands.length > 1 ? <Button label="Remove" variant="ghost" onPress={() => setBands((bs) => removeBand(bs, i))} /> : null}
              </View>
              {last ? null : <Field label="Up to (km)" value={b.upToKm} onChangeText={(v) => setBand(i, { upToKm: v })} keyboardType="number-pad" maxLength={6} />}
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <View style={{ flex: 1 }}><Field label="Big parcel ₹ per kg" value={b.ratePerKg} onChangeText={(v) => setBand(i, { ratePerKg: v })} keyboardType="decimal-pad" maxLength={8} /></View>
                <View style={{ flex: 1 }}><Field label="Small parcel ₹ per slab" placeholder="All-India rate" value={b.slabRate} onChangeText={(v) => setBand(i, { slabRate: v })} keyboardType="decimal-pad" maxLength={8} /></View>
              </View>
            </View>
          );
        })}
        {bands.length < MAX_BANDS ? <Button label="Add a band" icon="add" onPress={() => setBands(addBand)} /> : null}
      </Section>

      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {stale ? (
        <Button label="Load the latest rates" variant="primary" onPress={() => { save.reset(); void qc.invalidateQueries({ queryKey: DELIVERY_FEES_KEY }); }} />
      ) : asking ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="bodyBold">Save these rates? Customers are charged from them on the very next cart. Every rate must come from a real courier bill.</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setAsking(false)} disabled={save.isPending} style={{ flex: 1 }} />
            <Button label="Save rates" variant="primary" loading={save.isPending} onPress={() => save.mutate()} style={{ flex: 1 }} />
          </View>
        </Card>
      ) : (
        <Button label="Save rates" variant="primary" disabled={!dirty} onPress={() => { save.reset(); setAsking(true); }} />
      )}
      <T kind="caption" style={{ textAlign: 'center' }}>
        {card.updatedAt ? `Last saved ${formatWhen(card.updatedAt)}. ` : ''}Remote-area PINs ({card.remotePinCount ?? 0}) are kept by the admin on RV web.
      </T>
    </>
  );
}

export default function DeliveryFees() {
  const q = useQuery({ queryKey: DELIVERY_FEES_KEY, queryFn: () => deskApi.deliveryFees() });
  const pull = usePullRefresh(() => q.refetch());
  if (q.isPending) return <DetailSkeleton />;
  if (q.error && !q.data) {
    return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  }
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Delivery fees' }} />
      <T kind="small">
        The itemised fees customers see in the cart and at checkout. Every rate must come from a real courier bill. Changes apply to the very next cart.
      </T>
      {/* Keyed on the saved time: after a save or a reload the boxes start from the server's card. */}
      <Editor key={q.data.updatedAt ?? 'new'} card={q.data} />
    </Screen>
  );
}
