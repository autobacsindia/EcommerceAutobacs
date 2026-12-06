/**
 * One supplier enquiry — RV web's EnquiryDetail (procurement and the admin):
 *   GET  /supplier-enquiries/:id
 *   POST /supplier-enquiries/:id/suppliers/:rowId/sent   stamped the first time WhatsApp is opened
 *   POST /supplier-enquiries/:id/close { note, chosenRowId } · POST …/reopen
 *
 * "Open WhatsApp" opens a chat with the message typed in — a person presses
 * send there; nothing is sent for them. The message is the same text RV web
 * builds (lib/supply enquiryMessage). Quotes and "best price" are the server's
 * figures, shown as saved. Closing and reopening show the server's enquiry
 * only after it answered; a refusal shows its words and re-reads.
 * Kept on RV web: making or editing an enquiry, typing in a supplier's quote,
 * item photos and "Share as image".
 */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, supplyApi, type EnquiryFull, type EnquirySupplierRow } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { AVAILABLE_LABEL, dateIST, ENQUIRY_STATUS_LABEL, enquiryMessage, unitLabel, whatsappLink } from '../../src/lib/supply';
import { ENQUIRIES_KEY, enquiryKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../../src/ui';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { FilterChip } from '../../src/ui/premium';
import { showToast } from '../../src/ui/toast';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

/** The server's enquiry replaces the one on screen; the lists it moved between refresh. */
function useApply(id: string) {
  const qc = useQueryClient();
  return (next: EnquiryFull) => {
    qc.setQueryData(enquiryKey(id), next);
    void qc.invalidateQueries({ queryKey: ENQUIRIES_KEY, predicate: (q) => q.queryKey[1] !== 'one' });
  };
}

function SupplierRowCard({ e, row }: { e: EnquiryFull; row: EnquirySupplierRow }) {
  const apply = useApply(e.id);
  const link = whatsappLink(row.phone, enquiryMessage(e, row.name));
  const [error, setError] = useState('');
  const openChat = () => {
    setError('');
    Linking.openURL(link)
      // Stamp "sent" in the background, as RV web does: WhatsApp is already open, so a failure only costs the tick.
      .then(() => { if (!row.sentAt) supplyApi.markEnquirySent(e.id, row.id).then(apply).catch(() => {}); })
      .catch(() => setError('Could not open WhatsApp on this phone.'));
  };
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ gap: 2 }}>
        <T kind="bodyBold">{row.name}{e.chosenSupplierRow === row.id ? ' · chosen' : ''}</T>
        <T kind="caption">{row.phone || 'No WhatsApp number saved'}</T>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {row.repliedAt
          ? <Chip label={`Replied ${formatWhen(row.repliedAt)}${row.repliedVia === 'app' ? ' in the Partner app' : ''}`} tone="ok" />
          : row.sentAt ? <Chip label={`Sent ${formatWhen(row.sentAt)}`} tone="info" /> : <Chip label="Not sent yet" tone="warn" />}
      </View>
      {row.note ? <T kind="small">“{row.note}”</T> : null}
      {row.quotes.filter((q) => q.unitPaise != null || q.available).map((q) => {
        const item = e.items.find((i) => i.id === q.itemId);
        return (
          <T key={q.itemId} kind="small">
            {item?.name ?? 'Item'}: {q.unitPaise != null ? `${rupees(q.unitPaise / 100)}${q.gstRate != null ? ` · GST ${q.gstRate}% ${q.gstIncluded ? 'included' : 'extra'}` : ''}` : 'no price'}
            {q.available ? ` · ${AVAILABLE_LABEL[q.available] ?? q.available}` : ''}{q.dispatchDays != null ? ` · ${q.dispatchDays} day${q.dispatchDays === 1 ? '' : 's'}` : ''}
            {e.best[q.itemId] === row.id ? ' · best price' : ''}{q.note ? ` — ${q.note}` : ''}
          </T>
        );
      })}
      {link ? <Button label="Open WhatsApp" icon="logo-whatsapp" variant="primary" onPress={openChat} /> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </Card>
  );
}

