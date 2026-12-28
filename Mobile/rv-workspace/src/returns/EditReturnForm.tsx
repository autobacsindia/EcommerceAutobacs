/**
 * Edit a return staff already raised — RV web's EditReturnForm:
 *   PATCH /staff/returns/:id { updatedAt, description?, lines?, unusedDeclared?, evidence?, pickupCost? }
 *
 * The problem text, the items (quantity down, an item off, the reason before
 * approval), which of the customer's photos stay, a new video link, and — for
 * operations when the server's `can.editPickupCost` says so — the pickup cost.
 * There is NO price or refund field: the server reprices the refund from the
 * order and its answer replaces the screen. `updatedAt` is the one the return was
 * read with, so if someone else changed it the server refuses (409): its message
 * is shown, the return is read again, and this form restarts from the fresh copy.
 * Saving asks first (it can take an item off and changes what is refunded).
 * New photos and a new video file upload straight to private storage first
 * (src/returns/EvidenceFields.tsx); the save then carries only their references
 * (evidence.newImages / evidence.video), as RV web does.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, supplyApi, type ReturnCase } from '../api';
import { rupees } from '../lib/format';
import { editPlan, initialEdit, MAX_EDIT_PHOTOS, RETURN_REASON_OPTIONS, type LineEdit, type ReturnEdit } from '../lib/returnEdit';
import { EvidenceFields } from './EvidenceFields';
import { Tick } from '../sales/QuotationFormView';
import { HOME_KEY, REFUNDS_KEY, RETURNS_KEY, returnCaseKey } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Section } from '../ui/kit';
import { FilterChip } from '../ui/premium';
import { showToast } from '../ui/toast';
import { Pressable } from '../ui/selectable';

export function EditReturnForm({ r, onDone }: { r: ReturnCase; onDone: () => void }) {
  const qc = useQueryClient();
  const [e, setE] = useState<ReturnEdit>(() => initialEdit(r));
  const plan = editPlan(r, e);
  const keys = Object.keys(e.lines);
  const staying = keys.filter((k) => !e.lines[k].remove).length;
  const setLine = (key: string, patch: Partial<LineEdit>) => setE((s) => ({ ...s, lines: { ...s.lines, [key]: { ...s.lines[key], ...patch } } }));

  const [uploading, setUploading] = useState(false);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => supplyApi.editReturn(r.id, plan.body),
    onSuccess: (next) => {
      qc.setQueryData(returnCaseKey(r.id), next);
      showToast({ text: `Saved · ${next.ref}`, icon: 'checkmark-circle-outline', tone: 'ok' });
      onDone();
    },
    // Refused (someone else changed it, or the refund is now with Accounts): read it again; the form restarts from that copy.
    // The toast carries the server's words, because the fresh copy remounts this form.
    onError: (err) => {
      showToast({ text: errorMessage(err), tone: 'bad', icon: 'alert-circle-outline' });
      void qc.invalidateQueries({ queryKey: returnCaseKey(r.id) });
    },
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: RETURNS_KEY, predicate: (q) => q.queryKey[1] !== 'one' }),
      qc.invalidateQueries({ queryKey: REFUNDS_KEY }),
      qc.invalidateQueries({ queryKey: HOME_KEY }),
    ]),
  });

  const current = r.refundDetail?.pickupDeduction || 0;
  const question = [
    plan.removed.length ? `${plan.removed.join(', ')} will be taken off this return.` : '',
    plan.body.pickupCost ? `The pickup cost taken off the refund changes from ${rupees(current)} to the amount you typed.` : '',
    'The refund is worked out again by the server from the order price.',
  ].filter(Boolean).join(' ');

  return (
    <Section title="Edit this return">
      {r.lines.map((l, i) => {
        const key = keys[i];
        const le = e.lines[key];
        return (
          <Card key={key} style={{ gap: spacing.sm, opacity: le.remove ? 0.6 : 1 }}>
            <T kind="bodyBold">{l.name}</T>
            <T kind="caption">{rupees(l.unitPrice)} each (the order price)</T>
            {!le.remove ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                  <Button label="−" onPress={() => setLine(key, { quantity: Math.max(1, le.quantity - 1) })} disabled={le.quantity <= 1} style={{ minWidth: 48 }} />
                  <T kind="h2" style={{ minWidth: 36, textAlign: 'center' }}>{le.quantity}</T>
                  <Button label="+" onPress={() => setLine(key, { quantity: Math.min(l.quantity, le.quantity + 1) })} disabled={le.quantity >= l.quantity} style={{ minWidth: 48 }} />
                  <T kind="caption" style={{ flex: 1 }}>of {l.quantity} — the quantity can only go down</T>
                </View>
                {r.can.editReason ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityLabel={`Reason for ${l.name}`}>
                    {RETURN_REASON_OPTIONS.map((o) => <FilterChip key={o.value} label={o.label} on={le.reason === o.value} onPress={() => setLine(key, { reason: o.value })} />)}
                  </View>
                ) : <T kind="small">{l.reasonLabel}</T>}
              </>
            ) : null}
            {r.can.editRemoveLine && r.lines.length > 1 ? (
              <Tick label="Take this item off the return" on={le.remove} onChange={(remove) => { if (!remove || staying > 1) setLine(key, { remove }); }} />
            ) : null}
          </Card>
        );
      })}
      <T kind="caption">The refund is worked out again from the order price when you save.</T>

      {plan.newCustomerReason ? (
        <Tick label="The customer confirms it is unused, not installed, and in its original box." on={e.unused} onChange={(unused) => setE({ ...e, unused })} />
      ) : null}

      {r.can.editPickupCost ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="label">Pickup cost taken off the refund</T>
          <T kind="caption">Now {rupees(current)}. Put 0 to refund the customer in full. Accounts sees the change before sending.</T>
          <Field label="Pickup cost ₹" value={e.pickup} keyboardType="decimal-pad" maxLength={10} onChangeText={(v) => setE({ ...e, pickup: v.replace(/[^\d.]/g, '') })} />
          <Field label="Why it is changing (required)" value={e.pickupReason} maxLength={500} onChangeText={(pickupReason) => setE({ ...e, pickupReason })} />
        </Card>
      ) : null}

      <Field label="Problem" value={e.description} multiline maxLength={2000} onChangeText={(description) => setE({ ...e, description })} />

      {r.evidence.images.length ? (
        <View style={{ gap: 6 }}>
          <T kind="label">Customer photos that stay</T>
          {r.evidence.images.map((_, i) => (e.keep.includes(i) ? (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <T style={{ flex: 1 }}>Customer photo {i + 1}</T>
              {e.keep.length + e.added.length > 1 ? (
                <Pressable onPress={() => setE({ ...e, keep: e.keep.filter((k) => k !== i) })} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove customer photo ${i + 1}`}>
                  <Ionicons name="close-circle" size={20} color={colors.bad} />
                </Pressable>
              ) : null}
            </View>
          ) : <T key={i} kind="caption">Customer photo {i + 1} — will be removed</T>))}
        </View>
      ) : null}
      <T kind="label">Add photos or a new video</T>
      <EvidenceFields
        photos={e.added}
        onPhotos={(added) => setE((s) => ({ ...s, added }))}
        photoRoom={MAX_EDIT_PHOTOS - e.keep.length - e.added.length}
        slotOffset={e.keep.length}
        video={e.video}
        onVideo={(video) => setE((s) => ({ ...s, video }))}
        videoLink={e.videoLink}
        onVideoLink={(videoLink) => setE((s) => ({ ...s, videoLink }))}
        videoLabel={e.video ? 'Choose another video' : 'Replace video'}
        linkLabel="Or a new Google Drive / YouTube link for the video"
        onBusy={setUploading}
        disabled={save.isPending}
      />

      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {plan.problem && plan.anyChange ? <T kind="small" style={{ color: colors.warn }}>{plan.problem}</T> : null}
      <ConfirmButton label="Save changes" question={question} confirmLabel="Yes, save" disabled={!!plan.problem || uploading} loading={save.isPending} onConfirm={() => { if (!save.isPending) save.mutate(); }} />
      <Button label="Cancel" variant="ghost" disabled={save.isPending} onPress={onDone} />
    </Section>
  );
}
