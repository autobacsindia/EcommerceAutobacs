/**
 * Supplier partners (RV web: /team/partners) — procurement and the admin. The
 * web screen's five tabs: Supplier partners · Supplier products · Supplier
 * stock (read only) · Price reviews · Margin rules (read only here).
 *
 * Price reviews are the money step: a supplier changed their price on a live
 * product, and the WEBSITE price changes only when someone decides here. The
 * phone prints the server's figures (suggested price, margins, floor) and
 * works none out; the typed price goes to the server, which refuses a price
 * below the supplier's (BELOW_COST) or below the floor without a reason
 * (BELOW_FLOOR) — its message is shown. Each decision asks first, nothing
 * changes before the answer, and afterwards the lists are read again. A 409
 * (someone else decided) shows the server's words and re-reads.
 */
import { useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiError, errorMessage, partnersApi, type PartnerAccountStatus, type PartnerListingStatus, type PriceReview, type PriceReviewStatus,
} from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import {
  ACCOUNT_STATUS_LABEL, ACCOUNT_TABS, AVAILABILITY_LABEL, LISTING_STATUS_LABEL, LISTING_TABS, OVERRIDE_REASON_MIN, STOCK_LABEL,
  overrideFields, paiseText, pctText, typedPrice,
} from '../../src/lib/partners';
import { PARTNERS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Card, Chip, ErrorState, Field, Screen, Segmented, T, type Tone } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Empty, ListSkeleton, PagedList } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

type Tab = 'suppliers' | 'products' | 'stock' | 'prices' | 'margins';
const first = null as string | null;

function Accounts() {
  const [status, setStatus] = useState<PartnerAccountStatus>('in_review');
  const query = useInfiniteQuery({
    queryKey: [...PARTNERS_KEY, 'accounts', status],
    queryFn: ({ pageParam }) => partnersApi.accounts(status, pageParam),
    initialPageParam: first,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <>
      <Segmented value={status} onChange={setStatus} options={ACCOUNT_TABS} />
      <PagedList
        query={query}
        what="Supplier partners"
        rowsOf={(p) => p.items}
        empty={<Empty icon="people-outline" title={status === 'in_review' ? 'No supplier is waiting' : 'Nothing here'} />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((a) => (
              <Pressable key={a.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/partners/account/[id]', params: { id: a.id } })}>
                <Card style={{ gap: 4 }}>
                  <T kind="bodyBold">{a.companyName}</T>
                  <T kind="caption">{[a.contactName, a.city, a.phone].filter(Boolean).join(' · ')}</T>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    <Chip label={ACCOUNT_STATUS_LABEL[a.status] ?? a.status} tone={a.status === 'approved' ? 'ok' : a.status === 'in_review' ? 'warn' : 'grey'} />
                    {a.mustChangePassword ? <Chip label="Temporary password" tone="grey" /> : null}
                  </View>
                  {a.submittedAt ? <T kind="caption">Sent {formatWhen(a.submittedAt)}</T> : null}
                </Card>
              </Pressable>
            ))}
          </View>
        )}
      />
    </>
  );
}

function Listings() {
  const [status, setStatus] = useState<PartnerListingStatus>('submitted');
  const query = useInfiniteQuery({
    queryKey: [...PARTNERS_KEY, 'listings', status],
    queryFn: ({ pageParam }) => partnersApi.listings(status, pageParam),
    initialPageParam: first,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <>
      <Segmented value={status} onChange={setStatus} options={LISTING_TABS} />
      <PagedList
        query={query}
        what="Supplier products"
        rowsOf={(p) => p.items}
        empty={<Empty icon="cube-outline" title={status === 'submitted' ? 'No product is waiting' : 'Nothing here'} />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((l) => (
              <Pressable key={l.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/partners/listing/[id]', params: { id: l.id } })}>
                <Card style={{ gap: 4 }}>
                  <T kind="bodyBold">{l.title}</T>
                  <T kind="caption">{[l.companyName, l.brand, l.partNumber].filter(Boolean).join(' · ')}</T>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    <Chip label={LISTING_STATUS_LABEL[l.status] ?? l.status} tone={l.status === 'live' ? 'ok' : l.status === 'submitted' ? 'warn' : 'grey'} />
                    <Chip label={`Supplier price ${paiseText(l.costPaise)} + ${l.gstPct}% GST`} tone="grey" />
                    <Chip label={AVAILABILITY_LABEL[l.availability] ?? l.availability} tone={l.availability === 'out' ? 'bad' : 'grey'} />
                    {l.editedSinceLive ? <Chip label="Edited since live" tone="warn" /> : null}
                  </View>
                </Card>
              </Pressable>
            ))}
          </View>
        )}
      />
    </>
  );
}

