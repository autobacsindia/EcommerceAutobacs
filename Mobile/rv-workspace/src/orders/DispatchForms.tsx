/**
 * Packing and dispatch from the phone — RV web's ShipForm and OwnStockForm
 * (WorkOrderPanel.tsx), the same endpoints and rules:
 *
 *   From the supplier   POST /staff/work/orders/:id/ship          shown when the server's `canShip`
 *                       proof photo(s) REQUIRED; partner + tracking if known
 *   Our warehouse       POST /staff/work/orders/:id/dispatch-own  shown when the server's `canDispatchOwn`
 *                       partner + tracking REQUIRED; photos optional
 *
 * Which lines are offered comes from each line's server `actions` ('ship' /
 * 'dispatch_own') and `unshipped`. Nothing is optimistic: the order on screen is
 * replaced only by the server's answer; a refusal (someone shipped it first, a
 * supplier balance unpaid) shows the server's words and the order is read again.
 * A double press cannot make two parcels — the button is off while sending and
 * the server's compare-and-set refuses the second.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { deskApi, errorMessage, type Frame, type WorkOrder } from '../api';
import {
  EMPTY_PARTNER, heldItems, MAX_PROOFS_PER_UPLOAD, MAX_TRACKING, ownStockLines, ownStockProblem, partnerFields, shipLabel,
  supplierParcelLines, supplierShipProblem, type PartnerValue,
} from '../lib/dispatch';
import { DELAYS_KEY, WORK_QUEUE_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { showToast } from '../ui/toast';
import { ItemChooser, PartnerPicker, PhotoStrip, useCarriers } from './dispatchParts';

/** After a dispatch answer (saved or refused): show the server's order, re-read the lists it moved between. */
export function useDispatch(orderId: string, kind: 'ship' | 'own', onDone: () => void) {
  const qc = useQueryClient();
  return useMutation({
    meta: { haptic: true },
    mutationFn: (input: Parameters<typeof deskApi.ship>[1]) => (kind === 'ship' ? deskApi.ship(orderId, input) : deskApi.dispatchOwn(orderId, input)),
    onSuccess: (order) => {
      qc.setQueryData(['order', orderId, 'work'], order);
      showToast({ text: `Dispatched · ${order.orderNumber}`, icon: 'checkmark-circle-outline', tone: 'ok' });
      onDone();
    },
    // A refusal means the screen was behind (or the server said why): read the order again.
    onError: () => void qc.invalidateQueries({ queryKey: ['order', orderId] }),
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: ['orders'] }),
      qc.invalidateQueries({ queryKey: WORK_QUEUE_KEY }),
      qc.invalidateQueries({ queryKey: DELAYS_KEY }),
    ]),
  });
}

function FormCard({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">{title}</T>
      <Card style={{ gap: spacing.md }}>
        <T kind="small">{hint}</T>
        {children}
      </Card>
    </View>
  );
}

