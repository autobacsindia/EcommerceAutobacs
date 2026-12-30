/**
 * Why a parcel is past its expected delivery date (RV web's ParcelOverdueReason).
 * Everyone who sees the parcel reads it; "Add reason" shows when the server's
 * canExplainOverdue says so. One optional photo or PDF may go with it. If the file
 * cannot be stored nothing is saved, and the person chooses "Save without file":
 * a reason is never saved without the file they attached unless they say so.
 */
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, workApi, type WorkOrder } from '../api';
import { clientId } from '../api/work';
import type { OverdueFile } from '../api/types';
import { formatDay, formatWhen } from '../lib/dates';
import { MAX_OVERDUE_NOTE, OVERDUE_REASONS, overdueProblem, type OverdueDraft } from '../lib/overdue';
import { DELAYS_KEY, WORK_QUEUE_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { AttachmentStrip } from '../ui/Attachments';
import { FilterChip } from '../ui/premium';
import { showToast } from '../ui/toast';
import { ProofThumbs } from './dispatchParts';

type Parcel = WorkOrder['parcels'][number];

/** The form alone, shared with the delays list. */
export function OverdueReasonForm({ orderId, shipmentId, expectedDate, start, withFile = true, onClose }: {
  orderId: string;
  shipmentId: string;
  /** The date on screen: the server refuses if it was changed since. */
  expectedDate: string | null;
  start?: Pick<OverdueDraft, 'code' | 'note'>;
  withFile?: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<OverdueDraft>({ code: start?.code ?? '', note: start?.note ?? '', file: null });
  // One id per reason: a retry of the same one adds a single entry. New content is a new id.
  const requestId = useRef(clientId());
  const change = (p: Partial<OverdueDraft>) => {
    requestId.current = clientId();
    save.reset();
    setDraft((d) => ({ ...d, ...p }));
  };
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (file: OverdueDraft['file']) => workApi.giveOverdueReason(orderId, shipmentId, {
      code: draft.code as Exclude<OverdueDraft['code'], ''>, note: draft.note, expectedDate, requestId: requestId.current, file,
    }),
    onSuccess: (next) => {
      qc.setQueryData(['order', orderId, 'work'], next);
      showToast({ text: 'Reason saved', icon: 'checkmark-circle-outline', tone: 'ok' });
      onClose();
    },
    // Refused, e.g. the date was changed meanwhile: read the order again, so the next try names the right date.
    onError: () => qc.invalidateQueries({ queryKey: ['order', orderId, 'work'] }),
    onSettled: () => Promise.all([['orders'], WORK_QUEUE_KEY, DELAYS_KEY].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  const problem = overdueProblem(draft);
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">Reason for overdue</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {OVERDUE_REASONS.map((r) => <FilterChip key={r.value} label={r.label} on={draft.code === r.value} onPress={() => { if (!save.isPending) change({ code: r.value }); }} />)}
      </View>
      <Field
        label={draft.code === 'other' ? 'Say what happened (required)' : 'Details (optional), e.g. stuck at the courier hub'}
        value={draft.note} onChangeText={(note) => change({ note })} maxLength={MAX_OVERDUE_NOTE} editable={!save.isPending} multiline
      />
      {withFile ? <AttachmentStrip label="Photo or PDF (optional)" files={draft.file ? [draft.file] : []} onChange={(f) => change({ file: f[0] ?? null })} max={1} /> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {save.error && draft.file ? (
        // The same requestId: if the first save did land after all, this adds nothing.
        <Button label="Save without file" onPress={() => { setDraft((d) => ({ ...d, file: null })); save.mutate(null); }} />
      ) : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Back" onPress={onClose} style={{ flex: 1 }} disabled={save.isPending} />
        <Button label="Save reason" variant="primary" disabled={!!problem} loading={save.isPending} onPress={() => save.mutate(draft.file)} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

const thumbs = (f?: OverdueFile | null) => (f ? [{ id: f.url, url: f.url, contentType: f.mime, name: f.name }] : []);

export function OverdueReason({ orderId, parcel }: { orderId: string; parcel: Parcel }) {
  const [editing, setEditing] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const overdue = parcel.etaState === 'overdue';
  const now = parcel.overdueReason ?? null;
  const history = parcel.overdueReasonHistory ?? [];
  if (!overdue && !history.length) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      {overdue ? (now ? (
        <View style={{ gap: 4 }}>
          <T kind="small">Reason for overdue: {now.text}</T>
          <T kind="caption">by {now.by || 'Staff'}{now.at ? `, ${formatWhen(now.at)}` : ''}</T>
          <ProofThumbs proofs={thumbs(now.attachment)} title="Reason for overdue" />
        </View>
      ) : <T kind="small" style={{ color: colors.bad }}>No reason for overdue yet</T>) : null}
      {editing ? (
        <OverdueReasonForm orderId={orderId} shipmentId={parcel.id} expectedDate={parcel.eta?.date ?? null} start={now ?? undefined} onClose={() => setEditing(false)} />
      ) : parcel.canExplainOverdue ? (
        <Button label={now ? 'Change reason' : 'Add reason'} icon="chatbox-ellipses-outline" onPress={() => setEditing(true)} />
      ) : null}
      {history.length ? <Button label={showAll ? 'Hide reasons given' : `Reasons given (${history.length})`} variant="ghost" onPress={() => setShowAll(!showAll)} /> : null}
      {showAll ? history.map((h, i) => (
        <View key={`${h.at}-${i}`} style={{ gap: 2 }}>
          <T kind="small">{h.note ? `${h.label}: ${h.note}` : h.label}</T>
          <T kind="caption">{h.by || 'Staff'}, {formatWhen(h.at)}{h.forDate ? ` (was due ${formatDay(h.forDate)})` : ''}</T>
          <ProofThumbs proofs={thumbs(h.attachment)} title="Reason for overdue" />
        </View>
      )) : null}
    </View>
  );
}