type StockFilter = 'all' | 'low' | 'out' | 'ok';
const STOCK_FILTERS: { value: StockFilter; label: string }[] = [
  { value: 'all', label: 'All counted' }, { value: 'low', label: 'Running low' }, { value: 'out', label: 'Out' }, { value: 'ok', label: 'In stock' },
];
const STOCK_TONE: Record<string, Tone> = { ok: 'ok', low: 'warn', out: 'bad', untracked: 'grey' };

function Stock() {
  const [filter, setFilter] = useState<StockFilter>('all');
  const query = useInfiniteQuery({
    queryKey: [...PARTNERS_KEY, 'stock', filter],
    queryFn: ({ pageParam }) => partnersApi.stock(filter === 'all' ? '' : filter, pageParam),
    initialPageParam: first,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <>
      <T kind="caption">What each supplier says they hold, from their app. Read only — it never changes our website’s in / low / out stock.</T>
      <Segmented value={filter} onChange={setFilter} options={STOCK_FILTERS} />
      <PagedList
        query={query}
        what="Supplier stock"
        rowsOf={(p) => p.items}
        empty={<Empty icon="file-tray-outline" title="No supplier products here" hint="Only products a supplier counts in their app show up." />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((r) => (
              <Pressable key={r.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/partners/listing/[id]', params: { id: r.id } })}>
                <Card style={{ gap: 4 }}>
                  <T kind="bodyBold">{r.title}</T>
                  <T kind="caption">{[r.companyName, r.brand, r.sku || r.partNumber].filter(Boolean).join(' · ')}</T>
                  {r.variants.length ? <T kind="caption">{r.variants.map((v) => `${v.name}: ${v.qty}`).join(' · ')}</T> : null}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    <Chip label={`${r.stock.qty} · ${STOCK_LABEL[r.stock.state] ?? r.stock.state}`} tone={STOCK_TONE[r.stock.state] ?? 'grey'} />
                    {!r.productId ? <Chip label="Not on our website" tone="grey" /> : null}
                  </View>
                  <T kind="caption">Changed {formatWhen(r.updatedAt)}</T>
                </Card>
              </Pressable>
            ))}
          </View>
        )}
      />
    </>
  );
}

function ReviewHead({ r }: { r: PriceReview }) {
  return (
    <View style={{ gap: 2 }}>
      <T kind="bodyBold">{r.productName || r.listingTitle}</T>
      <T kind="small">{r.companyName}: {paiseText(r.oldCostPaise)} → {paiseText(r.newCostPaise)} (without GST, {r.gstPct}% GST)</T>
      <T kind="caption">{formatWhen(r.createdAt)}</T>
    </View>
  );
}

