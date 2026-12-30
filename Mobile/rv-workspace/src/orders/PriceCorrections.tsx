/**
 * Money sent back on an order the customer keeps: a missed offer, a wrong price, a
 * delivery fee (RV web's OrderPriceCorrections, same routes). Raise, approve or
 * reject, then record how it was paid. Nothing is sent to the customer from here.
 *
 * The server works out what each line can still be sent back and who may do what
 * (`can`, `canRaise`). As on RV web, the admin approves and rejects; raising,
 * recording the payout and cancelling are done by Accounts.
 *
 * Twice is once: a raised correction carries one clientKey per open form, approve
 * and pay answer with the record already saved, reject and cancel are refused (409).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { clientId, orderMoneyApi, type CorrectionForm, type CorrectionPayout, type PriceCorrection, type PriceCorrections } from '../api';
import { CORRECTION_STATUS, correctionPayoutProblem, correctionProblem, correctionTargets, DELIVERY_FEE } from '../api/orderMoney';
import { useMe } from '../auth/session';
import { formatDay, formatWhen, istDate } from '../lib/dates';
import { rupees } from '../lib/format';
import { APPROVALS_KEY, CORRECTION_QUEUE_KEY, HOME_KEY, orderWorkKey, priceCorrectionsKey, productChangesKey } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Chip, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { Section } from '../ui/kit';
import { Actions, ActionText, Box, Choices, ConfirmMoney, ReasonAction, useMoneyAction } from './moneyParts';

const day = (iso: string) => formatDay(istDate(new Date(iso)));
const forWhat = (c: PriceCorrection) => (c.deliveryFee ? 'Delivery fees' : c.lineName || 'Product');

/** Approve / reject / record payout / cancel on one correction, each only when the server's `can` says so. */
export function CorrectionActions({ orderId, customer, c, methods = [], queue = false }: {
  orderId: string; customer: string; c: PriceCorrection; methods?: { value: string; label: string }[];
  /** On the approvals list: that list is the record to read again. */
  queue?: boolean;
}) {
  const overseer = useMe().role === 'admin';
  const [step, setStep] = useState<null | 'approve' | 'reject' | 'cancel' | 'pay' | 'payConfirm'>(null);
  const [pay, setPay] = useState<CorrectionPayout>(() => ({ method: methods.some((m) => m.value === 'bank_transfer') ? 'bank_transfer' : methods[0]?.value ?? '', reference: '', paidAt: istDate(), creditNoteNo: '' }));
  const common = {
    records: [queue ? CORRECTION_QUEUE_KEY : priceCorrectionsKey(orderId)],
    also: [queue ? priceCorrectionsKey(orderId) : CORRECTION_QUEUE_KEY, orderWorkKey(orderId), productChangesKey(orderId), APPROVALS_KEY, HOME_KEY],
    onDone: () => setStep(null),
  };
  const approve = useMoneyAction<void, PriceCorrection>({ ...common, send: () => orderMoneyApi.approveCorrection(orderId, c.id), done: (r) => `${rupees(r.amount)} approved` });
  const reject = useMoneyAction({ ...common, send: (note: string) => orderMoneyApi.rejectCorrection(orderId, c.id, note), done: 'Rejected' });
  const cancel = useMoneyAction({ ...common, send: (reason: string) => orderMoneyApi.cancelCorrection(orderId, c.id, reason), done: 'Cancelled' });
  const record = useMoneyAction({ ...common, send: (f: CorrectionPayout) => orderMoneyApi.payCorrection(orderId, c.id, f), done: 'Payout recorded' });
  const open = (to: typeof step) => { for (const a of [approve, reject, cancel, record]) a.clear(); setStep(to); };
  const mayPay = c.can.pay && !overseer && methods.length > 0;
  const mayCancel = c.can.cancel && !overseer;
  const methodName = methods.find((m) => m.value === pay.method)?.label ?? '';
  const problem = correctionPayoutProblem(pay);

  if (step === 'approve' && c.can.approve) {
    return (
      <ConfirmMoney
        title="Approve this money back?"
        rows={[['Amount', rupees(c.amount)], ['To', customer], ['For', `${forWhat(c)} · ${c.reasonLabel}`]]}
        note="Nothing is sent now. Accounts then sends it and records how it went back."
        act={approve}
        label="Yes, approve"
        onConfirm={() => void approve.run()}
        onBack={() => setStep(null)}
      />
    );
  }
  if (step === 'reject' && c.can.reject) return <ReasonAction act={reject} label="Why is it rejected?" confirmLabel="Reject" onBack={() => setStep(null)} />;
  if (step === 'cancel' && mayCancel) return <ReasonAction act={cancel} label="Why is it cancelled?" confirmLabel="Cancel it" onBack={() => setStep(null)} />;
  if (step === 'pay' && mayPay) {
    return (
      <Box title={`Record how ${rupees(c.amount)} went back`} hint="Nothing is sent from here.">
        <Choices label="How" options={methods} value={pay.method} onChange={(method) => setPay({ ...pay, method })} />
        <Field
          label={pay.method === 'razorpay' ? 'Razorpay refund id (starts with rfnd_)' : 'Reference (UTR, cheque or receipt number)'}
          value={pay.reference} onChangeText={(reference) => setPay({ ...pay, reference })} maxLength={120} autoCapitalize="none" autoCorrect={false}
        />
        <DateField label="Day the money went back" value={pay.paidAt} onChange={(paidAt) => setPay({ ...pay, paidAt })} max={istDate()} />
        <Field label="Credit note number (optional)" value={pay.creditNoteNo} onChangeText={(creditNoteNo) => setPay({ ...pay, creditNoteNo })} maxLength={60} autoCapitalize="characters" />
        {problem && pay.reference ? <T kind="caption">{problem}</T> : null}
        <Actions act={record} label="Continue" onPress={() => setStep('payConfirm')} onBack={() => setStep(null)} disabled={!!problem} backLabel="Cancel" />
      </Box>
    );
  }
  if (step === 'payConfirm' && mayPay) {
    return (
      <ConfirmMoney
        title="Record this payout?"
        rows={[['Amount', rupees(c.amount)], ['Paid to', customer], ['How', methodName], ['Reference', pay.reference.trim()], ['Paid on', formatDay(pay.paidAt)], ['Credit note', pay.creditNoteNo.trim()]]}
        note="Only if the customer already has this money. Nothing is sent from here."
        act={record}
        label="Yes, record it"
        onConfirm={() => void record.run(pay)}
        onBack={() => setStep('pay')}
      />
    );
  }
  return (
    <View style={{ gap: spacing.sm }}>
      {[approve, reject, cancel, record].map((a, i) => <ActionText key={i} act={a} />)}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {c.can.reject ? <Button label="Reject" variant="danger" onPress={() => open('reject')} style={{ flexGrow: 1 }} /> : null}
        {mayCancel ? <Button label="Cancel" onPress={() => open('cancel')} style={{ flexGrow: 1 }} /> : null}
        {c.can.approve ? <Button label="Approve" variant="primary" onPress={() => open('approve')} style={{ flexGrow: 1 }} /> : null}
        {mayPay ? <Button label="Record payout" variant="primary" onPress={() => open('pay')} style={{ flexGrow: 1 }} /> : null}
      </View>
    </View>
  );
}

