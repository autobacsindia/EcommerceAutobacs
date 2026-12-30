/**
 * An item bought from two or more suppliers: each supplier ships its own part, so
 * each part has its own "Ready to dispatch" (the supplier's proof, courier and
 * tracking number) and its own parcel. The item reads shipped once every part has
 * gone. Same as RV web's PartDispatch (WorkOrderPanel.tsx):
 *   POST /staff/work/orders/:id/ship with partId, offered when the line's server
 *   `actions` has 'ship_part'. The server refuses a second press or an unpaid part.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { errorMessage, type Frame, type SupplierPart, type WorkOrder } from '../api';
import { EMPTY_PARTNER, MAX_PROOFS_PER_UPLOAD, MAX_TRACKING, partName, partnerFields, partWaiting, splitLines, supplierShipProblem, type PartnerValue } from '../lib/dispatch';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, Field, T } from '../ui';
import { useDispatch } from './DispatchForms';
import { PartnerPicker, PhotoStrip, useCarriers } from './dispatchParts';

type Line = WorkOrder['lines'][number];

export function PartDispatches({ order }: { order: WorkOrder }) {
  return <>{splitLines(order.lines).map((l) => <LineParts key={`parts-${l.itemId}-${l.stage}`} order={order} line={l} />)}</>;
}

function LineParts({ order, line }: { order: WorkOrder; line: Line }) {
  const active = (line.supplierParts ?? []).filter((p) => p.status === 'active');
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">Ready to dispatch: each supplier part separately</T>
      <Card style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }}>{line.name}{line.variantLabel ? ` (${line.variantLabel})` : ''}</T>
          <Chip label={`${active.filter((p) => p.parcel).length} of ${active.length} parts shipped`} tone="info" />
        </View>
        <T kind="small">This item comes from {active.length} suppliers. Upload each supplier’s proof and tracking number when their part leaves.</T>
        {active.map((p) => (
          <View key={p.id} style={{ gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm }}>
            <T kind="bodyBold">{partName(p)}{p.supplierName ? ` from ${p.supplierName}` : ''}</T>
            <PartRow order={order} line={line} part={p} />
          </View>
        ))}
      </Card>
    </View>
  );
}

function PartRow({ order, line, part }: { order: WorkOrder; line: Line; part: SupplierPart }) {
  const note = partWaiting(line, part);
  if (part.parcel) {
    return (
      <>
        <T kind="small" style={{ color: colors.green }}>{note}</T>
        <T kind="caption">To change the courier or tracking number, edit Parcel {part.parcel.sequence} under Parcels.</T>
      </>
    );
  }
  return note ? <T kind="small" style={{ color: colors.warn }}>{note}</T> : <PartForm order={order} line={line} part={part} />;
}

function PartForm({ order, line, part }: { order: WorkOrder; line: Line; part: SupplierPart }) {
  const carriers = useCarriers();
  const [photos, setPhotos] = useState<Frame[]>([]);
  const [partner, setPartner] = useState<PartnerValue>(EMPTY_PARTNER);
  const [tracking, setTracking] = useState('');
  const [problem, setProblem] = useState('');
  const send = useDispatch(order.id, 'ship', () => { setPhotos([]); setPartner(EMPTY_PARTNER); setTracking(''); });
  const submit = () => {
    const p = supplierShipProblem({ photos: photos.length, chosen: 1, partner });
    setProblem(p);
    if (!p) send.mutate({ itemIds: [line.itemId], partId: part.id, partner: partnerFields(partner, carriers.data ?? []), trackingNumber: tracking, photos });
  };
  return (
    <>
      <PhotoStrip photos={photos} onChange={setPhotos} max={MAX_PROOFS_PER_UPLOAD} label="Photos of this part’s parcel / courier receipt, or the supplier’s screenshots" />
      <PartnerPicker value={partner} onChange={setPartner} label="Delivery partner (if known)" allowNone />
      <Field label="Tracking number (if on the photo)" value={tracking} onChangeText={setTracking} maxLength={MAX_TRACKING} autoCapitalize="characters" />
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {send.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(send.error)}</T> : null}
      <Button label={`Upload proof & mark part ${part.partNo ?? ''} shipped`.replace('  ', ' ')} variant="primary" icon="cloud-upload-outline" disabled={!photos.length} loading={send.isPending} onPress={submit} />
    </>
  );
}
