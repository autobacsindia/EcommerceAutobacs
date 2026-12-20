/**
 * Sales coupons (RV web /team/sales/coupons) — GTM sellers: a one-time website code
 * for the products agreed with a customer, and my own coupons.
 *   GET  /staff/sales-coupons?cursor=   my coupons + the server's rules (max %, products, expiry)
 *   POST /staff/sales-coupons           { productIds, type, value, expiresAt? } → the code
 *   GET  /staff/sales/products?q=       the catalogue picker (the quotation form's)
 * The SERVER checks the % rule, the products and the expiry and makes the code; this
 * screen only pre-checks the form (lib/salesCoupons.ts) and never works out a price.
 * What the customer pays is decided at checkout by the server, like any coupon.
 * "Make coupon code" is disabled while the request runs, so a double tap makes one code.
 */
import { useState } from 'react';
import { Pressable, Share, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, gtmApi, salesApi, type SalesCoupon } from '../src/api';
import type { SalesProduct } from '../src/api/sales';
import { useAccess } from '../src/auth/session';
import { canOpenOrders } from '../src/lib/roles';
import { rupees } from '../src/lib/format';
import { istDate } from '../src/lib/dates';
import {
  COUPON_STATUS, DEFAULT_RULES, cleanAmount, couponBody, couponProblem, customerMessage, dateText, discountText, type CouponRules,
} from '../src/lib/salesCoupons';
import { SALES_COUPONS_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Field, Li, Screen, Segmented, T } from '../src/ui';
import { DateField } from '../src/ui/DateField';
import { Empty, PagedList } from '../src/ui/kit';
import { useDebounced } from '../src/ui/useDebounced';
import { usePullRefresh } from '../src/ui/usePullRefresh';

const share = (message: string) => { void Share.share({ message }).catch(() => undefined); };