function RaiseForm({ orderId, customer, view, onClose }: { orderId: string; customer: string; view: PriceCorrections; onClose: () => void }) {
  const targets = correctionTargets(view);
  // One key for this open form: every press and every retry carries it.
  const [clientKey] = useState(clientId);
  const [sure, setSure] = useState(false);
  const [f, setF] = useState<CorrectionForm>({ target: targets.find((t) => t.max > 0)?.value ?? '', reason: view.reasons[0]?.value ?? '', amount: '', note: '' });
  const raise = useMoneyAction({
    send: (form: CorrectionForm) => orderMoneyApi.raiseCorrection(orderId, form, clientKey),
    records: [priceCorrectionsKey(orderId)], also: [CORRECTION_QUEUE_KEY, orderWorkKey(orderId), APPROVALS_KEY, HOME_KEY],
    // The server's amount: a retry answers with what was saved the first time.
    done: (r) => `${rupees(r.amount)} sent for approval`, onDone: onClose,
  });
  const target = targets.find((t) => t.value === f.target);
  const fee = f.target === DELIVERY_FEE;
  const problem = correctionProblem(f, view);

  if (sure) {
    return (
      <ConfirmMoney
        title="Ask to send this money back?"
        rows={[['Amount', rupees(Number(f.amount))], ['To', customer], ['For', target?.name ?? ''], ['Reason', fee ? '' : view.reasons.find((r) => r.value === f.reason)?.label ?? ''], ['Note', f.note.trim()]]}
        note="It goes for approval first. Nothing is sent to the customer yet."
        act={raise}
        label="Send for approval"
        onConfirm={() => void raise.run(f)}
        onBack={() => setSure(false)}
      />
    );
  }
  return (
    <Box title="Send money back">
      <Choices label="For" options={targets.map((t) => ({ value: t.value, label: `${t.name} (up to ${rupees(t.max)})`, disabled: t.max <= 0 }))} value={f.target} onChange={(v) => setF({ ...f, target: v })} />
      {fee ? null : <Choices label="Reason" options={view.reasons} value={f.reason} onChange={(reason) => setF({ ...f, reason })} />}
      <Field label={`Amount in rupees, GST included${target ? ` (up to ${rupees(target.max)})` : ''}`} value={f.amount} onChangeText={(amount) => setF({ ...f, amount })} keyboardType="decimal-pad" maxLength={12} />
      <Field label="Note (staff only, at least 5 characters)" value={f.note} onChangeText={(note) => setF({ ...f, note })} multiline maxLength={500} />
      {problem && f.amount ? <T kind="caption">{problem}</T> : null}
      <ActionText act={raise} />
      <Actions act={raise} label="Continue" onPress={() => setSure(true)} onBack={onClose} disabled={!!problem} backLabel="Cancel" />
    </Box>
  );
}

