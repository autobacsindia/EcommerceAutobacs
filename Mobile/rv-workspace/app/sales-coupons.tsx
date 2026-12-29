/**
 * Gift coupons (RV web /team/sales/coupons) — GTM sellers: a one-time code for one
 * customer's mobile number, and my own coupons.
 *   GET  /staff/sales-coupons?cursor=     my coupons + the server's rules
 *   POST /staff/sales-coupons             { name, customerPhone, type, value, minOrder, expiresInMinutes }
 *   POST /staff/sales-coupons/:id/share   { channel }  only a note in the coupon's history
 * The SERVER checks every limit and makes the code; what the customer pays is decided
 * at checkout. Sending opens the salesperson's own WhatsApp or mail app, so nothing goes
 * out by itself, and a note that could not be saved never stops the message.
 * The gift card PICTURE stays on RV web.
 */
import { useState } from 'react';
import { Linking, Share, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, gtmApi, type SalesCoupon } from '../src/api';
import { useAccess } from '../src/auth/session';
import { canOpenOrders } from '../src/lib/roles';
import { rupees } from '../src/lib/format';
import { formatWhen } from '../src/lib/dates';
import {
  blankDraft, COUPON_STATUS, DEFAULT_RULES, cleanAmount, couponBody, couponProblem, emailLink, expiryChoices, expiryLabel, maxFlat, offText, sharedText,
  validTill, whatsappLink, whatsappMessage, type CouponDraft, type CouponRules, type ShareChannel,
} from '../src/lib/salesCoupons';
import { FollowUpCustomer } from '../src/coupons/FollowUpCustomer';
import { onTrip } from '../src/settings/lockRules';
import { SALES_COUPONS_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Field, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { ChipRow, FilterChip } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { Pressable } from '../src/ui/selectable';

function NewCouponForm({ rules, onMade }: { rules: CouponRules; onMade: (c: SalesCoupon) => void }) {
  const qc = useQueryClient();
  // Only what was typed is kept, so the server's own defaults fill the rest when they arrive.
  const [typed, setTyped] = useState<Partial<CouponDraft>>({});
  const d: CouponDraft = { ...blankDraft(rules), ...typed };
  const set = (patch: Partial<CouponDraft>) => { setTyped((x) => ({ ...x, ...patch })); if (make.error) make.reset(); };
  const problem = couponProblem(d, rules);
  const make = useMutation({
    meta: { haptic: true },
    mutationFn: () => gtmApi.makeCoupon(couponBody(d)),
    onSuccess: (coupon) => { setTyped({}); onMade(coupon); },
    // Also after an error: a code made just before the connection dropped then shows in the list.
    onSettled: () => { void qc.invalidateQueries({ queryKey: SALES_COUPONS_KEY }); },
  });
  const min = Number(d.minOrder) || rules.defaultMinOrder;
  const touched = Object.values(typed).some(Boolean);
  return (
    <Card style={{ gap: spacing.sm }}>
      <Field label="Coupon name (the customer sees this)" placeholder="e.g. Rahul’s Diwali Gift" value={d.name} maxLength={rules.nameMax} onChangeText={(name) => set({ name })} />
      <Field label="Customer mobile" placeholder="98470 12345" value={d.phone} keyboardType="phone-pad" maxLength={20} onChangeText={(phone) => set({ phone })} />
      <Field label="Customer name (optional)" value={d.customerName} maxLength={80} onChangeText={(customerName) => set({ customerName })} />
      <T kind="label">Discount</T>
      <Segmented value={d.type} onChange={(type) => set({ type, value: '' })} options={[{ value: 'fixed', label: '₹ off' }, { value: 'percentage', label: '% off' }]} />
      <Field
        label={d.type === 'percentage' ? 'Percent' : 'Amount (₹)'}
        placeholder={d.type === 'percentage' ? `1 to ${rules.maxPercent}` : `up to ${rupees(maxFlat(rules, min))}`}
        value={d.value}
        onChangeText={(t) => set({ value: cleanAmount(t) })}
        keyboardType="decimal-pad"
      />
      <Field label="Minimum order (₹)" value={d.minOrder} keyboardType="number-pad" onChangeText={(t) => set({ minOrder: t.replace(/\D/g, '') })} />
      <T kind="label">Valid for</T>
      <ChipRow>
        {expiryChoices(rules).map((m) => <FilterChip key={m} label={expiryLabel(m)} on={d.minutes === m} onPress={() => set({ minutes: m })} />)}
      </ChipRow>
      <T kind="caption">
        One use, by this mobile number only, on the whole order. Up to {rupees(rules.maxDiscountRupees)} off, or {rules.maxPercent}% (never more than {rupees(rules.maxDiscountRupees)}).
        A ₹ amount can be at most {rules.approvalPercent}% of the minimum order. When the customer pays, the order counts as your sale and earns your Roav Points. You can make {rules.perDay} a day.
      </T>
      {make.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(make.error)}</T> : null}
      {!make.error && problem && touched ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      <Button label="Make gift coupon" variant="primary" icon="gift-outline" disabled={!!problem} loading={make.isPending} onPress={() => { if (!problem && !make.isPending) make.mutate(); }} />
    </Card>
  );
}

function ShareActions({ c, seller }: { c: SalesCoupon; seller: string }) {
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const note = (channel: ShareChannel) => {
    gtmApi.shareCoupon(c.id, channel).then(() => qc.invalidateQueries({ queryKey: SALES_COUPONS_KEY }), () => undefined);
  };
  const open = (url: string, channel: ShareChannel, app: string) => {
    setError('');
    Linking.openURL(url).then(() => note(channel), () => setError(`Could not open ${app}. Use Share instead.`));
  };
  const share = () => {
    setError('');
    onTrip(() => Share.share({ message: whatsappMessage(c, seller) })).then((r) => { if (r.action !== Share.dismissedAction) note('copy'); }, () => setError('Could not open the share sheet.'));
  };
  return (
    <View style={{ gap: spacing.xs }}>
      <Button label="Send on WhatsApp" variant="primary" icon="logo-whatsapp" onPress={() => open(whatsappLink(c, seller), 'whatsapp', 'WhatsApp')} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Email" icon="mail-outline" onPress={() => open(emailLink(c, seller), 'email', 'a mail app')} style={{ flex: 1 }} />
        <Button label="Share" icon="share-outline" onPress={share} style={{ flex: 1 }} />
      </View>
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </View>
  );
}

function CouponCard({ c, seller, canOpenOrder }: { c: SalesCoupon; seller: string; canOpenOrder: boolean }) {
  const s = COUPON_STATUS[c.status];
  return (
    <Card style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <T kind="bodyBold" style={{ flex: 1 }} numberOfLines={1}>{c.name || 'Coupon'}</T>
        <Chip label={s.label} tone={s.tone} />
      </View>
      <T kind="bodyBold" style={{ letterSpacing: 1 }} selectable>{c.code}</T>
      <T kind="small">{offText(c)}{c.minOrder > 0 ? ` · orders of ${rupees(c.minOrder)} or more` : ''}</T>
      {c.customer ? <T kind="small">For {[c.customer.name, c.customer.phone].filter(Boolean).join(' · ')}</T> : null}
      {c.products?.length ? <T kind="caption">Only on: {c.products.map((p) => p.name).join(', ')}</T> : null}
      <T kind="caption">Made {formatWhen(c.createdAt)} · {c.expiresAt ? `${c.status === 'expired' ? 'Ran out' : 'Valid till'} ${validTill(c.expiresAt)}` : 'No expiry'}</T>
      <T kind="caption">{sharedText(c.shares)}</T>
      {c.order ? (
        <Pressable disabled={!canOpenOrder} onPress={() => router.push({ pathname: '/orders/[id]', params: { id: c.order!.id, list: 'mine' } })} accessibilityRole={canOpenOrder ? 'link' : undefined}>
          <T kind="caption" style={canOpenOrder ? { color: colors.green } : undefined}>
            {c.status === 'used' ? 'Used on order ' : 'Order '}{c.order.number} · {rupees(c.order.total)}
          </T>
        </Pressable>
      ) : null}
      {c.followUp && c.status !== 'used' ? <FollowUpCustomer kind="gift" id={c.id} value={c.followUp} canPick /> : null}
      {c.status === 'unused' ? <ShareActions c={c} seller={seller} /> : null}
    </Card>
  );
}

export default function SalesCoupons() {
  const qc = useQueryClient();
  const access = useAccess();
  const [made, setMade] = useState<SalesCoupon | null>(null);
  const list = useInfiniteQuery({
    queryKey: [...SALES_COUPONS_KEY],
    queryFn: ({ pageParam }) => gtmApi.coupons(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const first = list.data?.pages[0];
  const seller = first?.sellerName ?? '';
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: SALES_COUPONS_KEY }));
  const canOpenOrder = canOpenOrders(access);

  return (
    <Screen {...pull}>
      <T kind="small">For a customer who will buy on the website now: make a one-time gift coupon for their mobile number and send it to them.</T>
      <NewCouponForm rules={first?.rules ?? DEFAULT_RULES} onMade={setMade} />
      {made ? (
        <Card style={{ gap: spacing.xs, backgroundColor: colors.greenSoft }}>
          <T kind="small" style={{ color: colors.green }}>Coupon ready, valid till {validTill(made.expiresAt)}. Send it to the customer now:</T>
          <T kind="h2" style={{ color: colors.green, letterSpacing: 1 }} selectable>{made.code}</T>
          <T kind="small">{made.name} · {offText(made)} on orders of {rupees(made.minOrder)} or more</T>
          <ShareActions c={made} seller={seller} />
        </Card>
      ) : null}
      <T kind="h2">My coupons</T>
      <PagedList
        query={list}
        what="Gift coupons"
        rowsOf={(p) => p.coupons}
        empty={<Empty icon="pricetags-outline" title="No coupons yet" hint="The ones you make show here." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((c) => <CouponCard key={c.id} c={c} seller={seller} canOpenOrder={canOpenOrder} />)}</View>}
      />
    </Screen>
  );
}
