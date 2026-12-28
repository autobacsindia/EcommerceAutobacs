/**
 * The quotation form (RV web: NewSalesOrderForm) — new, or an edit that saves a
 * new version. Customer, delivery address, items from the catalogue (or a custom
 * item), the price offered per item, a % discount with its reason, notes.
 *
 * Money: the phone shows the website price the SERVER sent with each product and
 * what the seller typed — it never adds up a line, a discount or a total. Saving
 * sends ids, quantities, offered prices and the discount percent; the server
 * re-prices and the quotation screen then shows the server's saved figures.
 * Nothing changes on screen until the server answers; a refusal shows its words.
 */
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, salesApi, type SalesProduct, type SalesQuotation } from '../api';
import { rupees } from '../lib/format';
import {
  MAX_QTY, addProduct, maxQuantity, customLine, editState, formProblem, isDeepDiscount, lineProblem, moveLine, offerOf, quotationBody,
  type FormLine, type QuotationForm,
} from '../lib/sales';
import type { QuoteLeadRef } from '../lib/leadQuote';
import { QUOTATIONS_KEY, quotationFormKey, quotationKey } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, Field, Segmented, T } from '../ui';
import { Section } from '../ui/kit';
import { Pressable } from '../ui/selectable';

function useDebounced<V>(v: V, ms = 300): V {
  const [out, setOut] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setOut(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return out;
}

export function Tick({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={() => onChange(!on)}
      style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', paddingVertical: 4 }}
    >
      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.green : colors.muted} />
      <T style={{ flex: 1 }}>{label}</T>
    </Pressable>
  );
}

const digitsOnly = (v: string) => v.replace(/\D/g, '');
const phoneChars = (v: string) => v.replace(/[^\d\s+\-]/g, '');
const priceChars = (v: string) => v.replace(/[^\d.]/g, '');

function ProductPicker({ onPick, onCustom }: { onPick: (p: SalesProduct, v?: SalesProduct['variants'][number]) => void; onCustom: (name: string) => void }) {
  const [text, setText] = useState('');
  const term = useDebounced(text.trim());
  const search = useQuery({
    queryKey: ['sales-products', term],
    queryFn: () => salesApi.products(term),
    enabled: term.length >= 2,
    staleTime: 30_000,
  });
  const open = term.length >= 2 && text.trim().length >= 2;
  const pick = (p: SalesProduct, v?: SalesProduct['variants'][number]) => { onPick(p, v); setText(''); };
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label="Search products" placeholder="Product name or SKU" value={text} onChangeText={setText} autoCorrect={false} returnKeyType="search" />
      {open ? (
        <Card style={{ gap: spacing.sm }}>
          <Button label={`Add “${text.trim().slice(0, 40)}” as a custom item`} icon="add-outline" onPress={() => { onCustom(text); setText(''); }} />
          {search.isFetching ? <T kind="small">Searching…</T> : null}
          {search.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(search.error)}</T> : null}
          {search.data && search.data.length === 0 && !search.isFetching ? <T kind="small">No products found.</T> : null}
          {(search.data ?? []).slice(0, 20).map((p) => (
            <View key={p.id} style={{ gap: 4, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm }}>
              <T kind="bodyBold">{p.name}</T>
              <T kind="caption">{p.sku}</T>
              {p.variants.length === 0 ? (
                p.available
                  ? <Button label={`Add · ${rupees(p.price)}`} onPress={() => pick(p)} />
                  : <T kind="small" style={{ color: colors.bad }}>Out of stock · {rupees(p.price)}</T>
              ) : p.variants.map((v) => (
                v.available
                  ? <Button key={v.id} label={`${v.label} · ${rupees(v.price)}`} onPress={() => pick(p, v)} />
                  : <T key={v.id} kind="small" style={{ color: colors.bad }}>{v.label} · out of stock · {rupees(v.price)}</T>
              ))}
            </View>
          ))}
        </Card>
      ) : null}
    </View>
  );
}

