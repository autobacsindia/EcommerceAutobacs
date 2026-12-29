/**
 * Add or correct one past (offline) sale (RV web PastSaleForm):
 *   POST /staff/past-sales            a new sale (sellers: their own; accounts / admin: any salesman)
 *   PUT  /staff/past-sales/:id        a correction — carries `version` (the sale as it was read),
 *                                     so a sale someone changed meanwhile is refused and read again
 *   GET  /staff/past-sales/sellers    the "Sold by" list (accounts, admin)
 * The amounts are sent AS TYPED from the paper bill: the phone adds nothing up
 * and suggests no total. The server checks them, says when they disagree, and
 * the screen shows only what it saved. A sale that looks like one already
 * entered is refused first; "Save anyway" sends RV web's `allowDuplicate`.
 * Linking an item to a website product and the spreadsheet upload stay on RV web.
 */
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, salesApi, type PastSale, type PastSaleSaved } from '../src/api';
import { PAST_SALE_CHANNEL, PAST_SALE_PAYMENT } from '../src/api/sales';
import { useMe } from '../src/auth/session';
import { istDate } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { MAX_PAST_SALE_LINES, blankLine, offersDuplicate, pastSaleBody, pastSaleForm, pastSaleProblem, pastSaleViewer, type PastSaleForm, type PastSaleLine } from '../src/lib/pastSale';
import { PAST_SALES_KEY, pastSaleKey } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../src/ui';
import { DateField } from '../src/ui/DateField';
import { DetailSkeleton, Section } from '../src/ui/kit';
import { Pressable } from '../src/ui/selectable';

function Choice({ label, options, value, onChange }: { label: string; options: { value: string; label: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ gap: 6 }}>
      <T kind="label">{label}</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {options.map((o) => (
          <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{ selected: o.value === value }} onPress={() => onChange(o.value)} hitSlop={6}>
            <Chip label={o.label} tone={o.value === value ? 'ok' : 'grey'} icon={o.value === value ? 'checkmark' : undefined} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const entries = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }));