function ProductPicker({ picked, onChange, max }: { picked: SalesProduct[]; onChange: (p: SalesProduct[]) => void; max: number }) {
  const [text, setText] = useState('');
  const term = useDebounced(text.trim(), 300);
  const full = picked.length >= max;
  const search = useQuery({
    queryKey: ['sales-products', term],
    queryFn: () => salesApi.products(term),
    enabled: term.length >= 2 && !full,
    staleTime: 30_000,
  });
  const hits = (search.data ?? []).filter((p) => !picked.some((x) => x.id === p.id));
  return (
    <View style={{ gap: spacing.xs }}>
      {picked.map((p) => (
        <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <T kind="small" style={{ flex: 1 }} numberOfLines={2}>{p.name} · {rupees(p.price)}</T>
          <Pressable onPress={() => onChange(picked.filter((x) => x.id !== p.id))} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remove ${p.name}`}>
            <Ionicons name="close-circle" size={20} color={colors.muted} />
          </Pressable>
        </View>
      ))}
      {full ? <T kind="caption">{max} products is the most one coupon can name.</T> : (
        <>
          <Field label="Add a product" placeholder="Search by product name or SKU" value={text} onChangeText={setText} autoCorrect={false} returnKeyType="search" />
          {search.isFetching ? <T kind="caption">Searching…</T> : null}
          {search.error ? <T kind="caption" style={{ color: colors.bad }}>{errorMessage(search.error)}</T> : null}
          {term.length >= 2 && hits.length ? (
            <Card style={{ paddingVertical: 2 }}>
              {hits.slice(0, 10).map((p, i, a) => (
                <Pressable key={p.id} onPress={() => { onChange([...picked, p]); setText(''); }} accessibilityRole="button" accessibilityLabel={`Add ${p.name}`}>
                  <Li last={i === a.length - 1}>
                    <T kind="small" style={{ flex: 1 }} numberOfLines={2}>{p.name}{p.sku ? ` · ${p.sku}` : ''}</T>
                    <T kind="small">{rupees(p.price)}</T>
                  </Li>
                </Pressable>
              ))}
            </Card>
          ) : null}
          {term.length >= 2 && search.isSuccess && !search.isFetching && !hits.length ? <T kind="caption">No products match “{term}”.</T> : null}
        </>
      )}
    </View>
  );
}

function NewCouponForm({ rules, onMade }: { rules: CouponRules; onMade: (c: SalesCoupon) => void }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<SalesProduct[]>([]);
  const [type, setType] = useState<'percentage' | 'fixed'>('percentage');
  const [value, setValue] = useState('');
  const [expiry, setExpiry] = useState('');
  const draft = { productIds: picked.map((p) => p.id), type, value, expiry };
  const problem = couponProblem(draft, rules);
  const make = useMutation({
    meta: { haptic: true },
    mutationFn: () => gtmApi.makeCoupon(couponBody(draft)),
    onSuccess: (coupon) => {
      setPicked([]); setValue(''); setExpiry('');
      onMade(coupon);
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: SALES_COUPONS_KEY }); },
  });
  const touched = !!value || picked.length > 0;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Products</T>
      <ProductPicker picked={picked} onChange={setPicked} max={rules.maxProducts} />
      <T kind="label">Discount</T>
      <Segmented value={type} onChange={setType} options={[{ value: 'percentage', label: '% off' }, { value: 'fixed', label: '₹ off' }]} />
      <Field
        label={type === 'percentage' ? 'Percent' : 'Amount (₹)'}
        placeholder={type === 'percentage' ? `1 to ${rules.maxPercent}` : 'e.g. 500'}
        value={value}
        onChangeText={(t) => setValue(cleanAmount(t))}
        keyboardType="decimal-pad"
      />
      <DateField label="Expires on (optional)" value={expiry} onChange={setExpiry} min={istDate()} />
      {expiry ? <Button label="No expiry" variant="ghost" onPress={() => setExpiry('')} /> : null}
      <T kind="caption">
        One customer, one paid order. The discount is only on these products. At most {rules.maxPercent}% off (a ₹ amount: at most {rules.maxPercent}% of the cheapest product). When the customer pays, the order counts as your sale and earns your Roav Points.
      </T>
      {make.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(make.error)}</T> : null}
      {!make.error && problem && touched ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      <Button label="Make coupon code" variant="primary" icon="pricetag-outline" disabled={!!problem} loading={make.isPending} onPress={() => { if (!problem && !make.isPending) make.mutate(); }} />
    </Card>
  );
}

function CouponCard({ c, canOpenOrder }: { c: SalesCoupon; canOpenOrder: boolean }) {
  const s = COUPON_STATUS[c.status];
  return (
    <Card style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <T kind="bodyBold" style={{ flex: 1, letterSpacing: 1 }} selectable>{c.code}</T>
        <Chip label={s.label} tone={s.tone} />
      </View>
      <T kind="small">{discountText(c)} · {c.products.map((p) => p.name).join(', ')}</T>
      <T kind="caption">Made {dateText(c.createdAt)} · {c.expiresAt ? `Expires ${dateText(c.expiresAt)}` : 'No expiry'}</T>
      {c.order ? (
        <Pressable disabled={!canOpenOrder} onPress={() => router.push({ pathname: '/orders/[id]', params: { id: c.order!.id } })} accessibilityRole={canOpenOrder ? 'link' : undefined}>
          <T kind="caption" style={canOpenOrder ? { color: colors.green } : undefined}>
            {c.status === 'used' ? 'Used on order ' : 'Order '}{c.order.number} · {rupees(c.order.total)}
          </T>
        </Pressable>
      ) : null}
      {c.status === 'unused' ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Share code" icon="copy-outline" onPress={() => share(c.code)} style={{ flex: 1 }} />
          <Button label="Send to customer" icon="share-outline" onPress={() => share(customerMessage(c))} style={{ flex: 1 }} />
        </View>
      ) : null}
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
  const rules = list.data?.pages[0]?.rules ?? DEFAULT_RULES;
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: SALES_COUPONS_KEY }));
  const canOpenOrder = canOpenOrders(access);

  return (
    <Screen {...pull}>
      <T kind="small">For a customer who will buy on the website: make a one-time code for the products you agreed, and send it to them.</T>
      <NewCouponForm rules={rules} onMade={setMade} />
      {made ? (
        <Card style={{ gap: spacing.xs, backgroundColor: colors.greenSoft }}>
          <T kind="small" style={{ color: colors.green }}>Coupon ready. Send it to the customer:</T>
          <T kind="h2" style={{ color: colors.green, letterSpacing: 1 }} selectable>{made.code}</T>
          <T kind="small" selectable>{customerMessage(made)}</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Share code" icon="copy-outline" onPress={() => share(made.code)} style={{ flex: 1 }} />
            <Button label="Send to customer" variant="primary" icon="share-outline" onPress={() => share(customerMessage(made))} style={{ flex: 1 }} />
          </View>
        </Card>
      ) : null}
      <T kind="h2">My coupons</T>
      <PagedList
        query={list}
        what="Sales coupons"
        rowsOf={(p) => p.coupons}
        empty={<Empty icon="pricetags-outline" title="No coupons yet" hint="The ones you make show here." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((c) => <CouponCard key={c.id} c={c} canOpenOrder={canOpenOrder} />)}</View>}
      />
    </Screen>
  );
}