function Decide({ r }: { r: PriceReview }) {
  const qc = useQueryClient();
  // Starts from the SERVER's suggested price; the phone works none out.
  const [text, setText] = useState(String(r.suggestedPrice));
  const [allow, setAllow] = useState(false);
  const [reason, setReason] = useState('');
  const price = typedPrice(text);
  const reasonOk = !allow || reason.trim().length >= OVERRIDE_REASON_MIN;
  // Whatever the answer, read the lists (and the tab counts) again: a 409 means someone else decided.
  const reread = () => void qc.invalidateQueries({ queryKey: PARTNERS_KEY });
  // A 422 is the server refusing this price (the card stays, with its words). Anything else —
  // a 409 above all — means the review moved on: say so in a toast (this card is about to go) and re-read.
  const refused = (e: unknown) => {
    if (e instanceof ApiError && (e.status === 422 || e.status === 400)) return;
    showToast({ text: errorMessage(e), tone: 'bad', icon: 'alert-circle-outline' });
    reread();
  };
  const apply = useMutation({
    meta: { haptic: true },
    mutationFn: (p: number) => partnersApi.applyPrice(r.id, { price: p, ...overrideFields(allow, reason) }),
    onSuccess: (done) => {
      showToast({ text: `Website price is now ${rupees(done.decidedPrice)}.`, tone: 'ok', icon: 'checkmark-circle-outline' });
      reread();
    },
    onError: refused,
  });
  const keep = useMutation({
    meta: { haptic: true },
    mutationFn: () => partnersApi.keepPrice(r.id, overrideFields(allow, reason)),
    onSuccess: (done) => {
      showToast({ text: `Price kept at ${rupees(done.decidedPrice)}.`, tone: 'ok', icon: 'checkmark-circle-outline' });
      reread();
    },
    onError: refused,
  });
  const err = apply.error || keep.error;
  // The server said the price is under the lowest margin: offer the web's "allow it" tick + reason.
  const floorRefused = err instanceof ApiError && err.code === 'BELOW_FLOOR';
  const busy = apply.isPending || keep.isPending;
  return (
    <Card style={{ gap: spacing.sm }}>
      <ReviewHead r={r} />
      {r.currentPrice != null ? (
        <T kind="small">
          Website price now {rupees(r.currentPrice)}
          {r.currentMarginBp != null ? ` — margin at the new supplier price ${pctText(r.currentMarginBp)}` : ''}.
        </T>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Chip label={`Suggested ${rupees(r.suggestedPrice)} (${pctText(r.marginBp)} margin)`} tone="info" />
        {r.floorBp != null ? <Chip label={`Lowest margin ${pctText(r.floorBp)}`} tone="grey" /> : null}
        {r.currentBelowCost ? <Chip label="Now below the supplier’s price" tone="bad" /> : r.currentBelowFloor ? <Chip label="Now below the lowest margin" tone="warn" /> : null}
      </View>
      <Field
        label="New website price (₹, with GST, whole rupees)"
        value={text}
        onChangeText={(v) => { setText(v); apply.reset(); keep.reset(); }}
        keyboardType="number-pad"
        error={text.trim() && price === null ? 'Whole rupees only, e.g. 3035' : undefined}
      />
      {floorRefused || allow || r.currentBelowFloor ? (
        <View style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Switch value={allow} onValueChange={setAllow} accessibilityLabel="Allow a price below the lowest margin" />
            <T kind="small" style={{ flex: 1 }}>Allow a price below the lowest margin</T>
          </View>
          {allow ? (
            <Field label="Why? (the server keeps this)" value={reason} onChangeText={setReason} maxLength={300}
              error={reason.trim() && !reasonOk ? 'A few more words' : undefined} />
          ) : null}
        </View>
      ) : null}
      {err ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(err)}</T> : null}
      <ConfirmButton
        label={price !== null ? `Set website price to ${rupees(price)}` : 'Set website price'}
        variant="primary"
        disabled={price === null || !reasonOk || busy}
        loading={apply.isPending}
        question={`Change the price of “${r.productName || r.listingTitle}” on the website to ${price !== null ? rupees(price) : '…'}${r.currentPrice != null ? ` (now ${rupees(r.currentPrice)})` : ''}? Customers see the new price straight away. The server checks it first.`}
        confirmLabel="Yes, change the price"
        onConfirm={() => { if (price !== null) apply.mutate(price); }}
      />
      <ConfirmButton
        label="Keep the current price"
        disabled={r.currentBelowCost === true || !reasonOk || busy}
        loading={keep.isPending}
        question={`Keep the website price${r.currentPrice != null ? ` at ${rupees(r.currentPrice)}` : ''} even though the supplier now charges ${paiseText(r.newCostPaise)}?`}
        confirmLabel="Yes, keep it"
        onConfirm={() => keep.mutate()}
      />
      {r.currentBelowCost ? <T kind="caption">The new supplier price is above our website price — it must change.</T> : null}
    </Card>
  );
}

const REVIEW_TABS: { value: PriceReviewStatus; label: string }[] = [
  { value: 'pending', label: 'To decide' }, { value: 'applied', label: 'Price changed' }, { value: 'kept', label: 'Price kept' },
];

function PriceReviews() {
  const [status, setStatus] = useState<PriceReviewStatus>('pending');
  const query = useInfiniteQuery({
    queryKey: [...PARTNERS_KEY, 'price-reviews', status],
    queryFn: ({ pageParam }) => partnersApi.priceReviews(status, pageParam),
    initialPageParam: first,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <>
      <T kind="caption">The website price never changes by itself when a supplier changes theirs. Decide here.</T>
      <Segmented value={status} onChange={setStatus} options={REVIEW_TABS} />
      <PagedList
        query={query}
        what="Price reviews"
        rowsOf={(p) => p.items}
        empty={<Empty title={status === 'pending' ? 'No supplier price changes to decide' : 'Nothing here yet'} />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((r) => (status === 'pending' ? <Decide key={r.id} r={r} /> : (
              <Card key={r.id} style={{ gap: 4 }}>
                <ReviewHead r={r} />
                <T kind="small">
                  {r.status === 'applied' ? `Website price set to ${rupees(r.decidedPrice)}` : `Kept at ${rupees(r.decidedPrice)}`} by {r.decidedByName || '—'} · {formatWhen(r.decidedAt)}
                </T>
                {r.note ? <T kind="caption">{r.note}</T> : null}
              </Card>
            )))}
          </View>
        )}
      />
    </>
  );
}

