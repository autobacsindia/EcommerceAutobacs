/**
 * Price calculator (RV web: /team/price-calculator) — procurement and the
 * admin. Landed cost, selling price, GST, discount and profit — or the most we
 * can pay a supplier for a margin. RV web works this out in the browser with no
 * server call, so the same function is ported here with its tests
 * (src/lib/pricing.ts). It is an ESTIMATE for staff: nothing is saved or sent,
 * and it never changes a catalogue price or an order amount.
 */
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  GST_RATES, calculateForward, calculateReverse, forwardProblems, optional, parsePercent, parseRupees, percent, problemFor, reverseProblems, rupees,
  type ForwardInput, type PriceBy, type ReverseInput, type Step,
} from '../src/lib/pricing';
import { colors, spacing } from '../src/theme';
import { Button, Card, Field, Screen, Segmented, T } from '../src/ui';
import { Section } from '../src/ui/kit';
import { useFeature } from '../src/featureFlags';

const GST_OPTIONS = GST_RATES.map((r) => ({ value: String(r), label: `${r}%` }));

function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
      <T style={{ flex: 1 }}>{label}</T>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: colors.green }} />
    </View>
  );
}

function Stat({ title, value, sub, tone }: { title: string; value: string; sub?: string; tone?: 'good' | 'bad' }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
      <View style={{ flex: 1 }}>
        <T kind="small">{title}</T>
        {sub ? <T kind="caption">{sub}</T> : null}
      </View>
      <T kind="bodyBold" style={tone ? { color: tone === 'good' ? colors.green : colors.bad } : undefined}>{value}</T>
    </View>
  );
}

