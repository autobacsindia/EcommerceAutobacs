/** One supplier credit entry: what, how much, why, who and its changes, with Approve, Decline, Cancel and Edit when the server allows. */
import { useState } from 'react';
import { View } from 'react-native';
import { errorMessage, supplierLedgerApi, type LedgerEntry } from '../api';
import { entryEditBody, entryEditDraft, entryEditProblem, isDated, ledgerFile, type EntryEditDraft } from '../api/supplierLedger';
import { formatDay, formatWhen, istDate } from '../lib/dates';
import { changedMeanwhile } from '../lib/moneySend';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { ReasonBox } from '../ui/kit';
import { showToast } from '../ui/toast';
import { ConfirmMoney } from './ConfirmMoney';
import { FileLinks } from './FileLinks';
import { Problem, Warn } from './parts';
import { useMoneySend } from './useMoneySend';
import { usePaymentSaved } from './usePaymentSaved';

const said = (text: string) => showToast({ text, icon: 'checkmark-circle-outline', tone: 'ok' });

function EditEntry({ e, onBack, onDone, onMoved }: { e: LedgerEntry; onBack: () => void; onDone: () => void; onMoved: (err: unknown) => unknown }) {
  const approved = e.status === 'approved';
  const dated = isDated(e);
  const refresh = usePaymentSaved();
  const [d, setD] = useState<EntryEditDraft>(() => entryEditDraft(e));
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const set = (over: Partial<EntryEditDraft>) => { setAsking(false); setProblem(''); setD((cur) => ({ ...cur, ...over })); };
  const send = useMoneySend({
    send: (v: EntryEditDraft, id) => supplierLedgerApi.edit(e.id, entryEditBody(e, v, id)),
    onSaved: async (out) => {
      await refresh();
      said(out.correction ? `Correction of ${out.correction.amountText} sent to accounts to approve.` : approved ? 'Saved.' : 'Saved. Still waiting for accounts.');
      onDone();
    },
    onRefused: (err) => { setAsking(false); return changedMeanwhile(err) ? onMoved(err) : undefined; },
  });
  return (
    <View style={{ gap: spacing.sm }}>
      {approved ? <T kind="small">This entry is approved, so it is not rewritten. A new amount becomes a correction for the difference, which accounts approves. 0 cancels it out.</T> : null}
      {!approved && dated ? <Field label="Currency" value={d.currency} onChangeText={(v) => set({ currency: v.toUpperCase() })} autoCapitalize="characters" maxLength={3} /> : null}
      <Field label={`${approved ? 'Correct amount' : 'Amount'} (${e.currency})`} value={d.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" />
      {!approved && dated ? <DateField label="Date" value={d.date} onChange={(date) => set({ date })} max={istDate()} /> : null}
      {dated ? <Field label="UTR / reference" value={d.reference} onChangeText={(reference) => set({ reference })} autoCorrect={false} maxLength={120} /> : null}
      <Field label="Note" value={d.note} onChangeText={(note) => set({ note })} multiline maxLength={1000} />
      <Field label="Why are you changing it?" value={d.reason} onChangeText={(reason) => set({ reason })} multiline maxLength={1000} />
      <Problem text={problem || send.error} />
      {asking ? <ConfirmMoney question={`Save ${e.kindLabel.toLowerCase()} for ${e.supplier.name} as ${d.currency} ${d.amount}?`} notes={[approved && 'A new amount waits for accounts.']} yes="Yes, save" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(d)} />
        : <><Button label="Save changes" variant="primary" disabled={send.busy} onPress={() => { const p = entryEditProblem(e, d); setProblem(p); if (!p) setAsking(true); }} /><Button label="Back" variant="ghost" disabled={send.busy} onPress={onBack} /></>}
    </View>
  );
}

