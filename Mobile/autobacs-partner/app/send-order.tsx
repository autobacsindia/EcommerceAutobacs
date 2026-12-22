/**
 * Send the cart to our sales team as one order. No money moves here: the buyer
 * gets a quote, and accepts that. Sending twice never makes two orders (shop/sendKey.ts).
 */
import { useRef, useState } from 'react';
import { Switch, View } from 'react-native';
import { router } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../src/api';
import { useSession } from '../src/auth/session';
import { confirm, notify } from '../src/lib/dialog';
import { formatPaise } from '../src/lib/money';
import { shop, type Billing, type ProblemLine, type SendDetails, type Shipping } from '../src/shop';
import { orderKeys, retryShop, shopKeys, useCart, useCartBusy } from '../src/shop/hooks';
import { askSales } from '../src/shop/open';
import { ShopProblem } from '../src/shop/parts';
import { outcomeUnknown, problemLines, single } from '../src/shop/rules';
import { checkForm, startForm, toInput } from '../src/shop/sendForm';
import { sendResult } from '../src/shop/sendKey';
import { lineProblem, products } from '../src/shop/words';
import { colors, spacing } from '../src/theme';
import { Banner, Button, Card, Field, haptic, Loading, Screen, Section, T } from '../src/ui';

export default function SendOrder() {
  const q = useQuery({ queryKey: shopKeys.sendDetails, queryFn: () => shop.sendDetails(), retry: retryShop });
  if (q.isPending) return <Loading />;
  if (!q.data) return <ShopProblem error={q.error} onRetry={() => void q.refetch()} />;
  return <Form d={q.data} />;
}

type Trouble = { tone: 'error' | 'warn'; title: string; body: string; lines?: ProblemLine[] };