function Result({ children, warnings, steps }: { children: React.ReactNode; warnings: string[]; steps: Step[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Section title="Estimate">
        {children}
        {warnings.map((w) => <T key={w} style={{ color: colors.warn }}>{w}</T>)}
        <T kind="caption">An estimate for staff. It changes no price and no order.</T>
      </Section>
      <Button label={open ? 'Hide the working' : 'Show the working'} onPress={() => setOpen(!open)} />
      {open ? (
        <Card style={{ gap: spacing.sm }}>
          {steps.map((s) => <Stat key={s.label} title={s.label} sub={s.working} value={rupees(s.value)} />)}
        </Card>
      ) : null}
    </>
  );
}

const money = { keyboardType: 'decimal-pad', placeholder: '0' } as const;

function Forward({ initialFreight }: { initialFreight: string }) {
  const [v, setV] = useState({
    cost: '', costIncludesGst: false, gstRate: 18, claimGstCredit: true,
    freight: initialFreight, duty: '', other: '', priceBy: 'margin' as PriceBy, margin: '25', markup: '30', sellingPrice: '', mrp: '', discount: '',
  });
  const set = <K extends keyof typeof v>(k: K) => (x: (typeof v)[K]) => setV((o) => ({ ...o, [k]: x }));
  const parsed: ForwardInput = {
    cost: parseRupees(v.cost) as number, costIncludesGst: v.costIncludesGst, gstRate: v.gstRate, claimGstCredit: v.claimGstCredit,
    freight: optional(parseRupees(v.freight)), dutyBp: optional(parsePercent(v.duty)), other: optional(parseRupees(v.other)),
    priceBy: v.priceBy, marginBp: optional(parsePercent(v.margin)), markupBp: optional(parsePercent(v.markup)),
    sellingPrice: parseRupees(v.sellingPrice) as number, mrp: parseRupees(v.mrp), discountBp: optional(parsePercent(v.discount)),
  };
  const problems = forwardProblems(parsed);
  const r = problems.length ? null : calculateForward(parsed);
  const touched = v.cost !== '';
  const e = (f: string) => problemFor(problems, f, touched || f !== 'cost') || undefined;
  return (
    <>
      <Section title="Buying">
        <Field label="Supplier price per unit (₹)" value={v.cost} onChangeText={set('cost')} {...money} placeholder="1000" error={e('cost')} />
        <T kind="small">GST</T>
        <Segmented value={String(v.gstRate)} onChange={(x) => set('gstRate')(Number(x))} options={GST_OPTIONS} />
        <Check label="Supplier price already includes GST" value={v.costIncludesGst} onChange={set('costIncludesGst')} />
        <Check label="We claim the GST paid as input credit" value={v.claimGstCredit} onChange={set('claimGstCredit')} />
        <Field label="Freight (₹)" value={v.freight} onChangeText={set('freight')} {...money} error={e('freight')} />
        <Field label="Import duty (%)" value={v.duty} onChangeText={set('duty')} {...money} error={e('dutyBp')} />
        <Field label="Other charges (₹)" value={v.other} onChangeText={set('other')} {...money} error={e('other')} />
      </Section>
      <Section title="Selling">
        <Segmented value={v.priceBy} onChange={set('priceBy')}
          options={[{ value: 'margin', label: 'Margin %' }, { value: 'markup', label: 'Markup %' }, { value: 'price', label: 'Fixed price' }]} />
        {v.priceBy === 'margin' ? <Field label="Target margin (%)" value={v.margin} onChangeText={set('margin')} {...money} error={e('marginBp')} /> : null}
        {v.priceBy === 'markup' ? <Field label="Markup on cost (%)" value={v.markup} onChangeText={set('markup')} {...money} error={e('markupBp')} /> : null}
        {v.priceBy === 'price' ? <Field label="Selling price incl. GST (₹)" value={v.sellingPrice} onChangeText={set('sellingPrice')} {...money} error={e('sellingPrice')} /> : null}
        <Field label="MRP (optional, ₹)" value={v.mrp} onChangeText={set('mrp')} {...money} error={e('mrp')} />
        <Field label="Customer discount (%)" value={v.discount} onChangeText={set('discount')} {...money} error={e('discountBp')} />
      </Section>
      {!r ? <Card><T kind="small">{touched ? problems[0]?.message : 'Enter the supplier price to see the numbers.'}</T></Card> : (
        <Result warnings={r.warnings} steps={r.steps}>
          <Stat title="Customer pays" value={rupees(r.finalPrice)} sub={`incl. GST ${rupees(r.finalGst)}`} />
          <Stat title="Profit / unit" value={rupees(r.profit)} tone={r.profit > 0 ? 'good' : 'bad'}
            sub={r.marginBp == null ? undefined : `${percent(r.marginBp)} margin · ${percent(r.markupBp ?? 0)} markup`} />
          <Stat title="Landed cost" value={rupees(r.landed)} sub="per unit, our real cost" />
          <Stat title="Break-even" value={rupees(r.breakEven)} sub={r.maxDiscountBp == null ? 'incl. GST' : `incl. GST · max discount ${percent(r.maxDiscountBp)}`} />
          <Stat title="Selling price" value={rupees(r.listPrice)} sub={`${rupees(r.listExGst)} + GST ${rupees(r.listGst)}`} />
          <Stat title="Discount" value={rupees(r.discount)} sub={r.mrpDiscountBp != null ? `${percent(r.mrpDiscountBp)} below MRP` : undefined} />
          <Stat title="GST to pay govt." value={rupees(r.gstPayable)} sub={v.claimGstCredit ? `after ${rupees(r.purchaseGst)} credit` : 'no credit claimed'} />
          <Stat title="Supplier price ex-GST" value={rupees(r.costExGst)} sub={`GST paid ${rupees(r.purchaseGst)}`} />
        </Result>
      )}
    </>
  );
}

function Reverse({ initialFreight }: { initialFreight: string }) {
  const [v, setV] = useState({ sellingPrice: '', gstRate: 18, claimGstCredit: true, margin: '25', freight: initialFreight, duty: '', other: '' });
  const set = <K extends keyof typeof v>(k: K) => (x: (typeof v)[K]) => setV((o) => ({ ...o, [k]: x }));
  const parsed: ReverseInput = {
    sellingPrice: parseRupees(v.sellingPrice) as number, gstRate: v.gstRate, claimGstCredit: v.claimGstCredit,
    marginBp: optional(parsePercent(v.margin)), freight: optional(parseRupees(v.freight)), dutyBp: optional(parsePercent(v.duty)), other: optional(parseRupees(v.other)),
  };
  const problems = reverseProblems(parsed);
  const r = problems.length ? null : calculateReverse(parsed);
  const touched = v.sellingPrice !== '';
  const e = (f: string) => problemFor(problems, f, touched || f !== 'sellingPrice') || undefined;
  return (
    <>
      <Section title="What the customer pays">
        <Field label="Customer pays, incl. GST (₹)" value={v.sellingPrice} onChangeText={set('sellingPrice')} {...money} placeholder="1499" error={e('sellingPrice')} />
        <T kind="small">GST</T>
        <Segmented value={String(v.gstRate)} onChange={(x) => set('gstRate')(Number(x))} options={GST_OPTIONS} />
        <Field label="Margin we want (%)" value={v.margin} onChangeText={set('margin')} {...money} error={e('marginBp')} />
        <Check label="We claim the GST paid as input credit" value={v.claimGstCredit} onChange={set('claimGstCredit')} />
        <Field label="Freight (₹)" value={v.freight} onChangeText={set('freight')} {...money} error={e('freight')} />
        <Field label="Import duty (%)" value={v.duty} onChangeText={set('duty')} {...money} error={e('dutyBp')} />
        <Field label="Other charges (₹)" value={v.other} onChangeText={set('other')} {...money} error={e('other')} />
      </Section>
      {!r ? <Card><T kind="small">{touched ? problems[0]?.message : 'Enter the price the customer will pay.'}</T></Card> : (
        <Result warnings={r.warnings} steps={r.steps}>
          <Stat title="Pay supplier at most" value={rupees(r.maxBuyExGst)} sub={`+ GST = ${rupees(r.maxBuyInclGst)}`} />
          <Stat title="Profit / unit" value={rupees(r.profit)} sub="at that buy price" tone={r.profit > 0 ? 'good' : 'bad'} />
          <Stat title="Selling price ex-GST" value={rupees(r.sellingExGst)} sub={`GST ${rupees(r.sellingGst)}`} />
          <Stat title="Landed cost limit" value={rupees(r.maxLanded)} />
        </Result>
      )}
    </>
  );
}

export default function PriceCalculator() {
  // ?freight= (rupees) from the shipping calculator; anything not a plain amount is ignored.
  const { freight } = useLocalSearchParams<{ freight?: string }>();
  const initialFreight = freight && /^\d{1,7}(\.\d{1,2})?$/.test(freight) ? freight : '';
  const [mode, setMode] = useState<'forward' | 'reverse'>('forward');
  const shippingOn = useFeature('shipping-calculator');
  return (
    <Screen>
      <T kind="small">Work out landed cost, selling price, GST, discount and profit — or the most we can pay a supplier for a margin. Nothing is saved.</T>
      <Segmented value={mode} onChange={setMode} options={[{ value: 'forward', label: 'Cost → price' }, { value: 'reverse', label: 'Price → max cost' }]} />
      {mode === 'forward' ? <Forward initialFreight={initialFreight} /> : <Reverse initialFreight={initialFreight} />}
      {shippingOn ? <Button label="Shipping fee calculator" icon="cube-outline" onPress={() => router.push('/shipping-calculator')} /> : null}
    </Screen>
  );
}
