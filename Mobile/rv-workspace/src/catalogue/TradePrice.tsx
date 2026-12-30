/**
 * The Carkart (wholesale) trade price of a product, or of each of its models,
 * with lower prices for bigger quantities (RV web TradePricePanel). The admin
 * only: the marketing team opens the same product and sees nothing here. Saved
 * on its own. The server checks every price; the phone sends them as typed.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminSiteApi, errorMessage, type CatalogueProduct } from '../api';
import { EMPTY_TRADE, MAX_BREAKS, PRODUCT_ROW, sameTrade, tradeBody, tradeChanges, tradeRows, type TradeRow, type TradeRows } from '../lib/adminSite';
import { StaleError } from '../lib/catalogueForms';
import { rupees } from '../lib/format';
import { loaded } from '../lib/queryState';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Section } from '../ui/kit';
import { useBase } from '../ui/useBase';
import { tradePriceKey } from '../work/keys';

function Row({ row, name, busy, onChange }: { row: TradeRow; name: string; busy: boolean; onChange: (r: TradeRow) => void }) {
  const setBreak = (i: number, patch: Partial<TradeRow['breaks'][number]>) => onChange({ ...row, breaks: row.breaks.map((b, n) => (n === i ? { ...b, ...patch } : b)) });
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label="Trade price ₹" placeholder="Ask for price" value={row.price} onChangeText={(price) => onChange({ ...row, price })} keyboardType="decimal-pad" editable={!busy} accessibilityLabel={`Trade price for ${name}`} />
      {row.breaks.map((b, i) => (
        <View key={i} style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 1 }}><Field label="This many or more" value={b.qty} onChangeText={(qty) => setBreak(i, { qty })} keyboardType="number-pad" editable={!busy} accessibilityLabel={`Quantity ${i + 1} for ${name}`} /></View>
            <View style={{ flex: 1 }}><Field label="Price each ₹" value={b.price} onChangeText={(price) => setBreak(i, { price })} keyboardType="decimal-pad" editable={!busy} accessibilityLabel={`Quantity price ${i + 1} for ${name}`} /></View>
          </View>
          <Button label="Remove this quantity" variant="ghost" disabled={busy} onPress={() => onChange({ ...row, breaks: row.breaks.filter((_, n) => n !== i) })} />
        </View>
      ))}
      {row.breaks.length < MAX_BREAKS ? <Button label="Add a quantity price" icon="add" disabled={busy} onPress={() => onChange({ ...row, breaks: [...row.breaks, { qty: '', price: '' }] })} /> : null}
    </View>
  );
}

export function TradePriceCard({ product }: { product: CatalogueProduct }) {
  const qc = useQueryClient();
  const id = product._id;
  const key = tradePriceKey(id);
  const query = useQuery({ queryKey: key, queryFn: () => adminSiteApi.tradePrice(id) });
  const state = loaded(query);
  const [typed, setTyped] = useState<TradeRows | null>(null);
  const saved = useBase(state.kind === 'ready' ? state.data : null, typed !== null);
  const rows = typed ?? (saved ? tradeRows(saved) : {});
  const models = product.productType === 'variable'
    ? (product.variants ?? []).flatMap((v) => (v._id ? [{ id: v._id, label: v.label, price: v.price }] : [])) : null;
  const changes = saved ? tradeChanges(rows, saved, models) : [];

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      if (!saved) throw new Error('The trade price has not loaded yet.');
      const now = await adminSiteApi.tradePrice(id);
      // Already as typed: an earlier save arrived although its answer was lost.
      if (!tradeChanges(rows, now, models).length) return now;
      if (!sameTrade(now, saved)) throw new StaleError();
      return adminSiteApi.setTradePrice(id, tradeBody(rows, models?.map((m) => m.id) ?? null));
    },
    onSuccess: (t) => { qc.setQueryData(key, t); setTyped(null); },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  const busy = save.isPending;
  const change = (k: string, r: TradeRow) => { save.reset(); setTyped({ ...rows, [k]: r }); };

  return (
    <Section title="Carkart trade price">
      <T kind="caption">Only Carkart buyers in the Partner app see this. It never shows on the website. Leave it empty and buyers see “Ask for price”. Saved on its own, not with the product.</T>
      {state.kind === 'loading' ? <T kind="small">Loading…</T> : null}
      {state.kind === 'failed' ? <><T kind="small" style={{ color: colors.bad }}>{errorMessage(state.error)}</T><Button label="Try again" onPress={() => void query.refetch()} /></> : null}
      {saved ? (
        <>
          {!models ? <Row row={rows[PRODUCT_ROW] ?? EMPTY_TRADE} name="this product" busy={busy} onChange={(r) => change(PRODUCT_ROW, r)} /> : null}
          {models && !models.length ? <T kind="small">Save the product first, then set a trade price on each model.</T> : null}
          {(models ?? []).map((m) => (
            <View key={m.id} style={{ gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm }}>
              <T kind="bodyBold">{m.label}</T>
              <T kind="caption">Website: {m.price > 0 ? rupees(m.price) : 'no price'}</T>
              <Row row={rows[m.id] ?? EMPTY_TRADE} name={m.label} busy={busy} onChange={(r) => change(m.id, r)} />
            </View>
          ))}
          {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
          {save.error instanceof StaleError ? <Button label="Show the latest" onPress={() => { save.reset(); setTyped(null); }} /> : null}
          {save.isSuccess && !typed ? <T kind="small" style={{ color: colors.green }}>Trade price saved.</T> : null}
          <ConfirmButton
            label="Save trade price" question={`Change the trade price ${changes.join('; ')}? Carkart buyers see it in the Partner app at once.`} confirmLabel="Yes, save"
            disabled={!changes.length || busy} loading={busy} onConfirm={() => save.mutate()}
          />
        </>
      ) : null}
    </Section>
  );
}
