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
import { View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, type Listing, type StockMove, type StockMoveInput } from '../api';
import { moveLabel } from '../lib/inventoryForm';
import { newKey } from '../lib/moveKey';
import { useStockSaved } from './useStockSaved';
import { shortDate } from './enquiry';
import { serialsRoot, storeListing } from './listingCache';
import { unitsParam } from './labels';
import { godownLabel, heldAt, MAIN, openGodowns, SERIALS_PER_MOVE, stockLines } from './godowns';
import { GodownChips, hasGodowns, SerialList, useGodowns } from './StockPickers';
import { colors, radius, spacing, themed } from '../theme';
import { Banner, Button, Card, Chips, Field, T } from '../ui';
import { useFeature } from '../featureFlags';

export const stockMovesKey = (listingId: string | null) => ['stock-moves', listingId ?? 'all'] as const;

const STATE: Record<Listing['stock']['state'], { label: string; color: string; bg: string }> = {
  untracked: { label: 'Not counted yet', get color() { return colors.muted; }, get bg() { return colors.page; } },
  ok: { label: 'In stock', get color() { return colors.green; }, get bg() { return colors.greenSoft; } },
  low: { label: 'Running low', get color() { return colors.gold; }, get bg() { return colors.goldSoft; } },
  out: { label: 'None left', get color() { return colors.red; }, get bg() { return colors.redSoft; } },
};

type Kind = StockMoveInput['type'];
const KIND: Record<Kind, { title: string; button: string; qtyLabel: string; serialLabel: string }> = {
  in: { title: 'Stock received', button: 'Add to stock', qtyLabel: 'How many came in', serialLabel: 'Serial number of each unit' },
  out: { title: 'Stock sold or gone', button: 'Take from stock', qtyLabel: 'How many went out', serialLabel: 'Serial numbers going out' },
  count: { title: 'I counted', button: 'Save count', qtyLabel: 'How many you have now', serialLabel: 'Every serial on the shelf' },
  transfer: { title: 'Move to another godown', button: 'Move stock', qtyLabel: 'How many to move', serialLabel: 'Serial numbers to move' },
};

