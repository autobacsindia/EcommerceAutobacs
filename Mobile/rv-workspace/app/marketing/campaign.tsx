/**
 * One campaign (RV web: /team/marketing/campaigns/[slug] — the admin campaign
 * editor). The marketing team and the admin (adminOrMarketing).
 *   GET  /campaigns/:slug/admin  ·  /campaigns/:slug/report
 *   GET  /campaigns/:slug/redemptions?limit=25&cursor=      who actually used it (keyset)
 *   POST /campaigns/:id/simulate { cartValues }             cart-value calculator — the server's sums
 *   GET  /campaigns/:id/product-tiers/simulate?query=&quantity=   per-product calculator
 *   PUT  /campaigns/:id                                     ONLY the changed fields, as RV web
 *
 * On the phone: results, redemptions, the discount ladder (read), both
 * calculators, and the limits, dates, audience and switches (edit). Every rupee
 * on screen is the server's. The server keeps the real guards (a falling
 * ladder, an open campaign with no cap) and its words are shown as they are.
 *
 * Stays on RV web: editing the tier ladders, assigning products to tiers, and
 * the invited-customer roster and import — long side-by-side tables and pasted
 * lists that need a keyboard and a wide screen to check before saving money rules.
 */
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type CampaignDetail, type CampaignReport } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import {
  CAMPAIGN_STATUS, campaignDraftOf, campaignPatch, cartValuesOf, isProductMode, type CampaignDraft, type CampaignPatch,
} from '../../src/lib/marketingOffers';
import { loaded } from '../../src/lib/queryState';
import { CAMPAIGNS_KEY, campaignKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DateField } from '../../src/ui/DateField';
import { DetailSkeleton, Empty, PagedList, Section, StatTile } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
      <T kind="body" style={{ flex: 1 }}>{label}</T>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.green }} accessibilityLabel={label} />
    </View>
  );
}

function Results({ report, allowlist }: { report: CampaignReport; allowlist: boolean }) {
  const tiles: [string, string | number][] = [
    ...(allowlist ? [['Invited', report.members.total], ['Signed in', report.members.claimed + report.members.redeemed]] as [string, number][] : []),
    ['Redeemed', report.redeemedCount],
    ['Given away', rupees(report.discountGivenRupees)],
  ];
  const m = report.money;
  return (
    <Section title="Results">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {tiles.map(([k, v]) => <View key={k} style={{ width: '48%' }}><StatTile label={k} value={v} icon="stats-chart-outline" /></View>)}
      </View>
      {report.remainingExposureRupees != null ? (
        <T kind="small">Still on the table if every remaining slot redeems the maximum: {rupees(report.remainingExposureRupees)}</T>
      ) : null}
      {m ? (
        <Card style={{ gap: 4 }}>
          <T kind="label">Actually paid for</T>
          <T kind="body">{m.paid.count} paid orders · revenue {rupees(m.paid.revenue)}</T>
          <T kind="body">Discount given {rupees(m.paid.discount)} · average order {rupees(Math.round(m.paid.avgOrderValue))}</T>
          <T kind="caption">
            {m.unpaid.count} not paid for{m.unpaid.count > 0 ? ` (${rupees(m.unpaid.discount)} committed, may still convert or be released)` : ''}
            {m.refunded.count > 0 ? ` · ${m.refunded.count} refunded (${rupees(m.refunded.discount)})` : ''}
          </T>
          <T kind="caption">“Redeemed” above counts every checkout that took a slot, paid or not.</T>
        </Card>
      ) : null}
    </Section>
  );
}

