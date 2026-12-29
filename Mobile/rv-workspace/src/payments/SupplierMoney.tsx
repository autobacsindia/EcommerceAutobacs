/**
 * On an opened supplier payment (RV web RequestCredit and SupplierRefundLine):
 *   use what the supplier owes us on it, or take the credit off again (can.credit);
 *   after we paid and the order changed: "Supplier must refund", then "Supplier refunded".
 * Accounts approves both refund steps. Every figure is the server's.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { moneyApi, supplierLedgerApi, supplyApi, type PayDetail } from '../api';
import { moneyIn } from '../api/dues';
import { ledgerFile, REFUND_METHODS, refundFields, refundProblem, type RefundDraft, type SupplierRefund, type SupplierRefundClaim } from '../api/supplierLedger';
import { MAX_ATTACHMENTS } from '../lib/attachments';
import { formatDay, istDate } from '../lib/dates';
import { cleanMoneyText, isMoney } from '../lib/payEdit';
import { Choice } from '../returns/ReturnForms';
import { Button, Field, T } from '../ui';
import { AttachmentStrip } from '../ui/Attachments';
import { DateField } from '../ui/DateField';
import { Section } from '../ui/kit';
import { showToast } from '../ui/toast';
import { ConfirmMoney } from './ConfirmMoney';
import { FileLinks } from './FileLinks';
import { Problem, Warn } from './parts';
import { useMoneySend } from './useMoneySend';
import { usePaymentSaved } from './usePaymentSaved';
import { useSlipReader } from './useSlipReader';

const said = (text: string) => showToast({ text, icon: 'checkmark-circle-outline', tone: 'ok' });
const billOf = (r: PayDetail) => r.bill ?? ((r.currency || 'INR') === 'INR' ? r.amount : r.foreignAmount ?? 0);

export function CreditOnPayment({ r }: { r: PayDetail }) {
  const cur = r.currency || 'INR';
  const sid = r.supplier?.id ?? '';
  const used = r.credit?.amount ?? 0;
  const refresh = usePaymentSaved();
  const supplier = useQuery({ queryKey: ['supplier', sid], queryFn: () => supplyApi.supplier(sid), enabled: !!sid });
  const balance = supplier.data?.credit?.find((c) => c.currency === cur && c.owed > 0);
  const [asking, setAsking] = useState<null | 'use' | 'remove'>(null);
  const send = useMoneySend({
    send: (v: 'use' | 'remove') => moneyApi.setPaymentCredit(r, v === 'use' ? { useCredit: true } : { creditToUse: 0 }),
    onSaved: async () => { setAsking(null); await Promise.all([refresh(), supplier.refetch()]); said('Saved. The figures above are up to date.'); },
    // Refused (someone changed it, or the credit is used up): read the payment and the balance again.
    onRefused: async () => { setAsking(null); await Promise.all([refresh(), supplier.refetch()]); },
  });
  const more = !!balance && used < billOf(r);
  if (!more && !used && !send.error) return null;
  const who = r.payee?.name || 'the supplier';
  return (
    <Section title="Supplier credit">
      {balance ? <T kind="small">{who} owes us {balance.owedText}{used ? ' more' : ''}.</T> : null}
      {used ? <T kind="small">This payment uses {moneyIn(cur, used)} of credit.</T> : null}
      <Problem text={send.error} />
      {asking ? (
        <ConfirmMoney question={asking === 'use' ? `Use ${who}’s credit on the ${moneyIn(cur, billOf(r))} bill, ${r.number}?` : `Take the credit off and pay ${who} the full ${moneyIn(cur, billOf(r))}?`}
          notes={[asking === 'use' && 'The server takes as much as it can and shows what is left to pay.']} yes="Yes" busy={send.busy} onBack={() => setAsking(null)} onYes={() => send.submit(asking)} />
      ) : (
        <>
          {more ? <Button label="Use supplier credit" onPress={() => setAsking('use')} /> : null}
          {used ? <Button label="Remove credit (pay the full bill)" onPress={() => setAsking('remove')} /> : null}
        </>
      )}
    </Section>
  );
}

const WHY: Record<string, string> = {
  cancelled: 'The customer cancelled after we paid.', supplier_changed: 'We changed supplier after paying this one.',
  product_changed: 'The customer took another product after we paid for this one.', out_of_stock: 'The product is out of stock after we paid for it.',
};

function ClaimForm({ r, currency, bill, onBack }: { r: PayDetail; currency: string; bill: number; onBack: () => void }) {
  const refresh = usePaymentSaved();
  const [amount, setAmount] = useState(String(bill));
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const send = useMoneySend({
    send: () => supplierLedgerApi.claim({ paymentRequestId: r.id, amount: Number(cleanMoneyText(amount)), note: note.trim() }),
    onSaved: async (e) => { await refresh(); said(`${e.amountText} sent to accounts to approve.`); onBack(); }, onRefused: () => { setAsking(false); return refresh(); },
  });
  const ok = isMoney(amount) && Number(cleanMoneyText(amount)) <= bill;
  return (
    <>
      <Field label={`How much must they give back? (${currency}, at most ${bill.toLocaleString('en-IN')})`} value={amount} onChangeText={(v) => { setAsking(false); setAmount(v); }} keyboardType="decimal-pad" />
      <Field label="Note (optional)" value={note} onChangeText={(v) => { setAsking(false); setNote(v); }} maxLength={1000} />
      <Problem text={send.error} />
      {asking ? <ConfirmMoney question={`Tell accounts ${r.payee?.name || 'the supplier'} must refund ${moneyIn(currency, Number(cleanMoneyText(amount)))} on ${r.number}?`} yes="Yes, send" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(undefined)} />
        : <><Button label="Send to accounts" variant="primary" disabled={!ok || send.busy} onPress={() => setAsking(true)} /><Button label="Back" variant="ghost" onPress={onBack} /></>}
    </>
  );
}

function RefundedForm({ r, currency, left, onBack }: { r: PayDetail; currency: string; left: number; onBack: () => void }) {
  const refresh = usePaymentSaved();
  const today = istDate();
  const [d, setD] = useState<RefundDraft>({ amount: String(left), date: today, method: 'upi', reference: '', note: '', proof: [] });
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const set = (over: Partial<RefundDraft>) => { setAsking(false); setProblem(''); setD((cur) => ({ ...cur, ...over })); };
  const slip = useSlipReader({
    files: d.proof,
    onRead: (f) => {
      setAsking(false);
      const day = f.transactionAt ? istDate(Date.parse(f.transactionAt)) : '';
      setD((cur) => ({
        ...cur, reference: cur.reference.trim() || f.reference, date: day && day <= today ? day : cur.date,
        amount: f.amount != null && currency === 'INR' && f.amount <= left ? String(f.amount) : cur.amount,
      }));
    },
  });
  const send = useMoneySend({
    send: (v: RefundDraft, key) => supplierLedgerApi.refunded(refundFields(r.id, v, slip.token, key), v.proof),
    onSaved: async (e) => { await refresh(); said(`${e.amountText} sent to accounts to approve.`); onBack(); }, onRefused: () => { setAsking(false); return refresh(); },
  });
  return (
    <>
      <T kind="small">What did the supplier give back? At most {moneyIn(currency, left)} is still to come back. A part is fine.</T>
      <Field label={`Amount (${currency})`} value={d.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" />
      <DateField label="Date it came back" value={d.date} onChange={(date) => set({ date })} max={today} />
      <Choice value={d.method} onChange={(method) => set({ method })} options={REFUND_METHODS} />
      <Field label={d.method === 'credit_note' ? 'Credit note number' : d.method === 'cash' ? 'Receipt number (optional)' : 'UTR / reference'} value={d.reference} onChangeText={(reference) => set({ reference })} autoCorrect={false} maxLength={120} />
      <AttachmentStrip label="Proof (optional)" files={d.proof} onChange={(proof) => set({ proof })} max={MAX_ATTACHMENTS} />
      {slip.state === 'reading' ? <T kind="caption">Reading the proof…</T> : slip.message ? <T kind="caption">{slip.message}</T> : null}
      <Field label="Note (optional)" value={d.note} onChangeText={(note) => set({ note })} maxLength={1000} />
      <Problem text={problem || send.error} />
      {asking ? <ConfirmMoney question={`Record that ${r.payee?.name || 'the supplier'} gave back ${moneyIn(currency, Number(cleanMoneyText(d.amount)))} on ${r.number}?`} notes={['Accounts approves it.']} yes="Yes, send" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(d)} />
        : <><Button label="Send to accounts" variant="primary" disabled={send.busy} onPress={() => { const p = refundProblem(d, left, slip.state); setProblem(p); if (!p) setAsking(true); }} /><Button label="Back" variant="ghost" onPress={onBack} /></>}
    </>
  );
}

function Claim({ r, c }: { r: PayDetail; c: SupplierRefundClaim }) {
  const [open, setOpen] = useState(false);
  const left = c.left ?? c.amount;
  const refunds = c.refunds ?? [];
  return (
    <>
      <T kind="bodyBold">Supplier must refund {moneyIn(c.currency, c.amount)}</T>
      <T kind="small">{c.status === 'approved' ? 'Approved, counted as supplier credit' : 'Waiting for accounts'}</T>
      {refunds.map((x) => (
        <View key={x.id} style={{ gap: 4 }}>
          <T kind="small">{x.status === 'approved' ? 'Refunded' : 'Refund'} {x.amountText}{x.date ? ` on ${formatDay(x.date.slice(0, 10))}` : ''}{[x.methodLabel, x.reference].filter(Boolean).length ? ` · ${[x.methodLabel, x.reference].filter(Boolean).join(' ')}` : ''} · {x.statusLabel.toLowerCase()}{x.status === 'declined' && x.decisionNote ? `: ${x.decisionNote}` : ''}</T>
          <FileLinks files={(x.files ?? []).map((f, i) => ({ id: f.id, path: ledgerFile(x.id, f.id), label: `Proof ${i + 1}`, name: f.name || 'proof.pdf', contentType: f.contentType }))} />
        </View>
      ))}
      {refunds.length ? <T kind="small">{left > 0 ? `${moneyIn(c.currency, left)} still to come back` : 'Fully refunded'}{c.refundPending ? ` · ${moneyIn(c.currency, c.refundPending)} waiting for accounts` : ''}</T> : null}
      {c.canRecordRefund ? (open ? <RefundedForm key={left} r={r} currency={c.currency} left={left} onBack={() => setOpen(false)} /> : <Button label="Supplier refunded" icon="arrow-undo-outline" onPress={() => setOpen(true)} />) : null}
    </>
  );
}

export function SupplierRefundCard({ r, refund }: { r: PayDetail; refund: SupplierRefund }) {
  const [open, setOpen] = useState(false);
  return (
    <Section title="Refund from the supplier">
      {refund.claim ? <Claim r={r} c={refund.claim} /> : (
        <>
          <T kind="small">{WHY[refund.why ?? 'cancelled'] ?? WHY.cancelled}</T>
          {!refund.savedSupplier ? <Warn>Save this supplier in the directory to record the refund they owe.</Warn>
            : !refund.canClaim ? <T kind="small">Procurement records what the supplier owes.</T>
            : open ? <ClaimForm r={r} currency={r.currency || 'INR'} bill={billOf(r)} onBack={() => setOpen(false)} /> : <Button label="Supplier must refund" icon="arrow-undo-outline" onPress={() => setOpen(true)} />}
        </>
      )}
    </Section>
  );
}