export function LedgerEntryCard({ e, showSupplier }: { e: LedgerEntry; showSupplier?: boolean }) {
  const refresh = usePaymentSaved();
  const [mode, setMode] = useState<null | 'approve' | 'decline' | 'cancel' | 'edit'>(null);
  const [moved, setMoved] = useState('');
  // Changed meanwhile: the lists are read again, so this card shows the entry as it is now.
  const onMoved = async (err: unknown) => { await refresh(); setMode(null); setMoved(errorMessage(err)); };
  const act = useMoneySend({
    send: (v: { action: 'approve' | 'decline' | 'cancel'; note: string }) => supplierLedgerApi.decide(e, v.action, v.note),
    onSaved: async (next) => { setMode(null); setMoved(''); await refresh(); said(`${next.kindLabel} ${next.amountText}: ${next.statusLabel.toLowerCase()}.`); },
    onRefused: (err) => (changedMeanwhile(err) ? onMoved(err) : undefined),
  });
  const open = (m: typeof mode) => { act.reset(); setMoved(''); setMode(m); };
  const about = [
    e.paymentRequest && `payment ${e.paymentRequest.number}`, e.link?.paymentRequest && `about payment ${e.link.paymentRequest.number}`, e.order && `order ${e.order.number}`,
    e.link?.order && e.link.order.id !== e.order?.id && `order ${e.link.order.number}`, ...(e.link?.products ?? []).map((p) => p.name),
    e.date && `dated ${formatDay(e.date.slice(0, 10))}`, e.methodLabel && `by ${e.methodLabel}`, e.reference && `ref ${e.reference}`,
  ].filter(Boolean).join(' · ');
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <T kind="bodyBold" style={{ flex: 1 }}>{showSupplier ? `${e.supplier.name}: ` : ''}{e.kindLabel}</T>
        <T kind="bodyBold" style={{ color: e.status !== 'approved' ? colors.muted : e.signedAmount > 0 ? colors.green : colors.ink }}>{e.signedAmount > 0 ? '+' : '−'}{e.amountText}</T>
      </View>
      <View style={{ flexDirection: 'row' }}><Chip label={e.statusLabel} tone={e.status === 'approved' ? 'ok' : e.status === 'declined' ? 'bad' : e.status === 'pending' ? 'warn' : 'grey'} /></View>
      {about ? <T kind="small">{about}</T> : null}
      {e.correctionOf ? <T kind="caption">Corrects a “{e.correctionOf.kindLabel}” entry</T> : null}
      {e.note ? <T kind="small">{e.note}</T> : null}
      {e.correctedAmountText ? <T kind="small">Corrected to {e.correctedAmountText}</T> : null}
      {e.correctionPending ? <T kind="caption" style={{ color: colors.warn }}>A correction is waiting for accounts</T> : null}
      <T kind="caption">{e.createdByName || 'System'} · {formatWhen(e.createdAt)}{e.decidedByName && e.status !== 'pending' ? ` · ${e.statusLabel.toLowerCase()} by ${e.decidedByName}` : ''}{e.decisionNote ? `: ${e.decisionNote}` : ''}</T>
      {e.edits.map((x, i) => <T key={i} kind="caption">{x.byName}, {formatWhen(x.at)}: {x.changes.map((c) => `${c.field} was ${c.from || 'empty'}, now ${c.to || 'empty'}`).join('; ')}. Reason: {x.reason}</T>)}
      <FileLinks files={(e.files ?? []).map((f, i) => ({ id: f.id, path: ledgerFile(e.id, f.id), label: `Proof ${i + 1}`, name: f.name || 'proof.pdf', contentType: f.contentType }))} />
      {moved ? <Warn>{`${moved} This is how it is now.`}</Warn> : null}
      {mode === 'edit' ? <EditEntry key={e.rev} e={e} onBack={() => setMode(null)} onDone={() => setMode(null)} onMoved={onMoved} />
        : mode === 'approve' ? <ConfirmMoney question={`Approve ${e.kindLabel.toLowerCase()}, ${e.amountText}, for ${e.supplier.name}?`} notes={['It changes what they owe us.']} yes="Yes, approve" busy={act.busy} onBack={() => setMode(null)} onYes={() => act.submit({ action: 'approve', note: '' })} />
        : mode === 'cancel' ? <ConfirmMoney question={`Cancel ${e.kindLabel.toLowerCase()}, ${e.amountText}, for ${e.supplier.name}?`} yes="Yes, cancel it" danger busy={act.busy} onBack={() => setMode(null)} onYes={() => act.submit({ action: 'cancel', note: '' })} />
        : mode === 'decline' ? <ReasonBox label="Why is it declined? (procurement sees this)" confirmLabel="Decline" busy={act.busy} onCancel={() => setMode(null)} onConfirm={(note) => act.submit({ action: 'decline', note })} />
        : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {e.can.approve ? <Button label="Approve" variant="primary" onPress={() => open('approve')} /> : null}
            {e.can.decline ? <Button label="Decline" onPress={() => open('decline')} /> : null}
            {e.can.cancel ? <Button label="Cancel" onPress={() => open('cancel')} /> : null}
            {e.can.edit ? <Button label="Edit" icon="create-outline" onPress={() => open('edit')} /> : null}
          </View>
        )}
      <Problem text={moved ? '' : act.error} />
    </Card>
  );
}