function Redemptions({ slug }: { slug: string }) {
  const q = useInfiniteQuery({
    queryKey: [...campaignKey(slug), 'redemptions'],
    queryFn: ({ pageParam }) => marketingApi.campaignRedemptions(slug, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <Section title="Redemptions">
      <T kind="caption">Every use of this campaign’s coupon, newest first. A row appears when the order is created — before payment — so check the payment before counting a sale.</T>
      <PagedList
        query={q}
        what="Redemptions"
        rowsOf={(p) => p.redemptions}
        empty={<Empty icon="receipt-outline" title="Nobody has redeemed this campaign yet" />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((r) => (
              <Card key={r._id} style={{ gap: 2 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <T kind="bodyBold">{r.user?.name || '—'}</T>
                  {r.order ? <Chip label={r.order.paymentStatus} tone={r.order.paymentStatus === 'paid' ? 'ok' : r.order.paymentStatus === 'refunded' ? 'warn' : r.order.paymentStatus === 'pending' || r.order.paymentStatus === 'expired' ? 'grey' : 'bad'} /> : null}
                </View>
                <T kind="caption">{r.user?.email || 'account removed'} · {formatWhen(r.createdAt)}</T>
                <T kind="small">
                  {r.order ? `Order …${r.order._id.slice(-8)} · total ${rupees(r.order.totalAmount)} · ` : ''}discount {rupees(r.discountAmount)}
                </T>
              </Card>
            ))}
          </View>
        )}
      />
    </Section>
  );
}

function Ladder({ c }: { c: CampaignDetail }) {
  if (isProductMode(c)) {
    return (
      <Section title="Product tiers">
        <Card style={{ gap: 6 }}>
          <T kind="caption">Each line earns the rate of the tier its product is in. Where a product matches several tiers the lowest rate wins, and anything already on offer is capped at 2%.</T>
          {(c.productTiers ?? []).map((t) => (
            <T key={t.code} kind="body">{t.label || t.code}: {t.percent}% off{t.isDefault ? ' · everything else' : ''}</T>
          ))}
          <T kind="caption">Changing the tiers or which products are in them is done on RV web.</T>
        </Card>
      </Section>
    );
  }
  return (
    <Section title="Discount tiers">
      <Card style={{ gap: 6 }}>
        <T kind="caption">
          {c.resolution === 'best'
            ? 'Best-for-customer: whichever tier gives the most is applied, so a customer’s saving never falls as their cart grows.'
            : 'Window: the first tier whose range contains the cart value wins. This can reduce a discount as a cart grows.'}
        </T>
        {c.tiers.length ? c.tiers.map((t) => (
          <T key={t.id} kind="body">
            {t.label ? `${t.label}: ` : ''}cart from {rupees(t.minCartValue)} → {t.percent}% off{t.maxDiscount != null ? ` (max ${rupees(t.maxDiscount)})` : ''}
          </T>
        )) : <T kind="small">No tiers yet.</T>}
        <T kind="caption">Changing the tiers is done on RV web.</T>
      </Card>
    </Section>
  );
}

function CartCalculator({ id }: { id: string }) {
  const [text, setText] = useState('25000, 50000, 100000, 150000, 200000, 300000, 500000');
  const run = useMutation({ mutationFn: () => marketingApi.simulateCampaign(id, cartValuesOf(text)) });
  return (
    <Section title="Calculator">
      <Card style={{ gap: spacing.sm }}>
        <T kind="caption">Uses the SAVED tiers. Type cart values in rupees, separated by commas.</T>
        <Field label="Cart values (₹)" value={text} onChangeText={setText} keyboardType="numbers-and-punctuation" />
        <Button label="Calculate" loading={run.isPending} disabled={!cartValuesOf(text).length} onPress={() => run.mutate()} />
        {run.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(run.error)}</T> : null}
        {run.data?.map((r) => (
          <T key={r.cartRupees} kind="body">Cart {rupees(r.cartRupees)} → saves {rupees(r.discountRupees)}{r.label ? ` (${r.label})` : ''}</T>
        ))}
      </Card>
    </Section>
  );
}

function ProductCalculator({ id }: { id: string }) {
  const [query, setQuery] = useState('');
  const [qty, setQty] = useState('1');
  const quantity = Math.min(999, Math.max(1, Number(qty) || 1));
  const run = useMutation({ mutationFn: () => marketingApi.simulateProducts(id, query, quantity) });
  const d = run.data;
  return (
    <Section title="Calculator">
      <Card style={{ gap: spacing.sm }}>
        <T kind="caption">Uses the SAVED tiers and product assignments.</T>
        <Field label="Product search" placeholder="e.g. profender" value={query} onChangeText={setQuery} autoCorrect={false} />
        <Field label="Quantity" value={qty} onChangeText={setQty} keyboardType="number-pad" />
        <Button label="Resolve" loading={run.isPending} disabled={!query.trim()} onPress={() => run.mutate()} />
        {run.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(run.error)}</T> : null}
        {d && d.unassignedCount > 0 ? (
          <T kind="small" style={{ color: colors.warn }}>{d.unassignedCount} of {d.matched} are in no tier and are taking the default rate.</T>
        ) : null}
        {d?.products.map((p) => (
          <View key={p.id} style={{ gap: 2 }}>
            <T kind="bodyBold">{p.name}</T>
            <T kind="small">
              {p.tierLabel ?? '—'}{p.unassigned ? ' (unassigned)' : ''} · {p.percent}%{p.onSaleCapped ? ' (capped, already on offer)' : ''} · saves {rupees(p.savesRupees)}
            </T>
          </View>
        ))}
        {d && d.orderCapRupees != null ? <T kind="caption">Per item. A single order is capped at {rupees(d.orderCapRupees)} across everything in it.</T> : null}
        {d?.truncated ? <T kind="caption">Showing the first matches only — narrow the search to see the rest.</T> : null}
      </Card>
    </Section>
  );
}