function Form({ d }: { d: SendDetails }) {
  const qc = useQueryClient();
  const { account } = useSession();
  const cart = useCart();
  const cartBusy = useCartBusy();
  const [form, setForm] = useState(() => startForm(d));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [sending, setSending] = useState(false);
  const once = useRef(single());
  const accountId = account?.id ?? '';
  const waiting = !!accountId && orderKeys.waiting(accountId);

  const ship = (patch: Partial<Shipping>) => { setForm((f) => ({ ...f, shipping: { ...f.shipping, ...patch } })); setErrors({}); };
  const bill = (patch: Partial<Billing>) => { setForm((f) => ({ ...f, billing: { ...f.billing, ...patch } })); setErrors({}); };

  const send = () => once.current(async () => {
    setTrouble(null);
    setSending(true);
    // The same key again after a lost answer or a restart; saved before anything is sent.
    const unsureBefore = orderKeys.waiting(accountId);
    const key = orderKeys.take(accountId);
    try {
      const { quote, replayed } = await shop.send(toInput(form, key));
      orderKeys.done(key);
      haptic.success();
      qc.setQueryData(shopKeys.quote(quote.id), quote);
      void qc.invalidateQueries({ queryKey: shopKeys.quotes });
      void qc.invalidateQueries({ queryKey: shopKeys.sendDetails });
      // Emptied by the server, unless it was changed since.
      const left = await qc.fetchQuery({ queryKey: shopKeys.cart, queryFn: () => shop.cart(), staleTime: 0 }).then((c) => c.lineCount, () => 0);
      if (sendResult(replayed, left) === 'earlier') {
        notify(`Order ${quote.number} had already reached us`, 'Your cart changed after that, so what is in it now is NOT sent. Check the quote first. If you still need more, send the cart again.');
      } else if (replayed) {
        notify('Your order had already reached us', 'It was not sent twice. Check the address and note on it.');
      }
      router.replace({ pathname: '/quote/[id]', params: { id: quote.id } });
    } catch (err) {
      const e = err as Error & { status?: number; code?: string; extra?: Record<string, unknown> };
      haptic.error();
      // A 409 comes after the server looked for this key and did not find it.
      if (!outcomeUnknown(e) && (e.status === 409 || !unsureBefore)) orderKeys.refused(key);
      const field = typeof e.extra?.field === 'string' ? e.extra.field : null;
      if (field) setErrors({ [field]: errorMessage(e) });
      const lines = problemLines(e);
      setTrouble(outcomeUnknown(e)
        ? { tone: 'warn', title: 'We did not get an answer', body: 'Your order may have reached us. Tap Send order again: it will not be sent twice.' }
        : { tone: 'error', title: 'Not sent', body: errorMessage(e), lines });
      void qc.invalidateQueries({ queryKey: shopKeys.cart });
      if (e.code === 'GSTIN_REQUIRED') void qc.invalidateQueries({ queryKey: shopKeys.sendDetails });
    } finally {
      setSending(false);
    }
  });

  const ask = async () => {
    const wrong = checkForm(form);
    setErrors(wrong);
    if (Object.keys(wrong).length) {
      setTrouble({ tone: 'error', title: 'Some details are missing', body: 'Fill in the boxes marked in red.' });
      return;
    }
    if (await confirm({ title: 'Send this order?', message: 'Our sales team checks it and sends you a quote with the final prices. You pay nothing now.', ok: 'Send order' })) void send();
  };

  const s = form.shipping;
  const b = form.billing;
  const e = (k: string) => errors[k];
  const c = cart.data;
  const canSend = d.company.gstinOk && !!accountId && !cartBusy && (waiting || !!c?.canSend);
  return (
    <Screen footer={
      <View style={{ gap: spacing.sm }}>
        {c?.lineCount ? <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T>{products(c.lineCount)}</T><T kind="bodyBold">{formatPaise(c.subtotalPaise)}</T></View> : null}
        {trouble ? <T kind="small" style={{ color: trouble.tone === 'warn' ? colors.gold : colors.red }}>{`${trouble.title}. See the top of this page.`}</T> : null}
        <Button label={trouble?.tone === 'warn' ? 'Send order again' : 'Send order'} loading={sending} disabled={!canSend} onPress={() => void ask()} />
      </View>
    }>
      {trouble ? (
        <Banner tone={trouble.tone} title={trouble.title} style={{ marginBottom: spacing.lg }}>
          <T style={{ color: colors.ink2 }}>{trouble.body}</T>
          {trouble.lines?.map((l) => <T key={`${l.productId}:${l.variantId}`} kind="small">{`${l.name}${l.model ? `, ${l.model}` : ''}: ${lineProblem(l.state)}`}</T>)}
          {trouble.lines?.length ? <Button small variant="outline" label="Open the cart" style={{ marginTop: spacing.sm, alignSelf: 'flex-start' }} onPress={() => router.navigate('/cart')} /> : null}
        </Banner>
      ) : waiting && !sending ? (
        <Banner tone="warn" title="Your last order got no answer" style={{ marginBottom: spacing.lg }}>It may have reached us. Tap Send order: if we already have it, it will not be sent twice.</Banner>
      ) : null}
      {!d.company.gstinOk ? (
        <Banner tone="warn" title="We need your GST number first" style={{ marginBottom: spacing.lg }}>
          <T style={{ color: colors.ink2 }}>Our team has to add a valid GST number to your account before you can order.</T>
          <Button small variant="outline" label="Contact us" style={{ marginTop: spacing.sm, alignSelf: 'flex-start' }} onPress={() => void askSales('Hello, please add my GST number to my Partner account: ')} />
        </Banner>
      ) : null}
      <Card style={{ marginBottom: spacing.xl }}>
        <T kind="bodyBold">{d.company.legalName}</T>
        {d.company.gstin ? <T kind="small">{`GSTIN ${d.company.gstin}`}</T> : null}
      </Card>
      <Section title="Deliver to">
        <Field label="Contact name" value={s.fullName} onChangeText={(v) => ship({ fullName: v })} error={e('shippingAddress.fullName')} autoComplete="name" />
        <Field label="Phone" value={s.phone} onChangeText={(v) => ship({ phone: v })} error={e('shippingAddress.phone')} keyboardType="phone-pad" autoComplete="tel" />
        <Field label="Shop or building" value={s.houseNumber} onChangeText={(v) => ship({ houseNumber: v })} error={e('shippingAddress.houseNumber')} />
        <Field label="Street and area" value={s.addressLine1} onChangeText={(v) => ship({ addressLine1: v })} error={e('shippingAddress.addressLine1')} />
        <Field label="More address (optional)" value={s.addressLine2} onChangeText={(v) => ship({ addressLine2: v })} error={e('shippingAddress.addressLine2')} />
        <Field label="Landmark (optional)" value={s.landmark} onChangeText={(v) => ship({ landmark: v })} error={e('shippingAddress.landmark')} />
        <Field label="City" value={s.city} onChangeText={(v) => ship({ city: v })} error={e('shippingAddress.city')} />
        <Field label="State" value={s.state} onChangeText={(v) => ship({ state: v })} error={e('shippingAddress.state')} />
        <Field label="PIN code" value={s.postalCode} onChangeText={(v) => ship({ postalCode: v.replace(/\D/g, '') })} error={e('shippingAddress.postalCode')} keyboardType="number-pad" maxLength={6} containerStyle={{ marginBottom: 0 }} />
      </Section>
      <Section title="Billing address">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <T style={{ flex: 1 }}>Same as delivery address</T>
          <Switch value={form.sameBilling} onValueChange={(v) => { setForm((f) => ({ ...f, sameBilling: v })); setErrors({}); }} trackColor={{ true: colors.green, false: colors.chrome }} accessibilityLabel="Billing address is the same as delivery address" />
        </View>
        {form.sameBilling ? null : (
          <View style={{ marginTop: spacing.lg }}>
            <Field label="Billing street and area" value={b.addressLine1} onChangeText={(v) => bill({ addressLine1: v })} error={e('billingAddress.addressLine1')} />
            <Field label="More billing address (optional)" value={b.addressLine2} onChangeText={(v) => bill({ addressLine2: v })} error={e('billingAddress.addressLine2')} />
            <Field label="Billing city" value={b.city} onChangeText={(v) => bill({ city: v })} error={e('billingAddress.city')} />
            <Field label="Billing PIN code" value={b.postalCode} onChangeText={(v) => bill({ postalCode: v.replace(/\D/g, '') })} error={e('billingAddress.postalCode')} keyboardType="number-pad" maxLength={6} containerStyle={{ marginBottom: 0 }} />
          </View>
        )}
      </Section>
      <Field label="Note for our sales team (optional)" value={form.note} onChangeText={(v) => setForm((f) => ({ ...f, note: v }))} multiline maxLength={1000} error={e('note')} />
    </Screen>
  );
}
