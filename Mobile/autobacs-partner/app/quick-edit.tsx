/**
 * Price and stock of one product, from the product list. Price and reorder level
 * are saved first, then each changed count as its own stock change. If the second
 * part fails, Save again sends only what is left, and nothing is counted twice.
 */
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import type { Listing } from '../src/api/types';
import { MAIN } from '../src/features/godowns';
import { listingKey, refreshLists, storeListing } from '../src/features/listingCache';
import { quickPlan, type QuickForm } from '../src/features/quickEdit';
import { sessionQty } from '../src/features/stockSession';
import { GodownChips, hasGodowns, useGodowns } from '../src/features/StockPickers';
import { useStockSaved } from '../src/features/useStockSaved';
import { paiseToInput } from '../src/lib/money';
import { newKey } from '../src/lib/moveKey';
import { spacing } from '../src/theme';
import { Banner, Button, Card, ErrorState, Field, Loading, T } from '../src/ui';

export default function QuickEdit() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const q = useQuery({ queryKey: listingKey(id), queryFn: () => api.getListing(id), staleTime: 0 });
  const [first, setFirst] = useState<Listing | null>(null);
  // The form starts from the server's latest copy and stays mounted from then on.
  if (!first && q.data && q.isFetchedAfterMount) setFirst(q.data);
  if (first) return <Form listing={q.data ?? first} />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  return <Loading />;
}

const digits = (v: string) => v.replace(/\D/g, '').slice(0, 7);

function Form({ listing: l }: { listing: Listing }) {
  const qc = useQueryClient();
  const saved = useStockSaved();
  const godowns = useGodowns();
  const multi = hasGodowns(godowns.data);
  const [godown, setGodown] = useState(MAIN);
  const [form, setForm] = useState<QuickForm>(() => ({
    lowAt: l.stock.lowAt ? String(l.stock.lowAt) : '',
    price: l.costPaise ? paiseToInput(l.costPaise) : '',
    rows: (l.variants.length ? l.variants : [null]).map((v) => ({ variantId: v?.id ?? null, price: v?.costPaise ? paiseToInput(v.costPaise) : '', qty: '' })),
  }));
  const setRow = (variantId: string | null, patch: { price?: string; qty?: string }) =>
    setForm((f) => ({ ...f, rows: f.rows.map((r) => (r.variantId === variantId ? { ...r, ...patch } : r)) }));
  const have = (variantId: string | null) => sessionQty(l, variantId, godown, multi);
  // One key per count, kept while the same count is retried.
  const keys = useRef(new Map<string, string>());
  const done = useRef<Parameters<typeof saved>[0][]>([]);
  const keyFor = (name: string) => {
    const k = keys.current.get(name) ?? newKey();
    keys.current.set(name, k);
    return k;
  };
  const locked = l.status === 'submitted'; // with procurement: price waits, stock does not
  const plan = quickPlan(l, form, have);
  const dirty = plan.ok && (Object.keys(plan.fields).length > 0 || plan.counts.length > 0);

  const save = useMutation({
    mutationFn: async () => {
      if (!plan.ok) throw new Error(plan.error);
      if (Object.keys(plan.fields).length) {
        storeListing(qc, await api.updateListing(l.id, l.rev, plan.fields));
        void refreshLists(qc);
      }
      for (const c of plan.counts) {
        const name = `${c.variantId}:${godown}:${c.qty}`;
        const r = await api.moveStock(l.id, {
          type: 'count', qty: c.qty, key: keyFor(name),
          ...(c.variantId ? { variantId: c.variantId } : {}), ...(multi && godown !== MAIN ? { godown } : {}),
        });
        keys.current.delete(name); // confirmed: the same number later is a new count
        done.current.push(r);
      }
    },
    meta: { haptic: true },
    onSuccess: () => router.back(),
    // After the sheet has closed, so its reorder pop-up neither hides behind it nor gets closed with it.
    // Also after a failure: the counts saved before it are real.
    onSettled: (_d, error) => {
      const results = done.current.splice(0);
      if (results.length) setTimeout(() => results.forEach(saved), error ? 0 : 500);
    },
  });

  return (
    <KeyboardAwareScrollView bottomOffset={spacing.xl} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
      <T kind="h2">{l.title}</T>
      {locked ? <Banner tone="info">Procurement is checking this product, so its price cannot change now. You can still change the stock.</Banner> : null}
      <Card>
        <Field label="Your price (₹, before GST)" value={form.price} editable={!locked} keyboardType="decimal-pad" onChangeText={(price) => setForm((f) => ({ ...f, price }))}
          hint={l.status === 'live' ? 'Procurement checks a new price before the website changes.' : undefined} />
        <Field label="Tell me to reorder at" value={form.lowAt} editable={!locked} keyboardType="number-pad" placeholder="Leave empty for no reminder" onChangeText={(v) => setForm((f) => ({ ...f, lowAt: digits(v) }))} containerStyle={{ marginBottom: 0 }} />
      </Card>
      <Card style={{ gap: spacing.sm }}>
        <T kind="bodyBold">Stock</T>
        {l.serialTracked ? (
          <>
            <T kind="small">This product is counted by serial number.</T>
            <Button small variant="outline" label="Open its stock" style={{ alignSelf: 'flex-start' }} onPress={() => router.replace({ pathname: '/listing/[id]', params: { id: l.id } })} />
          </>
        ) : <GodownChips label="At" value={godown} onChange={(g) => { setGodown(g); setForm((f) => ({ ...f, rows: f.rows.map((r) => ({ ...r, qty: '' })) })); }} />}
        {form.rows.map((r) => {
          const v = l.variants.find((x) => x.id === r.variantId);
          if (l.serialTracked && !v) return null;
          return (
            <View key={r.variantId ?? 'one'} style={{ gap: 4 }}>
              {v ? <T kind="label">{v.name}</T> : null}
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                {!l.serialTracked ? <Field label="How many you have" value={r.qty} placeholder={String(have(r.variantId))} keyboardType="number-pad" onChangeText={(t) => setRow(r.variantId, { qty: digits(t) })} containerStyle={{ flex: 1, marginBottom: 0 }} /> : null}
                {v ? <Field label="Its own price (₹)" value={r.price} editable={!locked} placeholder={form.price} keyboardType="decimal-pad" onChangeText={(price) => setRow(r.variantId, { price })} containerStyle={{ flex: 1, marginBottom: 0 }} /> : null}
              </View>
            </View>
          );
        })}
      </Card>
      {!plan.ok ? <Banner tone="warn">{plan.error}</Banner> : null}
      {save.isError ? <Banner tone="error">{errorMessage(save.error)}</Banner> : null}
      <Button label="Save" icon="checkmark" loading={save.isPending} disabled={!dirty} onPress={() => save.mutate()} />
    </KeyboardAwareScrollView>
  );
}