function LineCard({ line, index, count, max, onChange, onMove, onRemove }: {
  line: FormLine; index: number; count: number; max: number;
  onChange: (patch: Partial<FormLine>) => void; onMove: (d: -1 | 1) => void; onRemove: () => void;
}) {
  const problem = lineProblem(line);
  return (
    <Card style={{ gap: spacing.sm }}>
      {line.custom
        ? <Field label="Custom item name" value={line.name} maxLength={150} onChangeText={(name) => onChange({ name })} />
        : <T kind="bodyBold">{line.name}</T>}
      {!line.custom ? <T kind="caption">Website price {rupees(line.listPrice)} each (the server re-checks it when you save)</T> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button label="−" onPress={() => onChange({ quantity: Math.max(1, line.quantity - 1) })} disabled={line.quantity <= 1} style={{ minWidth: 48 }} />
        {max > MAX_QTY ? (
          // A bulk order: typed, not tapped a thousand times. Empty while typing reads "Enter the quantity".
          <View style={{ flex: 1 }}>
            <Field label={`Quantity (up to ${max.toLocaleString('en-IN')})`} value={line.quantity ? String(line.quantity) : ''} keyboardType="number-pad"
              onChangeText={(v) => onChange({ quantity: Math.min(max, Number(digitsOnly(v)) || 0) })} />
          </View>
        ) : <T kind="h2" style={{ minWidth: 36, textAlign: 'center' }}>{line.quantity}</T>}
        <Button label="+" onPress={() => onChange({ quantity: Math.min(max, line.quantity + 1) })} disabled={line.quantity >= max} style={{ minWidth: 48 }} />
        {max > MAX_QTY ? null : <T kind="small" style={{ flex: 1 }}>Quantity</T>}
      </View>
      <Field
        label={line.custom ? 'Price each (₹)' : 'Offer price each (₹) — leave empty for the website price'}
        value={line.offer}
        onChangeText={(v) => onChange({ offer: priceChars(v) })}
        keyboardType="decimal-pad"
        error={problem && (line.custom ? line.offer !== '' || line.name !== '' : true) ? problem : undefined}
      />
      {!problem && isDeepDiscount(line) ? (
        <T kind="small" style={{ color: colors.warn }}>
          {rupees(offerOf(line))} is less than half the website price ({rupees(line.listPrice)}). Check you did not miss a zero.
        </T>
      ) : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Up" icon="arrow-up-outline" variant="ghost" onPress={() => onMove(-1)} disabled={index === 0} style={{ flex: 1 }} />
        <Button label="Down" icon="arrow-down-outline" variant="ghost" onPress={() => onMove(1)} disabled={index === count - 1} style={{ flex: 1 }} />
        <Button label="Remove" icon="trash-outline" variant="danger" onPress={onRemove} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

export function QuotationFormView({ initial, quotation, payFirst = false, lead }: {
  initial: QuotationForm; quotation?: SalesQuotation;
  /** RV web "Payment first": save the quotation, then create the order from it straight away. */
  payFirst?: boolean;
  /** Made from this lead (RV web "Make a quote"): the server links the two. */
  lead?: QuoteLeadRef;
}) {
  const qc = useQueryClient();
  const [f, setF] = useState(initial);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState<string[] | null>(null);
  const seq = useRef(0);
  const editing = !!quotation;
  const max = maxQuantity(quotation);
  const edit = quotation ? editState(quotation) : { allowed: true, reason: '', reopening: false, needsNotPaidCheck: false };
  const b2b = f.saleType === 'b2b';
  const set = (patch: Partial<QuotationForm>) => { setF((x) => ({ ...x, ...patch })); setError(''); setAsking(null); };
  const setLines = (fn: (lines: FormLine[]) => FormLine[]) => { setF((x) => ({ ...x, lines: fn(x.lines) })); setError(''); setAsking(null); };

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async (): Promise<{ q: SalesQuotation; orderId?: string; acceptError?: string }> => {
      const body = quotationBody(f, { needsNotPaidCheck: edit.needsNotPaidCheck });
      if (quotation) return { q: await salesApi.updateQuotation(quotation.id, body) };
      const q = await salesApi.createQuotation(body, lead);
      if (!payFirst) return { q };
      try {
        return { q, orderId: (await salesApi.acceptQuotation(q.id)).orderId };
      } catch (e) {
        // The quotation exists: open it with the reason rather than lose it (and never make a second one).
        return { q, acceptError: errorMessage(e) };
      }
    },
    onSuccess: ({ q, orderId, acceptError }) => {
      qc.removeQueries({ queryKey: quotationFormKey(q.id) });
      void qc.invalidateQueries({ queryKey: QUOTATIONS_KEY });
      // The lead's history gets a "Quotation made" line.
      if (lead) void qc.invalidateQueries({ queryKey: ['lead'] });
      if (orderId) {
        void qc.invalidateQueries({ queryKey: quotationKey(q.id) });
        void qc.invalidateQueries({ queryKey: ['orders'] });
        // The order screen shows the server's total and where the payment stands.
        router.replace({ pathname: '/orders/[id]', params: { id: orderId, list: 'mine' } });
        return;
      }
      qc.setQueryData(quotationKey(q.id), q);
      // The quotation screen shows the server's saved prices and total.
      router.replace({ pathname: '/quotations/[id]', params: acceptError ? { id: q.id, notice: `Saved as a quotation, but the order could not be created: ${acceptError}` } : { id: q.id } });
    },
    onError: (e) => {
      setAsking(null);
      setError(errorMessage(e));
      // Someone (or an earlier save) may have changed it: read it again behind the message.
      if (quotation) void qc.invalidateQueries({ queryKey: quotationKey(quotation.id) });
    },
  });

  /** Checks first; then one question listing everything this save will do. */
  function submit() {
    const problem = formProblem(f, { needsNotPaidCheck: edit.needsNotPaidCheck });
    if (problem) { setError(problem); return; }
    const questions: string[] = [];
    const deep = f.lines.filter(isDeepDiscount);
    if (deep.length) {
      questions.push(`Less than half the website price: ${deep.map((l) => `${l.name} (website ${rupees(l.listPrice)}, you typed ${rupees(offerOf(l))})`).join('; ')}. If you missed a zero, go back and correct it.`);
    }
    if (edit.reopening) {
      questions.push('The client already accepted this quotation. Saving cancels its unpaid order and the payment links already sent, and the quotation goes back to “waiting for the client”.');
    }
    if (payFirst) {
      questions.push('This creates the order straight away, at the prices and total the server works out (stock and prices are checked first). You then send the customer how to pay.');
    }
    if (questions.length) { setAsking(questions); return; }
    save.mutate();
  }

  return (
    <>
      {edit.reopening ? (
        <Card style={{ gap: spacing.sm, borderColor: colors.warn }}>
          <T kind="bodyBold">The client already accepted this quotation.</T>
          <T kind="small">
            Saving cancels its unpaid order and every payment link already sent, so the old amount can no longer be paid. The quotation
            goes back to “waiting for the client” as a new version — share it again and accept it when they agree.
          </T>
          {edit.needsNotPaidCheck ? (
            <Tick
              label="The customer has our bank / GPay QR details. I checked with them that they have not paid yet."
              on={f.confirmNotPaid}
              onChange={(confirmNotPaid) => set({ confirmNotPaid })}
            />
          ) : null}
        </Card>
      ) : null}

      <Section title="B2B or B2C?">
        <Segmented
          value={f.saleType || null}
          // B2B keeps the item prices but gets no % discount on the total (the server refuses it too).
          onChange={(saleType) => set(saleType === 'b2b' ? { saleType, discountPercent: '', discountReason: '' } : { saleType })}
          options={[{ value: 'b2c', label: 'B2C · retail' }, { value: 'b2b', label: 'B2B · business' }]}
        />
        <T kind="caption">
          {b2b
            ? 'Set a B2B price on each item (no % discount on the total). Needs company name + GSTIN.'
            : 'B2C: offers and discounts allowed. Accounts and the admin see this on the order.'}
        </T>
        {b2b ? (
          <>
            <Field label="Company name (as on GST registration)" value={f.company.legalName} maxLength={200} onChangeText={(legalName) => set({ company: { ...f.company, legalName } })} />
            <Field label="GSTIN" value={f.company.gstin} maxLength={15} autoCapitalize="characters" autoCorrect={false} placeholder="32ABCDE1234F1Z5"
              onChangeText={(v) => set({ company: { ...f.company, gstin: v.replace(/\s/g, '').toUpperCase() } })} />
            <Tick label="Bill to the delivery address" on={f.billingSame} onChange={(billingSame) => set({ billingSame })} />
            {!f.billingSame ? (
              <>
                <Field label="Billing address" value={f.billing.addressLine1} maxLength={200} onChangeText={(addressLine1) => set({ billing: { ...f.billing, addressLine1 } })} />
                <Field label="Billing city" value={f.billing.city} maxLength={80} onChangeText={(city) => set({ billing: { ...f.billing, city } })} />
                <Field label="Billing PIN code" value={f.billing.postalCode} maxLength={6} keyboardType="number-pad" onChangeText={(v) => set({ billing: { ...f.billing, postalCode: digitsOnly(v) } })} />
              </>
            ) : null}
          </>
        ) : null}
      </Section>

      <Section title="Customer">
        <Field label="Name" value={f.customer.name} maxLength={100} onChangeText={(name) => set({ customer: { ...f.customer, name } })} />
        <Field label="Mobile (WhatsApp)" value={f.customer.phone} maxLength={16} keyboardType="phone-pad" placeholder="98765 43210"
          onChangeText={(v) => set({ customer: { ...f.customer, phone: phoneChars(v) } })} />
        <Field label="Email (optional)" value={f.customer.email} keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
          placeholder="Leave empty if they have none" onChangeText={(email) => set({ customer: { ...f.customer, email } })} />
        {!f.customer.email.trim() ? <T kind="caption">No email: payment links will go by SMS — share them on WhatsApp too.</T> : null}
        <Field label="Alternative phone number (optional)" value={f.customer.alternatePhone} maxLength={16} keyboardType="phone-pad"
          onChangeText={(v) => set({ customer: { ...f.customer, alternatePhone: phoneChars(v) } })} />
        <Tick label="Send order updates on WhatsApp to the mobile number" on={f.whatsappOptIn} onChange={(whatsappOptIn) => set({ whatsappOptIn })} />
        <T kind="caption">Ask the customer first. Untick if they say no — they will still get emails.</T>
      </Section>

      <Section title="Delivery address">
        <Field label="House name / flat / building no." value={f.address.houseNumber} maxLength={100} placeholder="e.g. Rose Villa or Flat 4B, Jomer Symphony"
          onChangeText={(houseNumber) => set({ address: { ...f.address, houseNumber } })} />
        <Field label="Street / Area" value={f.address.addressLine1} maxLength={200} placeholder="e.g. MG Road, Edappally"
          onChangeText={(addressLine1) => set({ address: { ...f.address, addressLine1 } })} />
        <Field label="Landmark" value={f.address.landmark} maxLength={100} placeholder="e.g. Opp. Lulu Mall"
          onChangeText={(landmark) => set({ address: { ...f.address, landmark } })} />
        {initial.address.addressLine2 ? (
          <Field label="Address line 2" value={f.address.addressLine2} maxLength={200} onChangeText={(addressLine2) => set({ address: { ...f.address, addressLine2 } })} />
        ) : null}
        <Field label="City" value={f.address.city} onChangeText={(city) => set({ address: { ...f.address, city } })} />
        <Field label="State" value={f.address.state} onChangeText={(state) => set({ address: { ...f.address, state } })} />
        <Field label="PIN code" value={f.address.postalCode} maxLength={6} keyboardType="number-pad" onChangeText={(v) => set({ address: { ...f.address, postalCode: digitsOnly(v) } })} />
      </Section>

      <Section title="Products">
        <ProductPicker
          onPick={(p, v) => setLines((lines) => addProduct(lines, p, v, max))}
          onCustom={(name) => setLines((lines) => [...lines, customLine(name, Date.now() + (seq.current += 1))])}
        />
        {f.lines.length === 0 ? <T kind="small">No items yet. Search above to add one.</T> : null}
        {f.lines.map((l, i) => (
          <LineCard
            key={l.key}
            line={l}
            index={i}
            count={f.lines.length}
            max={max}
            onChange={(patch) => setLines((lines) => lines.map((x) => (x.key === l.key ? { ...x, ...patch } : x)))}
            onMove={(d) => setLines((lines) => moveLine(lines, i, d))}
            onRemove={() => setLines((lines) => lines.filter((x) => x.key !== l.key))}
          />
        ))}
      </Section>

      {!b2b ? (
        <Section title="Discount on the whole quotation (optional)">
          <Field label="Discount %" value={f.discountPercent} keyboardType="decimal-pad" placeholder="e.g. 5 or 2.5" onChangeText={(v) => set({ discountPercent: priceChars(v) })} />
          <Field label="Reason for the discount" value={f.discountReason} maxLength={300} onChangeText={(discountReason) => set({ discountReason })} />
          <T kind="caption">Only the percent and the reason are sent. The server works out the rupee amount and the total; above its limit it needs the GTM head’s or the admin’s approval before the quotation can be shared.</T>
        </Section>
      ) : null}

      <Section title="Notes (optional)">
        <Field label="Notes on the quotation" value={f.notes} multiline maxLength={1000} onChangeText={(notes) => set({ notes })} />
      </Section>

      <T kind="caption">
        The total is not shown here: the server checks every price and stock when you save, and the next screen shows its figures.
        {editing ? ' Saving makes a new version and restarts its validity.' : ''}
      </T>
      {error ? <T style={{ color: colors.bad }}>{error}</T> : null}
      {asking ? (
        <Card style={{ gap: spacing.sm, borderColor: colors.warn }}>
          <T kind="bodyBold">Please check before saving</T>
          {asking.map((x) => <T key={x} kind="small">{x}</T>)}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Go back" onPress={() => setAsking(null)} disabled={save.isPending} style={{ flex: 1 }} />
            <Button label="Yes, save" variant="primary" onPress={() => save.mutate()} loading={save.isPending} style={{ flex: 1 }} />
          </View>
        </Card>
      ) : (
        <Button label={editing ? 'Save new version' : payFirst ? 'Create order' : 'Create quotation'} variant="primary" onPress={submit} loading={save.isPending} />
      )}
    </>
  );
}