function CloseForm({ e, onDone }: { e: EnquiryFull; onDone: () => void }) {
  const apply = useApply(e.id);
  const qc = useQueryClient();
  const [chosen, setChosen] = useState('');
  const [note, setNote] = useState('');
  const close = useMutation({
    meta: { haptic: true },
    mutationFn: () => supplyApi.closeEnquiry(e.id, { note: note.trim(), chosenRowId: chosen || null }),
    onSuccess: (next) => { apply(next); showToast({ text: `Closed · ${next.ref}`, icon: 'checkmark-circle-outline', tone: 'ok' }); onDone(); },
    onError: () => void qc.invalidateQueries({ queryKey: enquiryKey(e.id) }),
  });
  return (
    <Section title="Close enquiry">
      <T kind="label">Which supplier did we go with?</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <FilterChip label="None / not decided" on={chosen === ''} onPress={() => setChosen('')} />
        {e.suppliers.map((s) => <FilterChip key={s.id} label={s.name} on={chosen === s.id} onPress={() => setChosen(s.id)} />)}
      </View>
      <Field label="Note (optional), e.g. ordered 10 pcs" value={note} onChangeText={setNote} maxLength={500} />
      {close.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(close.error)}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Back" style={{ flex: 1 }} disabled={close.isPending} onPress={onDone} />
        <Button label="Close enquiry" variant="primary" style={{ flex: 1 }} loading={close.isPending} onPress={() => close.mutate()} />
      </View>
    </Section>
  );
}

export default function EnquiryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const apply = useApply(id);
  const q = useQuery({ queryKey: enquiryKey(id), queryFn: () => supplyApi.enquiry(id) });
  const pull = usePullRefresh(() => q.refetch());
  const [closing, setClosing] = useState(false);
  const [showMessage, setShowMessage] = useState(false);
  const reopen = useMutation({
    meta: { haptic: true },
    mutationFn: () => supplyApi.reopenEnquiry(id),
    onSuccess: apply,
    onError: () => void qc.invalidateQueries({ queryKey: enquiryKey(id) }),
  });
  const e = q.data;
  if (q.isPending) return <Screen><Stack.Screen options={{ title: 'Supplier enquiry' }} /><DetailSkeleton /></Screen>;
  if (!e) return <Screen><Stack.Screen options={{ title: 'Supplier enquiry' }} /><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  const closed = e.status === 'closed';

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: e.ref }} />
      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row' }}>
          <Chip label={ENQUIRY_STATUS_LABEL[e.status] ?? e.status} tone={closed ? 'grey' : e.status === 'replied' ? 'ok' : 'info'} />
        </View>
        <T kind="small">
          By {e.createdByName || '—'} · {formatWhen(e.createdAt)}{e.neededBy ? ` · needed by ${dateIST(e.neededBy)}` : ''}{e.deliverTo ? ` · to ${e.deliverTo}` : ''}
        </T>
        {e.notes ? <T kind="small">{e.notes}</T> : null}
        {closed ? (
          <T kind="small">
            Closed by {e.closedByName || '—'}{e.closedAt ? ` on ${dateIST(e.closedAt)}` : ''}
            {e.chosenSupplierRow ? ` · went with ${e.suppliers.find((s) => s.id === e.chosenSupplierRow)?.name ?? '—'}` : ''}{e.closeNote ? ` — ${e.closeNote}` : ''}
          </T>
        ) : null}
        {closed ? <Button label="Reopen" icon="refresh-outline" loading={reopen.isPending} onPress={() => reopen.mutate()} /> : null}
        {!closed && !closing ? <Button label="Close…" icon="checkmark-circle-outline" onPress={() => setClosing(true)} /> : null}
        {reopen.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(reopen.error)}</T> : null}
      </Card>
      {closing && !closed ? <CloseForm e={e} onDone={() => setClosing(false)} /> : null}

      <Section title="Items">
        {e.items.map((it, i) => (
          <View key={it.id} style={{ gap: 2 }}>
            <T kind="bodyBold">{i + 1}. {it.name}</T>
            <T kind="small">
              {[`${it.qty} ${unitLabel(it.qty, it.unit)}`, it.brand, it.partNo ? `part ${it.partNo}` : '', it.fitment ? `fits ${it.fitment}` : '',
                it.targetPaise ? `target ${rupees(it.targetPaise / 100)} + GST` : ''].filter(Boolean).join(' · ')}
            </T>
            {it.note ? <T kind="caption">{it.note}</T> : null}
          </View>
        ))}
      </Section>

      <T kind="label">Send on WhatsApp</T>
      <T kind="caption">“Open WhatsApp” opens a chat with the message already typed in — press send there. Each supplier is marked sent the first time.</T>
      {e.suppliers.map((s) => <SupplierRowCard key={s.id} e={e} row={s} />)}

      <Button label={showMessage ? 'Hide the message' : 'See the message'} variant="ghost" onPress={() => setShowMessage(!showMessage)} />
      {showMessage ? <Card><T kind="small">{enquiryMessage(e, e.suppliers[0]?.name)}</T></Card> : null}
      <T kind="caption" style={{ textAlign: 'center' }}>New enquiries, editing, typing in quotes and photos: RV web.</T>
    </Screen>
  );
}
