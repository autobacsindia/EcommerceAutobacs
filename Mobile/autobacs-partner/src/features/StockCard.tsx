/**
 * "Your stock": the supplier's own count for one product (or each variant),
 * with Received / Sold / Count and the last few changes.
 *
 * Supplier-side only — the count never changes what the website shows (the
 * In / Low / Out above does that). Not optimistic: the number changes when the
 * server confirms, and every change carries a key so a retry after a lost reply
 * is not counted twice.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, type Listing, type StockMove, type StockMoveInput } from '../api';
import { moveLabel } from '../lib/inventoryForm';
import { shortDate } from './enquiry';
import { dashboardKey, reorderKey, stockReportRoot, storeListing } from './listingCache';
import { colors, radius, spacing } from '../theme';
import { Banner, Button, Card, Chips, Field, T } from '../ui';

export const stockMovesKey = (listingId: string | null) => ['stock-moves', listingId ?? 'all'] as const;

const STATE: Record<Listing['stock']['state'], { label: string; color: string; bg: string }> = {
  untracked: { label: 'Not counted yet', color: colors.muted, bg: colors.page },
  ok: { label: 'In stock', color: colors.green, bg: colors.greenSoft },
  low: { label: 'Running low', color: colors.gold, bg: colors.goldSoft },
  out: { label: 'None left', color: colors.red, bg: colors.redSoft },
};

const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
type Kind = StockMoveInput['type'];
const KIND: Record<Kind, { title: string; button: string; qtyLabel: string }> = {
  in: { title: 'Stock received', button: 'Add to stock', qtyLabel: 'How many came in' },
  out: { title: 'Stock sold or gone', button: 'Take from stock', qtyLabel: 'How many went out' },
  count: { title: 'I counted', button: 'Save count', qtyLabel: 'How many you have now' },
};

export function StockCard({ listing }: { listing: Listing }) {
  const qc = useQueryClient();
  const hasVariants = listing.variants.length > 0;
  const [kind, setKind] = useState<Kind | null>(null);
  const [variantId, setVariantId] = useState<string>(listing.variants[0]?.id ?? '');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [outReason, setOutReason] = useState<'sold' | 'damaged'>('sold');
  const [key, setKey] = useState(newKey);
  const history = useQuery({ queryKey: [...stockMovesKey(listing.id), 'recent'], queryFn: () => api.listStockMoves({ listingId: listing.id, limit: 5 }) });

  const save = useMutation({
    mutationFn: (input: StockMoveInput) => api.moveStock(listing.id, input),
    meta: { haptic: true },
    onSuccess: (r) => {
      storeListing(qc, r.listing);
      void qc.invalidateQueries({ queryKey: ['stock-moves'] });
      void qc.invalidateQueries({ queryKey: dashboardKey });
      void qc.invalidateQueries({ queryKey: stockReportRoot });
      // Low / out filters may now include or drop this product.
      void qc.invalidateQueries({ queryKey: ['listings'] });
      void qc.invalidateQueries({ queryKey: reorderKey });
      setKind(null);
      setQty('');
      setNote('');
      setKey(newKey()); // next change is a new change
    },
  });

  const open = (k: Kind) => {
    save.reset();
    setKind(k);
    setQty('');
    setKey(newKey());
  };
  const n = Number(qty);
  const valid = /^\d{1,7}$/.test(qty) && (kind === 'count' || n > 0);
  const submit = () => {
    if (!kind || !valid) return;
    save.mutate({
      type: kind, qty: n, key, ...(note.trim() ? { note: note.trim() } : {}),
      ...(kind === 'out' ? { reason: outReason } : {}),
      ...(hasVariants ? { variantId } : {}),
    });
  };
  const st = STATE[listing.stock.state];

  return (
    <Card style={{ marginTop: spacing.md, gap: spacing.sm }}>
      <View style={styles.between}>
        <View style={{ flex: 1 }}>
          <T kind="bodyBold">Your stock</T>
          <T kind="caption">Only for you. It does not change the website.</T>
        </View>
        <View style={[styles.chip, { backgroundColor: st.bg }]}>
          <T kind="caption" style={{ color: st.color }}>{st.label}</T>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm }}>
        <T kind="display" style={{ fontSize: 34 }}>{listing.stock.tracked ? listing.stock.qty : '—'}</T>
        {listing.stock.lowAt > 0 ? <T kind="caption">warn at {listing.stock.lowAt}</T> : null}
      </View>
      {hasVariants ? (
        <View style={{ gap: 4 }}>
          {listing.variants.map((v) => (
            <View key={v.id} style={styles.between}>
              <T>{v.name}{v.sku ? <T kind="caption">  {v.sku}</T> : null}</T>
              <T kind="bodyBold">{v.qty}</T>
            </View>
          ))}
        </View>
      ) : null}

      {kind ? (
        <View style={styles.form}>
          <T kind="bodyBold">{KIND[kind].title}</T>
          {hasVariants ? <Chips scroll options={listing.variants.map((v) => ({ value: v.id, label: v.name }))} value={variantId} onChange={setVariantId} /> : null}
          {kind === 'out' ? <Chips options={[{ value: 'sold' as const, label: 'Sold' }, { value: 'damaged' as const, label: 'Damaged / lost' }]} value={outReason} onChange={setOutReason} /> : null}
          <Field label={KIND[kind].qtyLabel} value={qty} onChangeText={(v) => setQty(v.replace(/\D/g, '').slice(0, 7))} keyboardType="number-pad" autoFocus />
          <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={200} placeholder={kind === 'in' ? 'e.g. Invoice 1182 from Pune' : 'e.g. Counter sale'} containerStyle={{ marginBottom: spacing.sm }} />
          {save.isError ? <Banner tone="error">{errorMessage(save.error)}</Banner> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" variant="outline" style={{ flex: 1 }} onPress={() => setKind(null)} disabled={save.isPending} />
            <Button label={KIND[kind].button} style={{ flex: 1.4 }} onPress={submit} loading={save.isPending} disabled={!valid || save.isPending} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button small label="Received" icon="add" variant="outline" style={{ flex: 1 }} onPress={() => open('in')} />
          <Button small label="Sold" icon="remove" variant="outline" style={{ flex: 1 }} onPress={() => open('out')} />
          <Button small label="Count" icon="calculator-outline" variant="outline" style={{ flex: 1 }} onPress={() => open('count')} />
        </View>
      )}

      {history.data?.items.length ? (
        <View style={{ marginTop: spacing.xs, gap: 2 }}>
          {history.data.items.map((m) => <MoveRow key={m.id} m={m} />)}
          <Button small variant="ghost" label="All stock changes" onPress={() => router.push({ pathname: '/listing/[id]/stock', params: { id: listing.id } })} style={{ alignSelf: 'flex-start' }} />
        </View>
      ) : null}
    </Card>
  );
}

export function MoveRow({ m, showTitle = false }: { m: StockMove; showTitle?: boolean }) {
  return (
    <View style={[styles.between, { paddingVertical: 4 }]}>
      <View style={{ flex: 1 }}>
        {showTitle ? <T kind="small" numberOfLines={1}>{m.title}</T> : null}
        <T style={{ color: m.delta < 0 ? colors.red : m.delta > 0 ? colors.green : colors.ink }}>
          {moveLabel(m)}{m.variantName ? ` · ${m.variantName}` : ''}
        </T>
        {m.note ? <T kind="caption">{m.note}</T> : null}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <T kind="caption">{shortDate(m.at)}</T>
        <T kind="caption">left: {m.qtyAfter}</T>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  chip: { borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 },
  form: { gap: spacing.sm, backgroundColor: colors.page, borderRadius: radius.md, padding: spacing.md },
});
