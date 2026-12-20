/**
 * Shipping fee calculator (RV web: /team/shipping-calculator) — procurement
 * and the admin. The estimated delivery charge to a customer's pincode, from
 * our delivery zones (base rate + per kg).
 *   POST /supplier-enquiries/shipping-estimate { pin, weightKg, items: [] }
 * The SERVER works the charge out; the phone only shows it, labelled as an
 * estimate. It is read only — no order or checkout is touched. Picking
 * catalogue products to use their saved packed weight stays on RV web; here
 * the weight is typed.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { errorMessage, toolsApi, type ShippingEstimate } from '../src/api';
import { deliveryDaysText, isPincode, isWeightKg, kg, rupees } from '../src/lib/pricing';
import { colors, spacing } from '../src/theme';
import { Button, Card, Field, Screen, T } from '../src/ui';
import { FeatureScreen } from '../src/featureFlags';

const rupeesText = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));

function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
      <T kind={bold ? 'bodyBold' : 'small'} style={{ flex: 1 }}>{label}</T>
      <T kind="bodyBold">{value}</T>
    </View>
  );
}

function Result({ r }: { r: ShippingEstimate }) {
  if (!r.found) {
    return (
      <Card style={{ gap: spacing.xs }}>
        <T kind="bodyBold" style={{ color: colors.warn }}>No delivery rate for {r.pin}</T>
        <T kind="small">{r.zonesConfigured === 0
          ? 'No delivery zones are set up yet, so there is no rate to show. The admin needs to add delivery zones (pincodes with a base rate and per-kg rate).'
          : 'This pincode is not in any of our delivery zones. Check the pincode, or ask the admin to add it to a zone.'}</T>
      </Card>
    );
  }
  const days = deliveryDaysText(r.deliveryDays);
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Estimated delivery charge</T>
      <T kind="h1">{rupees(r.totalPaise)}</T>
      <T kind="small">To {r.pin} · {r.zone.name}{days ? ` · ${days}` : ''}</T>
      <Line label="Base rate" value={rupees(r.basePaise)} />
      <Line label={`Weight ${kg(r.weightKg)} × ${rupees(r.perKgPaise)}/kg`} value={rupees(r.weightPaise)} />
      <Line label="Total" value={rupees(r.totalPaise)} bold />
      <T kind="caption">An estimate from our delivery zones. What a customer is charged is worked out at checkout.</T>
      <Button label="Use as freight in the price calculator" icon="calculator-outline"
        onPress={() => router.push({ pathname: '/price-calculator', params: { freight: rupeesText(r.totalPaise) } })} />
    </Card>
  );
}

function ShippingCalculatorContent() {
  const [pin, setPin] = useState('');
  const [weight, setWeight] = useState('');
  const [problem, setProblem] = useState('');
  const run = useMutation({ mutationFn: () => toolsApi.shippingEstimate({ pin: pin.replace(/\s/g, ''), weightKg: weight.trim(), items: [] }) });
  const submit = () => {
    setProblem('');
    if (!isPincode(pin)) { setProblem('Enter a 6-digit pincode, e.g. 682001.'); return; }
    if (!isWeightKg(weight)) { setProblem('Weight should be in kg, e.g. 2 or 2.5.'); return; }
    run.mutate();
  };
  return (
    <Screen>
      <T kind="small">Estimated delivery charge to a customer’s pincode, from our delivery zones (base rate + per kg).</T>
      <Card style={{ gap: spacing.sm }}>
        <Field label="Delivery pincode" value={pin} onChangeText={(v) => { run.reset(); setPin(v); }} keyboardType="number-pad" maxLength={7} placeholder="e.g. 682001" />
        <Field label="Weight (kg)" value={weight} onChangeText={(v) => { run.reset(); setWeight(v); }} keyboardType="decimal-pad" placeholder="e.g. 2.5" />
        {problem ? <T style={{ color: colors.bad }}>{problem}</T> : null}
        {run.error ? <T style={{ color: colors.bad }}>{errorMessage(run.error)}</T> : null}
        <Button label="Work out the charge" variant="primary" onPress={submit} loading={run.isPending} />
      </Card>
      {run.data ? <Result r={run.data} /> : null}
    </Screen>
  );
}

/** Feature switch "The shipping calculator" (Developer head, staff panel → Feature switches). */
export default function ShippingCalculator() {
  return <FeatureScreen feature="shipping-calculator" name="The shipping calculator"><ShippingCalculatorContent /></FeatureScreen>;
}