function Margins() {
  const rules = useQuery({ queryKey: [...PARTNERS_KEY, 'margin-rules'], queryFn: () => partnersApi.marginRules() });
  if (rules.isPending) return <ListSkeleton rows={3} />;
  if (rules.error || !rules.data) return <ErrorState message={errorMessage(rules.error)} onRetry={() => void rules.refetch()} />;
  const d = rules.data.default ?? rules.data.builtIn;
  return (
    <>
      <T kind="caption">Margin = our profit ÷ the selling price without GST. A price below the lowest margin needs a reason; below the supplier’s price is never allowed.</T>
      <Card style={{ gap: 4 }}>
        <T kind="bodyBold">Default (every category without its own rule)</T>
        <T kind="small">Aim for {pctText(d.targetBp)} · lowest {pctText(d.floorBp)}</T>
      </Card>
      {rules.data.categories.map((c) => (
        <Card key={c.key} style={{ gap: 4 }}>
          <T kind="bodyBold">{c.categoryName}</T>
          <T kind="small">Aim for {pctText(c.targetBp)} · lowest {pctText(c.floorBp)}</T>
          {c.updatedByName ? <T kind="caption">Set by {c.updatedByName} · {formatWhen(c.updatedAt)}</T> : null}
        </Card>
      ))}
      {rules.data.categories.length === 0 ? <T kind="caption">No category rules — every category uses the default.</T> : null}
      <T kind="caption">Changing a rule is on RV web.</T>
    </>
  );
}

export default function Partners() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('suppliers');
  const counts = useQuery({ queryKey: [...PARTNERS_KEY, 'counts'], queryFn: () => partnersApi.counts(), refetchInterval: 60_000 });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: PARTNERS_KEY }));
  const n = (v: number | undefined) => (v ? ` ${v}` : '');
  const tabs: { value: Tab; label: string }[] = [
    { value: 'suppliers', label: `Suppliers${n(counts.data?.accounts)}` },
    { value: 'products', label: `Products${n(counts.data?.listings)}` },
    { value: 'stock', label: 'Stock' },
    { value: 'prices', label: `Prices${n(counts.data?.priceReviews)}` },
    { value: 'margins', label: 'Margins' },
  ];
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Supplier partners' }} />
      <Segmented value={tab} onChange={setTab} options={tabs} />
      {tab === 'suppliers' ? <Accounts /> : null}
      {tab === 'products' ? <Listings /> : null}
      {tab === 'stock' ? <Stock /> : null}
      {tab === 'prices' ? <PriceReviews /> : null}
      {tab === 'margins' ? <Margins /> : null}
    </Screen>
  );
}