function Settings({ c }: { c: CampaignDetail }) {
  const qc = useQueryClient();
  const [typed, setTyped] = useState<CampaignDraft | null>(null);
  const draft = typed ?? campaignDraftOf(c);
  const set = (patch: Partial<CampaignDraft>) => setTyped({ ...draft, ...patch });
  const check = campaignPatch(c, draft);
  const errors = typed ? check.errors : {};
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (patch: CampaignPatch) => marketingApi.updateCampaign(c._id, patch),
    onSuccess: () => setTyped(null),
    onSettled: () => qc.invalidateQueries({ queryKey: CAMPAIGNS_KEY }),
  });
  const product = isProductMode(c);
  return (
    <>
      <Section title="Limits">
        <Card style={{ gap: spacing.md }}>
          <Field
            label="Most any single order can save (₹)" placeholder="No ceiling" value={draft.maxDiscountPerOrder}
            onChangeText={(maxDiscountPerOrder) => set({ maxDiscountPerOrder })} keyboardType="number-pad" error={errors.maxDiscountPerOrder}
          />
          <T kind="caption">{product ? 'Ceiling across the whole order, shared out across the discounted lines.' : 'Bounds an uncapped tier on a very large cart.'}</T>
          {!draft.maxDiscountPerOrder.trim() ? (
            <T kind="small" style={{ color: colors.warn }}>
              No ceiling set. The offer still discounts correctly, but the banner, the cart and the landing page show no “up to ₹X off” figure — they quote this number and nothing else.
            </T>
          ) : null}
          <Field
            label="Maximum redemptions" placeholder="No cap" value={draft.maxRedemptions}
            onChangeText={(maxRedemptions) => set({ maxRedemptions })} keyboardType="number-pad" error={errors.maxRedemptions}
          />
          <T kind="caption">The campaign closes itself when this is reached.{draft.audience === 'everyone' ? ' Required before an open campaign can go live.' : ''}</T>
        </Card>
      </Section>

      <Section title="Schedule & audience">
        <Card style={{ gap: spacing.md }}>
          <DateField label="Starts" value={draft.startsOn} onChange={(startsOn) => set({ startsOn })} error={errors.startsOn} />
          <T kind="caption">Opens at 00:00 IST on this date.</T>
          <DateField label="Ends" value={draft.endsOn} onChange={(endsOn) => set({ endsOn })} error={errors.endsOn} />
          <T kind="caption">Closes at 23:59 IST on this date. Required before the campaign can run.</T>
          <View style={{ gap: 4 }}>
            <T kind="small">Who qualifies</T>
            <Segmented value={draft.audience} onChange={(audience) => set({ audience })} options={[{ value: 'list', label: 'Invited only' }, { value: 'everyone', label: 'Everyone' }]} />
          </View>
          <Toggle label="Require a confirmed email address" value={draft.requireVerifiedEmail} onChange={(requireVerifiedEmail) => set({ requireVerifiedEmail })} />
          {!draft.requireVerifiedEmail ? (
            <T kind="small" style={{ color: colors.warn }}>
              With this off, anyone who guesses an invited customer’s address can register it and take the offer without ever opening that inbox. Leave it on unless you have a specific reason.
            </T>
          ) : null}
          <Toggle label="Only customers who activated it on the landing page" value={draft.requireActivation} onChange={(requireActivation) => set({ requireActivation })} />
          {draft.requireActivation ? (
            <T kind="small" style={{ color: colors.warn }}>
              The offer reaches only people who opened {c.landingPath || 'the landing page'} while signed in. Everyone else stops seeing it entirely — no badges, no ribbon, no discount at checkout. Redemptions already banked are not affected.
            </T>
          ) : null}
          <Toggle label="Allow karma points on top of this discount" value={draft.allowKarmaStacking} onChange={(allowKarmaStacking) => set({ allowKarmaStacking })} />
        </Card>
      </Section>

      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {typed && Object.keys(check.errors).length ? <T kind="small" style={{ color: colors.bad }}>Fix the marked fields to save.</T> : null}
      <ConfirmButton
        label="Save changes"
        question={`Save the changes to “${c.name}”? ${c.status === 'live' ? 'It is live: the change applies to the next cart.' : 'It is not live yet.'} Orders already placed are not changed.`}
        confirmLabel="Yes, save"
        disabled={!check.patch}
        loading={save.isPending}
        onConfirm={() => { if (check.patch) save.mutate(check.patch); }}
      />
      {typed ? <Button label="Discard changes" disabled={save.isPending} onPress={() => setTyped(null)} /> : null}
    </>
  );
}

