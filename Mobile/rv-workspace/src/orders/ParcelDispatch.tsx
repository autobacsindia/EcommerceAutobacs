/**
 * A parcel's dispatch record on the phone — RV web's parcel row in WorkOrderPanel:
 *   · the proof photos / PDFs staff attached (through the staff-only proxy)
 *   · "Send to customer" (WhatsApp, pre-filled) when the server's `canContactCustomer`
 *   · "Edit dispatch details" when the parcel's server `canEdit` (in transit):
 *     PUT /staff/work/orders/:id/parcels/:shipmentId — partner, tracking number,
 *     more photos, and ticking a proof to remove it
 * The screen changes only after the server answered; a refusal shows its message
 * and the order is read again.
 */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { deskApi, errorMessage, type Frame, type WorkOrder } from '../api';
import { isPdf, MAX_TRACKING, partnerFields, partnerFromParcel, partnerProblem, proofRoom, proofsOf, shippedMessage, type PartnerValue } from '../lib/dispatch';
import { whatsappNumber } from '../lib/format';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { showToast } from '../ui/toast';
import { PartnerPicker, PhotoStrip, ProofThumbs, useCarriers } from './dispatchParts';
import { Pressable } from '../ui/selectable';

type Parcel = WorkOrder['parcels'][number];

export function ParcelDispatch({ order, parcel }: { order: WorkOrder; parcel: Parcel }) {
  const qc = useQueryClient();
  const carriers = useCarriers();
  const proofs = proofsOf(parcel);
  const [editing, setEditing] = useState(false);
  const [partner, setPartner] = useState<PartnerValue>({ code: '', name: '', url: '' });
  const [tracking, setTracking] = useState('');
  const [photos, setPhotos] = useState<Frame[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  const [problem, setProblem] = useState('');

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => deskApi.editParcel(order.id, parcel.id, {
      partner: partnerFields(partner, carriers.data ?? []), trackingNumber: tracking, photos, removePhotoIds: remove,
    }),
    onSuccess: (next) => {
      qc.setQueryData(['order', order.id, 'work'], next);
      setEditing(false);
      setPhotos([]);
      setRemove([]);
      showToast({ text: `Parcel ${parcel.sequence} updated`, icon: 'checkmark-circle-outline', tone: 'ok' });
    },
    onError: () => void qc.invalidateQueries({ queryKey: ['order', order.id] }),
  });

  const wa = order.canContactCustomer && parcel.status !== 'lost' ? whatsappNumber(order.customer.phone) : '';
  const startEdit = () => {
    setPartner(partnerFromParcel(parcel, carriers.data ?? []));
    setTracking(parcel.trackingNumber ?? '');
    setPhotos([]);
    setRemove([]);
    setProblem('');
    save.reset();
    setEditing(true);
  };

  if (!proofs.length && !wa && !parcel.canEdit) return null;

  if (editing) {
    const room = proofRoom(proofs.length, remove.length);
    return (
      <View style={{ gap: spacing.sm }}>
        <T kind="label">Edit dispatch details · parcel {parcel.sequence}</T>
        <PartnerPicker value={partner} onChange={setPartner} label="Delivery partner" allowNone />
        <Field label="Tracking number" value={tracking} onChangeText={setTracking} maxLength={MAX_TRACKING} autoCapitalize="characters" />
        {proofs.length ? (
          <View>
            <T kind="label">Tick a photo to remove it</T>
            {proofs.map((ph, i) => {
              const on = remove.includes(ph.id);
              return (
                <Pressable
                  key={ph.id}
                  onPress={() => setRemove(on ? remove.filter((x) => x !== ph.id) : [...remove, ph.id])}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`Remove proof ${i + 1}`}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}
                >
                  <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.bad : colors.muted} />
                  <T style={on ? { textDecorationLine: 'line-through', color: colors.muted } : undefined}>
                    {isPdf(ph) ? 'PDF' : 'Photo'} {i + 1}{ph.name ? ` — ${ph.name}` : ''}
                  </T>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {room > 0 || photos.length ? <PhotoStrip photos={photos} onChange={setPhotos} max={Math.max(room, photos.length)} label="Add photos (optional)" /> : null}
        {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
        {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Back" onPress={() => setEditing(false)} disabled={save.isPending} style={{ flex: 1 }} />
          <Button
            label="Save"
            variant="primary"
            loading={save.isPending}
            style={{ flex: 1 }}
            onPress={() => {
              const p = partnerProblem(partner);
              setProblem(p);
              if (!p) save.mutate();
            }}
          />
        </View>
      </View>
    );
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <ProofThumbs proofs={proofs} title={`${order.orderNumber}-parcel-${parcel.sequence}`} />
      {wa || parcel.canEdit ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {wa ? (
            <Button
              label="Send to customer"
              icon="logo-whatsapp"
              style={{ flex: 1 }}
              onPress={() => void Linking.openURL(`https://wa.me/${wa}?text=${encodeURIComponent(shippedMessage(order, parcel))}`)}
            />
          ) : null}
          {parcel.canEdit ? <Button label="Edit dispatch" icon="create-outline" style={{ flex: 1 }} disabled={carriers.isPending} onPress={startEdit} /> : null}
        </View>
      ) : null}
    </View>
  );
}
