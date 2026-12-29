/**
 * Another product instead of one that is out of stock (RV web's ProductChanges, same
 * routes). Offered only on the lines the server lists as changeable.
 *
 * The server works out the old and new amounts and the difference first (preview);
 * the person confirms that difference, and the server refuses the change if a price
 * moved since. One form is one change: its clientKey goes with every press.
 * SettleChange: the customer will not pay the difference after all.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { clientId, errorMessage, orderMoneyApi, type SwapForm, type SwapProduct } from '../api';
import { differenceText, swapAsk, swapProblem } from '../api/orderMoney';
import type { ChangeableLine, ProductChange } from '../api/types';
import { formatClock, formatDay, istDate } from '../lib/dates';
import { rupees } from '../lib/format';
import { APPROVALS_KEY, EXTRAS_KEY, HOME_KEY, orderPaymentsKey, orderWorkKey, priceCorrectionsKey, productChangesKey, WORK_QUEUE_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { useDebounced } from '../ui/useDebounced';
import { Pressable } from '../ui/selectable';
import { PhotoStrip } from './dispatchParts';
import { Actions, ActionText, Box, Choices, ConfirmMoney, ReasonAction, Rows, useMoneyAction } from './moneyParts';

/** Everything a change of product touches on the server. */
const touched = (orderId: string) => [
  orderWorkKey(orderId), priceCorrectionsKey(orderId), orderPaymentsKey(orderId), ['order', orderId, 'swap-preview'], EXTRAS_KEY, WORK_QUEUE_KEY, APPROVALS_KEY, HOME_KEY, ['orders'],
];
const istTime = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(11, 16);

function ProductSearch({ onPick }: { onPick: (p: SwapProduct) => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const search = useQuery({ queryKey: ['swap-search', q], queryFn: () => orderMoneyApi.swapSearch(q), enabled: q.length >= 2, staleTime: 30_000 });
  return (
    <View style={{ gap: 6 }}>
      <Field label="New product (name or SKU)" value={text} onChangeText={setText} autoCorrect={false} maxLength={120} />
      {q.length < 2 ? null
        : search.isPending ? <T kind="small">Searching…</T>
          : search.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(search.error)}</T>
            : !search.data?.length ? <T kind="small">No product matches “{q}”.</T>
              : search.data.map((x) => (
                <Pressable
                  key={x.id} disabled={!x.available} onPress={() => onPick(x)} accessibilityRole="button"
                  style={{ flexDirection: 'row', gap: spacing.sm, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line, opacity: x.available ? 1 : 0.5 }}
                >
                  <T style={{ flex: 1 }}>{x.name}{x.sku ? ` · ${x.sku}` : ''}</T>
                  <T kind="small">{!x.available ? 'Out of stock' : x.variants.length ? 'Choose option' : rupees(x.price)}</T>
                </Pressable>
              ))}
    </View>
  );
}