/** Procurement (or admin): the supplier's photo / courier receipt → the chosen items are shipped. */
export function ShipForm({ order }: { order: WorkOrder }) {
  const carriers = useCarriers();
  // Which items wait for a supplier balance (read only). If this can't be read the
  // server still refuses them — its message then says which.
  const holds = useQuery({ queryKey: ['order', order.id, 'supplier-holds'], queryFn: () => deskApi.supplierHolds(order.id), retry: 0 });
  const held = heldItems(order.lines, holds.data);
  const { offered, shippable, waiting } = supplierParcelLines(order.lines, held);

  const [selected, setSelected] = useState<string[] | null>(null);
  const [photos, setPhotos] = useState<Frame[]>([]);
  const [partner, setPartner] = useState<PartnerValue>(EMPTY_PARTNER);
  const [tracking, setTracking] = useState('');
  const [problem, setProblem] = useState('');
  // Until the person changes the ticks, every shippable item is chosen ("ship all").
  const chosen = (selected ?? shippable.map((l) => l.itemId)).filter((id) => shippable.some((l) => l.itemId === id));
  const send = useDispatch(order.id, 'ship', () => { setPhotos([]); setPartner(EMPTY_PARTNER); setTracking(''); setSelected(null); });

  if (!offered.length) return null;
  const heldNote = waiting.length ? (
    <View style={{ gap: 2 }}>
      {waiting.map((l) => (
        <T key={l.itemId} kind="small" style={{ color: colors.warn }}>{l.name}{l.variantLabel ? ` — ${l.variantLabel}` : ''}: {held.get(l.itemId)}</T>
      ))}
    </View>
  ) : null;
  const title = 'Ready to dispatch — from the supplier';
  if (!shippable.length) {
    return <FormCard title={title} hint="Nothing can go yet.">{heldNote}</FormCard>;
  }

  const submit = () => {
    const p = supplierShipProblem({ photos: photos.length, chosen: chosen.length, partner });
    setProblem(p);
    if (p) return;
    send.mutate({ itemIds: chosen, partner: partnerFields(partner, carriers.data ?? []), trackingNumber: tracking, photos });
  };
  return (
    <FormCard title={title} hint="Add the supplier’s photo or the courier receipt and it is marked dispatched. Items from our own warehouse: press “Our warehouse” on the item instead.">
      {heldNote}
      <ItemChooser
        lines={shippable}
        selected={chosen}
        onChange={setSelected}
        note={(l) => (l.stage === 'stock_check' ? 'not stock-checked — will be marked in stock' : null)}
      />
      <PhotoStrip photos={photos} onChange={setPhotos} max={MAX_PROOFS_PER_UPLOAD} label="Photos of the parcel / courier receipt, or the supplier’s screenshot" />
      <PartnerPicker value={partner} onChange={setPartner} label="Delivery partner (if known)" allowNone />
      <Field label="Tracking number (if on the photo)" value={tracking} onChangeText={setTracking} maxLength={MAX_TRACKING} autoCapitalize="characters" />
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {send.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(send.error)}</T> : null}
      <Button
        label={shipLabel('supplier', chosen.length, shippable.length)}
        variant="primary"
        icon="cloud-upload-outline"
        disabled={!photos.length || !chosen.length}
        loading={send.isPending}
        onPress={submit}
      />
    </FormCard>
  );
}

/** Procurement (or admin): items from our own warehouse — partner + tracking, photo optional. */
export function OwnStockForm({ order }: { order: WorkOrder }) {
  const carriers = useCarriers();
  const ours = ownStockLines(order.lines);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [photos, setPhotos] = useState<Frame[]>([]);
  const [partner, setPartner] = useState<PartnerValue>(EMPTY_PARTNER);
  const [tracking, setTracking] = useState('');
  const [problem, setProblem] = useState('');
  const chosen = (selected ?? ours.map((l) => l.itemId)).filter((id) => ours.some((l) => l.itemId === id));
  const send = useDispatch(order.id, 'own', () => { setPhotos([]); setPartner(EMPTY_PARTNER); setTracking(''); setSelected(null); });

  if (!ours.length) return null;
  const submit = () => {
    const p = ownStockProblem({ chosen: chosen.length, partner, tracking });
    setProblem(p);
    if (p) return;
    send.mutate({ itemIds: chosen, partner: partnerFields(partner, carriers.data ?? []), trackingNumber: tracking, photos });
  };
  return (
    <FormCard title="Dispatch from our warehouse" hint="Our own stock: no supplier and no supplier payment. Add the delivery partner and tracking number — Operations follows it to delivery.">
      {order.owesGoodie ? <T kind="small" style={{ color: colors.warn }}>Put the free gift in this box — it is recorded as sent with it.</T> : null}
      <ItemChooser lines={ours} selected={chosen} onChange={setSelected} />
      <PartnerPicker value={partner} onChange={setPartner} label="Delivery partner" />
      <Field label="Tracking number" value={tracking} onChangeText={setTracking} maxLength={MAX_TRACKING} autoCapitalize="characters" />
      <PhotoStrip photos={photos} onChange={setPhotos} max={MAX_PROOFS_PER_UPLOAD} label="Photos of the packed parcel (optional)" />
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {send.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(send.error)}</T> : null}
      <Button
        label={shipLabel('own', chosen.length, ours.length)}
        variant="primary"
        icon="cube-outline"
        disabled={!chosen.length}
        loading={send.isPending}
        onPress={submit}
      />
    </FormCard>
  );
}