function Form({ sale: latest }: { sale?: PastSale }) {
  const qc = useQueryClient();
  // The sale exactly as it was when the form opened. A later re-read never swaps in a newer
  // `version` under what was typed — a stale correction must stay refused, not overwrite.
  const [sale] = useState(latest);
  const viewer = pastSaleViewer(useMe());
  const [f, setF] = useState<PastSaleForm>(() => pastSaleForm(sale));
  const [error, setError] = useState('');
  const [dup, setDup] = useState(false);
  const [saved, setSaved] = useState<PastSaleSaved | null>(null);
  const seq = useRef(0);
  const set = (patch: Partial<PastSaleForm>) => { setF((x) => ({ ...x, ...patch })); setError(''); setDup(false); };
  const setLine = (key: string, patch: Partial<PastSaleLine>) => set({ lines: f.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) });
  const sellers = useQuery({ queryKey: [...PAST_SALES_KEY, 'sellers'], queryFn: () => salesApi.pastSaleSellers(), enabled: viewer.manage, staleTime: 5 * 60_000 });

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (allowDuplicate: boolean) => {
      const body = pastSaleBody(f, { manage: viewer.manage, editing: !!sale, version: sale?.version, allowDuplicate });
      return sale ? salesApi.updatePastSale(sale.id, body) : salesApi.createPastSale(body);
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: PAST_SALES_KEY });
      setSaved(res);
    },
    onError: (e) => {
      const message = errorMessage(e);
      setError(message);
      setDup(offersDuplicate(message, !!sale));
      // Someone may have changed or deleted it: the list and the sale are read again behind the message.
      void qc.invalidateQueries({ queryKey: PAST_SALES_KEY });
    },
  });

  function submit() {
    const problem = pastSaleProblem(f);
    if (problem) { setError(problem); return; }
    setDup(false);
    save.mutate(false);
  }

  if (saved) {
    return (
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">{sale ? 'Changes saved' : 'Sale saved'}</T>
        <T>{saved.sale.customer.name} · {rupees(saved.sale.totalAmount)} total paid, as the server saved it.</T>
        {saved.warnings.map((w) => <T key={w} kind="small" style={{ color: colors.warn }}>{w}</T>)}
        <Button label="Back to past sales" variant="primary" onPress={() => router.back()} />
      </Card>
    );
  }

  return (
    <>
      <Section title="The sale">
        <DateField label="Sale date *" value={f.saleDate} onChange={(saleDate) => set({ saleDate })} min="2000-01-01" max={istDate()} />
        <Field label="Bill / invoice number" value={f.invoiceNo} onChangeText={(invoiceNo) => set({ invoiceNo })} maxLength={60} autoCapitalize="characters" />
        <Field label="Customer name *" value={f.name} onChangeText={(name) => set({ name })} maxLength={120} />
        <Field label="Customer phone (recommended)" value={f.phone} onChangeText={(phone) => set({ phone })} maxLength={20} keyboardType="phone-pad" />
        <Field label="City" value={f.city} onChangeText={(city) => set({ city })} maxLength={80} />
        <Field label="Car" value={f.vehicle} onChangeText={(vehicle) => set({ vehicle })} maxLength={120} placeholder="e.g. Hyundai Creta 2022" />
        <Choice label="Where the sale happened" options={entries(PAST_SALE_CHANNEL)} value={f.channel} onChange={(channel) => set({ channel: channel === f.channel ? '' : channel })} />
        {viewer.manage ? (
          <Choice label="Sold by" value={f.salesUserId || 'none'} onChange={(salesUserId) => set({ salesUserId })}
            options={[{ value: 'none', label: 'No salesman' }, ...(sellers.data ?? []).map((s) => ({ value: s.id, label: `${s.name}${s.current ? '' : ' (former)'}` }))]} />
        ) : null}
        {sellers.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(sellers.error)}</T> : null}
      </Section>

      <Section title="Items *">
        {f.lines.map((l, i) => (
          <View key={l.key} style={{ gap: spacing.sm, paddingTop: i ? spacing.sm : 0, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
            {/* Like RV web: retyping the name drops the link to a website product. */}
            <Field label={`Item ${i + 1}`} value={l.name} onChangeText={(name) => setLine(l.key, { name, product: null })} maxLength={200} placeholder="e.g. 7D floor mats" />
            {l.product ? <T kind="caption" style={{ color: colors.green }}>Linked to a website product</T> : null}
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <View style={{ flex: 1 }}><Field label="Qty" value={l.quantity} onChangeText={(quantity) => setLine(l.key, { quantity })} keyboardType="number-pad" maxLength={6} /></View>
              <View style={{ flex: 2 }}><Field label="Price per unit ₹" value={l.price} onChangeText={(price) => setLine(l.key, { price })} keyboardType="decimal-pad" maxLength={12} /></View>
            </View>
            {f.lines.length > 1 ? <Button label="Remove item" variant="ghost" icon="trash-outline" onPress={() => set({ lines: f.lines.filter((x) => x.key !== l.key) })} /> : null}
          </View>
        ))}
        <Button label="Add another item" icon="add-outline" disabled={f.lines.length >= MAX_PAST_SALE_LINES}
          onPress={() => { seq.current += 1; set({ lines: [...f.lines, blankLine(`n${seq.current}`)] }); }} />
      </Section>

      <Section title="Amounts, as written on the bill">
        <Field label="Discount ₹" value={f.discount} onChangeText={(discount) => set({ discount })} keyboardType="decimal-pad" maxLength={12} placeholder="0" />
        <Field label="GST amount ₹ (if on the bill)" value={f.gstAmount} onChangeText={(gstAmount) => set({ gstAmount })} keyboardType="decimal-pad" maxLength={12} />
        <Field label="Total paid ₹ *" value={f.totalAmount} onChangeText={(totalAmount) => set({ totalAmount })} keyboardType="decimal-pad" maxLength={12} />
        <T kind="caption">Type the figures from the bill. The server saves them as typed and tells you if they do not add up.</T>
        <Choice label="Payment method *" options={entries(PAST_SALE_PAYMENT)} value={f.paymentMethod} onChange={(paymentMethod) => set({ paymentMethod })} />
      </Section>

      <Section title="More (optional)">
        <Field label="Customer email" value={f.email} onChangeText={(email) => set({ email })} maxLength={254} keyboardType="email-address" autoCapitalize="none" />
        <Field label="State" value={f.state} onChangeText={(state) => set({ state })} maxLength={80} />
        <Field label="Company name (business customer)" value={f.legalName} onChangeText={(legalName) => set({ legalName })} maxLength={160} />
        <Field label="GSTIN" value={f.gstin} onChangeText={(gstin) => set({ gstin: gstin.toUpperCase() })} maxLength={15} autoCapitalize="characters" />
        <Field label="Notes" value={f.notes} onChangeText={(notes) => set({ notes })} maxLength={1000} multiline />
      </Section>

      {error ? (
        <Card style={{ gap: spacing.sm, borderColor: colors.bad }}>
          <T kind="small" style={{ color: colors.bad }}>{error}</T>
          {dup ? <Button label="Save anyway" loading={save.isPending} onPress={() => save.mutate(true)} /> : null}
        </Card>
      ) : null}
      <Button label={sale ? 'Save changes' : 'Save sale'} variant="primary" loading={save.isPending} onPress={submit} />
    </>
  );
}

export default function PastSaleScreen() {
  const id = String(useLocalSearchParams<{ id?: string }>().id ?? '');
  // Always the sale as the server has it now — its `version` goes back with the correction.
  const q = useQuery({ queryKey: [...pastSaleKey(id), 'form'], queryFn: () => salesApi.pastSale(id), enabled: !!id, staleTime: 0, gcTime: 0 });
  if (id && q.isPending) return <DetailSkeleton />;
  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Correct past sale' : 'Add a past sale' }} />
      {id && q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        : id && q.data && !q.data.can.edit ? <Card><T>You cannot correct this sale.</T></Card>
          : <Form key={q.data?.id ?? 'new'} sale={id ? q.data : undefined} />}
    </Screen>
  );
}