export default function Campaign() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: campaignKey(slug), queryFn: () => marketingApi.campaign(slug), enabled: !!slug });
  const report = useQuery({ queryKey: [...campaignKey(slug), 'report'], queryFn: () => marketingApi.campaignReport(slug), enabled: !!slug });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: campaignKey(slug) }));
  const v = loaded(q);
  if (v.kind !== 'ready') {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Campaign' }} />
        {v.kind === 'loading' ? <DetailSkeleton /> : <ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} />}
      </Screen>
    );
  }
  const c = v.data;
  const st = CAMPAIGN_STATUS[c.status];
  const allowlist = c.audience === 'list';
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: c.name }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <Chip label={st.label} tone={st.tone} />
        <T kind="small">{allowlist ? 'Invited customers only' : 'Everyone'}{c.couponCode ? ` · code ${c.couponCode}` : ''}</T>
      </View>
      {q.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(q.error)} Showing what was loaded.</T> : null}
      {report.data ? <Results report={report.data} allowlist={allowlist} /> : null}
      {report.error && !report.data ? <T kind="small" style={{ color: colors.bad }}>Could not load the results: {errorMessage(report.error)}</T> : null}
      <Redemptions slug={slug} />
      <Ladder c={c} />
      {isProductMode(c) ? <ProductCalculator id={c._id} /> : <CartCalculator id={c._id} />}
      {/* Keyed on the saved version, so a save or refresh re-seeds the form from the server. */}
      <Settings key={JSON.stringify(campaignDraftOf(c))} c={c} />
      {allowlist ? <T kind="caption">The invited-customer list and its import are on RV web.</T> : null}
    </Screen>
  );
}