export function PriceCorrectionsCard({ orderId, customer }: { orderId: string; customer: string }) {
  const overseer = useMe().role === 'admin';
  const [raising, setRaising] = useState(false);
  const q = useQuery({ queryKey: priceCorrectionsKey(orderId), queryFn: () => orderMoneyApi.priceCorrections(orderId), retry: 0 });
  // Not this person's to see, or an older server: show nothing, as on RV web.
  if (!Array.isArray(q.data?.corrections)) return null;
  const v = q.data;
  const mayRaise = !overseer && (v.canRaise || !!v.canRaiseFees);
  if (!mayRaise && !v.corrections.length) return null;
  return (
    <Section title="Money sent back">
      <T kind="caption">Price corrections and delivery fee refunds on this live order.</T>
      {v.corrections.map((c, i) => {
        const status = CORRECTION_STATUS[c.status] ?? { label: c.status, tone: 'grey' as const };
        return (
          <View key={c.id} style={{ gap: 6, paddingTop: i ? spacing.sm : 0, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
            <T kind="bodyBold">{rupees(c.amount)} · {c.reasonLabel} · {forWhat(c)}</T>
            <Chip label={status.label} tone={status.tone} />
            <T kind="caption">Raised by {c.raisedByName || 'someone'}{c.raisedAt ? ` on ${day(c.raisedAt)}` : ''}</T>
            {c.note ? <T kind="small">{c.note}</T> : null}
            {c.decidedByName ? <T kind="caption">Decided by {c.decidedByName}{c.decisionNote ? `: ${c.decisionNote}` : ''}</T> : null}
            {c.cancelReason ? <T kind="caption">Cancelled: {c.cancelReason}</T> : null}
            {c.payout ? (
              <T kind="caption">
                Paid by {c.payout.methodLabel}, ref {c.payout.reference}{c.payout.paidAt ? `, on ${day(c.payout.paidAt)}` : ''}{c.payout.recordedByName ? `. Recorded by ${c.payout.recordedByName}` : ''}{c.creditNoteNo ? `. Credit note ${c.creditNoteNo}` : ''}
              </T>
            ) : null}
            <CorrectionActions orderId={orderId} customer={customer} c={c} methods={v.payoutMethods} />
          </View>
        );
      })}
      {raising && mayRaise ? <RaiseForm orderId={orderId} customer={customer} view={v} onClose={() => setRaising(false)} /> : null}
      {mayRaise && !raising ? <Button label="Send money back" icon="return-up-back-outline" onPress={() => setRaising(true)} /> : null}
    </Section>
  );
}

/** One waiting correction on the approvals list. */
export function QueuedCorrection({ orderId, customer, c }: { orderId: string; customer: string; c: PriceCorrection }) {
  return (
    <View style={{ gap: 6 }}>
      <T kind="bodyBold">{rupees(c.amount)} back · {forWhat(c)} · {c.reasonLabel}</T>
      <T kind="caption">Raised by {c.raisedByName || 'someone'}{c.raisedAt ? ` · ${formatWhen(c.raisedAt)}` : ''}</T>
      {c.note ? <T kind="small">{c.note}</T> : null}
      <CorrectionActions orderId={orderId} customer={customer} c={c} queue />
    </View>
  );
}