function ChangeForm({ orderId, line, channels, onClose }: { orderId: string; line: ChangeableLine; channels: { value: string; label: string }[]; onClose: () => void }) {
  const [clientKey] = useState(clientId);
  const [product, setProduct] = useState<SwapProduct | null>(null);
  const [sure, setSure] = useState(false);
  const [f, setF] = useState<SwapForm>(() => ({ quantity: String(line.quantity), variantId: '', absorb: false, absorbReason: '', agreedHow: '', agreedDate: istDate(), agreedTime: istTime(), agreedNote: '', proof: [] }));
  const ask = swapAsk(product, f);
  const wanted = ask ? JSON.stringify(ask) : '';
  const asked = useDebounced(wanted, 250);
  const preview = useQuery({
    queryKey: ['order', orderId, 'swap-preview', line.lineId, asked], queryFn: () => orderMoneyApi.swapPreview(orderId, line.lineId, JSON.parse(asked)),
    enabled: !!asked, retry: 0, staleTime: 0, gcTime: 0,
  });
  // Only ever the server's answer to what is chosen now.
  const p = ask && asked === wanted && !preview.isFetching && !preview.isError ? preview.data : undefined;
  const save = useMoneyAction<void, void>({
    send: () => orderMoneyApi.swapProduct(orderId, line.lineId, ask!, p!.difference, f, clientKey),
    records: [productChangesKey(orderId)], also: touched(orderId), done: 'Product changed',
    onDone: onClose,
    // The amounts are asked for again: look at them before confirming once more.
    onRefused: () => setSure(false),
  });
  const problem = swapProblem(f, p);

  if (sure && p) {
    return (
      <ConfirmMoney
        title="Change the product on this order?"
        rows={[
          ['From', `${line.name} × ${line.quantity}, ${rupees(p.old.amount)}`], ['To', `${p.next.name} × ${p.next.quantity}, ${rupees(p.next.amount)}`], ['Difference', differenceText(p.difference)],
          ['Agreed by', `${channels.find((c) => c.value === f.agreedHow)?.label ?? ''}, ${formatDay(f.agreedDate)}, ${formatClock(f.agreedTime)}`],
          ['Old price', f.absorb ? f.absorbReason.trim() : ''],
        ]}
        note={p.notes.join(' ')}
        act={save}
        label="Yes, change product"
        onConfirm={() => void save.run()}
        onBack={() => setSure(false)}
      />
    );
  }
  return (
    <Box title="Change product" hint={`Out of stock: ${line.name} × ${line.quantity}`}>
      {product ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="bodyBold">{product.name}</T>
          <Button label="Choose another" onPress={() => { setProduct(null); setF({ ...f, variantId: '' }); }} disabled={save.busy} />
          {product.variants.length ? (
            <Choices label="Option" options={product.variants.map((v) => ({ value: v.id, label: `${v.label}, ${v.available ? rupees(v.price) : 'out of stock'}`, disabled: !v.available }))} value={f.variantId} onChange={(variantId) => setF({ ...f, variantId })} />
          ) : null}
          <Field label="Quantity" value={f.quantity} onChangeText={(quantity) => setF({ ...f, quantity: quantity.trim() })} keyboardType="number-pad" maxLength={3} />
        </View>
      ) : <ProductSearch onPick={(x) => { setProduct(x); setF({ ...f, variantId: '' }); }} />}

      {ask && preview.isError && !preview.isFetching ? (
        <>
          <T kind="small" style={{ color: colors.bad }}>{errorMessage(preview.error)}</T>
          <Button label="Try again" onPress={() => void preview.refetch()} />
        </>
      ) : ask && !p ? <T kind="small">Working out the amounts…</T> : null}
      {p ? (
        <View style={{ gap: 4 }}>
          <Rows rows={[['Old amount', rupees(p.old.amount)], ['New amount', rupees(p.next.amount)], ['Difference', differenceText(p.difference)]]} />
          {p.notes.map((n) => <T key={n} kind="caption">{n}</T>)}
        </View>
      ) : null}
      {p?.canAbsorb || f.absorb ? (
        <Choices label="Price for the customer" options={[{ value: 'new', label: 'New price' }, { value: 'old', label: 'Give the new product at the old price' }]} value={f.absorb ? 'old' : 'new'} onChange={(v) => setF({ ...f, absorb: v === 'old' })} />
      ) : null}
      {f.absorb ? <Field label="Why? (Accounts and the admin will see this)" value={f.absorbReason} onChangeText={(absorbReason) => setF({ ...f, absorbReason })} multiline maxLength={500} /> : null}
      {product ? (
        <>
          <Choices label="How did the customer agree?" options={channels} value={f.agreedHow} onChange={(agreedHow) => setF({ ...f, agreedHow })} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 1 }}><DateField label="Day" value={f.agreedDate} onChange={(agreedDate) => setF({ ...f, agreedDate })} max={istDate()} /></View>
            <View style={{ flex: 1 }}><DateField label="Time" mode="time" value={f.agreedTime} onChange={(agreedTime) => setF({ ...f, agreedTime })} /></View>
          </View>
          <Field label="Note (optional)" value={f.agreedNote} onChangeText={(agreedNote) => setF({ ...f, agreedNote })} maxLength={500} />
          <PhotoStrip photos={f.proof} onChange={(proof) => setF({ ...f, proof })} max={3} label="Attach screenshot (optional)" />
          {p && problem ? <T kind="caption">{problem}</T> : null}
        </>
      ) : null}
      <ActionText act={save} />
      <Actions act={save} label="Continue" onPress={() => { save.clear(); setSure(true); }} onBack={onClose} disabled={!!problem} backLabel="Cancel" />
    </Box>
  );
}

export function ChangeProduct({ orderId, line, channels }: { orderId: string; line: ChangeableLine; channels: { value: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  if (open) return <ChangeForm orderId={orderId} line={line} channels={channels} onClose={() => setOpen(false)} />;
  return (
    <View style={{ gap: 6 }}>
      <T><T kind="bodyBold">{line.name}</T> is out of stock. Did the customer agree to another product?</T>
      <Button label="Change product" variant="primary" icon="swap-horizontal-outline" onPress={() => setOpen(true)} />
    </View>
  );
}

export function SettleChange({ orderId, change }: { orderId: string; change: ProductChange }) {
  const [action, setAction] = useState<null | 'absorb' | 'undo'>(null);
  const act = useMoneyAction({
    send: (reason: string) => orderMoneyApi.settleSwap(orderId, change.id, action ?? 'undo', reason),
    records: [productChangesKey(orderId)], also: touched(orderId), done: action === 'absorb' ? 'Given at the old price' : 'Change taken back', onDone: () => setAction(null),
  });
  const gap = change.money ? rupees(change.money.difference) : 'the difference';
  if (action) {
    return (
      <Box
        title={action === 'absorb' ? `Give ${change.to.name} at the old price?` : `Take the change back to ${change.from.name}?`}
        hint={action === 'absorb' ? `The customer will not be asked for ${gap}. Accounts and the admin will see your reason.` : `The customer will not be asked for ${gap}, and the order goes back to the old product.`}
      >
        <ReasonAction act={act} label={action === 'absorb' ? 'Why does the customer get it at the old price?' : 'Why is the change taken back?'} confirmLabel={action === 'absorb' ? 'Give at the old price' : 'Take it back'} onBack={() => setAction(null)} />
      </Box>
    );
  }
  return (
    <View style={{ gap: 6 }}>
      <T kind="small">Customer will not pay the difference?</T>
      <ActionText act={act} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        <Button label="Give at the old price" onPress={() => { act.clear(); setAction('absorb'); }} style={{ flexGrow: 1 }} />
        <Button label="Take the change back" onPress={() => { act.clear(); setAction('undo'); }} style={{ flexGrow: 1 }} />
      </View>
    </View>
  );
}