export function StockCard({ listing }: { listing: Listing }) {
  const serialsOn = useFeature('serials');
  const labelsOn = useFeature('labels');
  const qc = useQueryClient();
  const saved = useStockSaved();
  const hasVariants = listing.variants.length > 0;
  const serial = listing.serialTracked;
  const godowns = useGodowns();
  const multi = hasGodowns(godowns.data);
  const [kind, setKind] = useState<Kind | null>(null);
  const [variantId, setVariantId] = useState<string>(listing.variants[0]?.id ?? '');
  const [godown, setGodown] = useState(MAIN);
  const [toGodown, setToGodown] = useState('');
  const [qty, setQty] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [outReason, setOutReason] = useState<'sold' | 'damaged'>('sold');
  const [inReason, setInReason] = useState<'received' | 'returned'>('received');
  const [key, setKey] = useState(newKey);
  // Units that arrive without serial numbers: the server gives each one a code.
  const [makeCodes, setMakeCodes] = useState(false);
  const [made, setMade] = useState<StockMove | null>(null);
  const history = useQuery({ queryKey: [...stockMovesKey(listing.id), 'recent'], queryFn: () => api.listStockMoves({ listingId: listing.id, limit: 5 }) });
  // Serials in stock, to tap instead of typing when they leave or move.
  const inStock = useQuery({
    queryKey: [...serialsRoot, listing.id, 'in_stock'],
    queryFn: () => api.listSerials(listing.id, { status: 'in_stock', limit: 100 }),
    enabled: serial && (kind === 'out' || kind === 'transfer' || kind === 'count'),
  });

  const save = useMutation({
    mutationFn: (input: StockMoveInput) => api.moveStock(listing.id, input),
    meta: { haptic: true },
    onSuccess: (r) => {
      saved(r);
      setMade(r.move.reason === 'received' && r.move.serials.length ? r.move : null);
      setKind(null);
      setQty('');
      setPicked([]);
      setNote('');
      setKey(newKey()); // next change is a new change
    },
  });
  const tracking = useMutation({
    mutationFn: (on: boolean) => api.setSerialTracking(listing.id, on),
    onSuccess: (l) => storeListing(qc, l),
  });

  const open = (k: Kind) => {
    save.reset();
    setMade(null);
    setKind(k);
    setQty('');
    setPicked([]);
    setKey(newKey());
    const others = openGodowns(godowns.data).filter((g) => g.id !== godown);
    setToGodown(others[0]?.id ?? '');
  };
  const vid = hasVariants ? variantId : null;
  const making = serial && makeCodes && kind === 'in' && inReason === 'received';
  const bySerial = serial && !making;
  const n = bySerial ? picked.length : Number(qty);
  const valid = bySerial
    ? (kind === 'count' || picked.length > 0)
    : /^\d{1,7}$/.test(qty) && (kind === 'count' || n > 0) && (!making || n <= SERIALS_PER_MOVE);
  const transferOk = kind !== 'transfer' || (toGodown && toGodown !== godown);
  const submit = () => {
    if (!kind || !valid || !transferOk) return;
    save.mutate({
      type: kind, key, ...(bySerial ? { serials: picked } : making ? { qty: n, makeCodes: true } : { qty: n }), ...(note.trim() ? { note: note.trim() } : {}),
      ...(kind === 'out' ? { reason: outReason } : kind === 'in' ? { reason: inReason } : {}),
      ...(hasVariants ? { variantId } : {}),
      ...(godown !== MAIN ? { godown } : {}),
      ...(kind === 'transfer' ? { toGodown } : {}),
    });
  };
  const st = STATE[listing.stock.state];
  const lines = stockLines(listing, godowns.data);
  const holding = [...new Set(listing.godownStock.map((g) => g.godownId))];
  const pick = (inStock.data?.items ?? []).filter((u) => u.godownId === godown && (u.variantId ?? null) === (vid ?? null));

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
        {serial ? <T kind="caption">· by serial number</T> : null}
      </View>
      {hasVariants && !multi ? (
        <View style={{ gap: 4 }}>
          {listing.variants.map((v) => (
            <View key={v.id} style={styles.between}>
              <T>{v.name}{v.sku ? <T kind="caption">  {v.sku}</T> : null}</T>
              <T kind="bodyBold">{v.qty}</T>
            </View>
          ))}
        </View>
      ) : null}
      {multi && lines.length ? (
        <View style={{ gap: 4 }}>
          {lines.map((g) => (
            <View key={`${g.godownId}:${g.variantId ?? ''}`} style={styles.between}>
              <T style={{ flex: 1 }} numberOfLines={1}>{g.label}</T>
              <T kind="bodyBold">{g.qty}</T>
            </View>
          ))}
        </View>
      ) : null}

      {kind ? (
        <View style={styles.form}>
          <T kind="bodyBold">{KIND[kind].title}</T>
          {hasVariants ? <Chips scroll options={listing.variants.map((v) => ({ value: v.id, label: v.name }))} value={variantId} onChange={(v) => { setVariantId(v); setPicked([]); }} /> : null}
          <GodownChips label={kind === 'transfer' ? 'From' : kind === 'in' ? 'Into' : 'At'} value={godown}
            include={kind === 'out' || kind === 'transfer' ? holding : []}
            onChange={(g) => { setGodown(g); setPicked([]); if (g === toGodown) setToGodown(''); }} />
          {kind === 'transfer' ? <GodownChips label="To" value={toGodown} exclude={godown} onChange={setToGodown} /> : null}
          {kind === 'out' ? <Chips options={[{ value: 'sold' as const, label: 'Sold' }, { value: 'damaged' as const, label: 'Damaged / lost' }]} value={outReason} onChange={setOutReason} /> : null}
          {kind === 'in' ? <Chips options={[{ value: 'received' as const, label: 'New stock' }, { value: 'returned' as const, label: 'Returned to you' }]} value={inReason} onChange={setInReason} /> : null}
          {serial && kind === 'in' && inReason === 'received' ? (
            <Chips options={[{ value: 'have' as const, label: 'They have serials' }, { value: 'make' as const, label: 'Make new codes' }]}
              value={makeCodes ? 'make' : 'have'} onChange={(v) => setMakeCodes(v === 'make')} />
          ) : null}
          {making ? <T kind="caption">Each unit gets its own code. Print the QR labels after saving.</T> : null}
          {bySerial ? (
            <SerialList label={KIND[kind].serialLabel} value={picked} onChange={setPicked} pick={kind === 'in' ? [] : pick}
              hint={kind === 'count' ? 'Serials you do not list are marked missing at this godown.' : undefined} />
          ) : (
            <Field label={KIND[kind].qtyLabel} value={qty} onChangeText={(v) => setQty(v.replace(/\D/g, '').slice(0, 7))} keyboardType="number-pad" autoFocus />
          )}
          {multi && kind !== 'in' && !serial ? <T kind="caption">{heldAt(listing, vid, godown)} here now</T> : null}
          <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={200} placeholder={kind === 'in' ? 'e.g. Invoice 1182 from Pune' : kind === 'transfer' ? 'e.g. For the Saturday sale' : 'e.g. Counter sale'} containerStyle={{ marginBottom: spacing.sm }} />
          {save.isError ? <Banner tone="error">{errorMessage(save.error)}</Banner> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" variant="outline" style={{ flex: 1 }} onPress={() => setKind(null)} disabled={save.isPending} />
            <Button label={KIND[kind].button} style={{ flex: 1.4 }} onPress={submit} loading={save.isPending} disabled={!valid || !transferOk || save.isPending} />
          </View>
        </View>
      ) : (
        // Grow from each label's own width (not equal thirds), so "Received" is never cut to "Recei…".
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button small label="Received" icon="add" variant="outline" style={{ flexGrow: 1 }} onPress={() => open('in')} />
          <Button small label="Sold" icon="remove" variant="outline" style={{ flexGrow: 1 }} onPress={() => open('out')} />
          <Button small label="Count" icon="calculator-outline" variant="outline" style={{ flexGrow: 1 }} onPress={() => open('count')} />
          {multi && listing.stock.qty > 0 ? <Button small label="Move" icon="swap-horizontal" variant="outline" style={{ flexGrow: 1 }} onPress={() => open('transfer')} /> : null}
        </View>
      )}

      {made && labelsOn ? (
        <Button small variant="outline" icon="qr-code-outline" label={`Print QR labels for these ${made.serials.length}`}
          onPress={() => router.push({ pathname: '/labels', params: { units: unitsParam({ moveId: made.id }), count: String(made.serials.length) } })} />
      ) : null}
      {!kind ? (
        serial ? (
          <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
            {serialsOn ? <Button small variant="ghost" icon="list-outline" label="Serial numbers" onPress={() => router.push({ pathname: '/listing/[id]/serials', params: { id: listing.id } })} /> : null}
            {listing.stock.qty === 0 ? <Button small variant="ghost" label="Stop using serial numbers" loading={tracking.isPending} onPress={() => tracking.mutate(false)} /> : null}
          </View>
        ) : listing.stock.qty === 0 ? (
          <Button small variant="ghost" icon="pricetags-outline" label="Track serial numbers (for warranty items)" loading={tracking.isPending}
            onPress={() => tracking.mutate(true)} style={{ alignSelf: 'flex-start' }} />
        ) : null
      ) : null}
      {tracking.isError ? <Banner tone="error">{errorMessage(tracking.error)}</Banner> : null}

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
  const godowns = useGodowns().data;
  const where = m.reason === 'transfer'
    ? ` · ${godownLabel(godowns, m.godownId)} → ${godownLabel(godowns, m.toGodownId)}`
    : hasGodowns(godowns) && m.godownId ? ` · ${godownLabel(godowns, m.godownId)}` : '';
  return (
    <View style={[styles.between, { paddingVertical: 4 }]}>
      <View style={{ flex: 1 }}>
        {showTitle ? <T kind="small" numberOfLines={1}>{m.title}</T> : null}
        <T style={{ color: m.delta < 0 ? colors.red : m.delta > 0 ? colors.green : colors.ink }}>
          {moveLabel(m)}{m.variantName ? ` · ${m.variantName}` : ''}{where}
        </T>
        {m.serials?.length ? <T kind="caption" numberOfLines={1}>{m.serials.join(', ')}</T> : null}
        {m.note ? <T kind="caption">{m.note}</T> : null}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <T kind="caption">{shortDate(m.at)}</T>
        <T kind="caption">left: {m.qtyAfter}</T>
      </View>
    </View>
  );
}

const styles = themed(() => ({
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  chip: { borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 },
  form: { gap: spacing.sm, backgroundColor: colors.page, borderRadius: radius.md, padding: spacing.md },
}));
