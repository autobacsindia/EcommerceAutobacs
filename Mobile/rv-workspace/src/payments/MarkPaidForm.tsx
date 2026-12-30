/** "Mark paid" for the due day now: RV web's MarkPaidForm. Saving raises ONE expense for accounts; the server refuses a second for the same day. */
import { useState } from 'react';
import { duesApi, type Due } from '../api';
import { amountDiffers, dueBill, markPaidDraft, markPaidFields, markPaidProblem, moneyIn, type MarkPaidDraft } from '../api/dues';
import { MAX_ATTACHMENTS } from '../lib/attachments';
import { formatDay, istDate } from '../lib/dates';
import { cleanMoneyText } from '../lib/payEdit';
import { Choice } from '../returns/ReturnForms';
import { Button, Field, Segmented, T } from '../ui';
import { AttachmentStrip } from '../ui/Attachments';
import { DateField } from '../ui/DateField';
import { Section } from '../ui/kit';
import { ConfirmMoney } from './ConfirmMoney';
import { Problem } from './parts';
import { useMoneySend } from './useMoneySend';
import { useSlipReader } from './useSlipReader';

const VIA = [{ value: 'card', label: 'Card' }, { value: 'upi', label: 'UPI' }, { value: 'bank', label: 'Bank transfer' }, { value: 'auto_debit', label: 'Auto-debit' }] as const;

export function MarkPaidForm({ s, onBack, onSaved, onRefused }: { s: Due; onBack: () => void; onSaved: (next: Due) => unknown; onRefused: (e: unknown) => unknown }) {
  const today = istDate();
  const foreign = s.currency !== 'INR';
  const [d, setD] = useState<MarkPaidDraft>(() => markPaidDraft(s, today));
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const set = (over: Partial<MarkPaidDraft>) => { setAsking(false); setProblem(''); setD((cur) => ({ ...cur, ...over })); };
  const slip = useSlipReader({
    files: d.files,
    onRead: (f) => {
      setAsking(false);
      const day = f.transactionAt ? istDate(Date.parse(f.transactionAt)) : '';
      setD((cur) => ({
        ...cur, reference: cur.reference.trim() || f.reference, paidOn: day && day <= today ? day : cur.paidOn,
        rupees: foreign && f.amount ? cur.rupees.trim() || String(f.amount) : cur.rupees,
      }));
    },
  });
  const send = useMoneySend({
    send: (v: MarkPaidDraft) => duesApi.markPaid(s.id, markPaidFields(s, v), v.files), onSaved,
    onRefused: (e) => { setAsking(false); return onRefused(e); },
  });
  return (
    <Section title="Mark paid">
      <T kind="small">Due {formatDay(s.dueDate)}, {dueBill(s)}.{s.variableAmount ? ' Enter the real amount from the invoice.' : ''} Saving sends one expense to accounts to approve.</T>
      <Segmented value={d.alreadyPaid ? 'yes' : 'no'} onChange={(v) => set({ alreadyPaid: v === 'yes' })} options={[{ value: 'yes', label: 'Paid already' }, { value: 'no', label: 'Ask the admin to pay' }]} />
      <Field label={`${s.variableAmount ? 'Actual amount' : 'Amount'} (${s.currency})`} value={d.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" />
      {amountDiffers(s, d) ? <Field label="Why is it different? (e.g. late fee)" value={d.reason} onChangeText={(reason) => set({ reason })} maxLength={300} /> : null}
      {d.alreadyPaid ? (
        <>
          <Choice value={d.via} onChange={(via) => set({ via })} options={VIA} />
          <DateField label="Paid on" value={d.paidOn} onChange={(paidOn) => set({ paidOn })} max={today} />
          <Field label="Reference / UTR (optional)" value={d.reference} onChangeText={(reference) => set({ reference })} autoCorrect={false} maxLength={120} />
          {foreign ? <Field label="Rupees charged (₹), from the card or bank statement" value={d.rupees} onChangeText={(v) => set({ rupees: v })} keyboardType="decimal-pad" /> : null}
        </>
      ) : null}
      <AttachmentStrip label={s.variableAmount ? 'Attach the invoice (required)' : 'Attach the receipt'} files={d.files} onChange={(files) => set({ files })} max={MAX_ATTACHMENTS} />
      {slip.state === 'reading' ? <T kind="caption">Reading the receipt…</T> : slip.message ? <T kind="caption">{slip.message}</T> : null}
      <Field label="Note (optional)" value={d.note} onChangeText={(note) => set({ note })} multiline maxLength={500} />
      <Problem text={problem || send.error} />
      {asking ? (
        <ConfirmMoney
          question={`Send ${moneyIn(s.currency, Number(cleanMoneyText(d.amount)))} for ${s.name} to accounts, ${d.alreadyPaid ? `as paid on ${formatDay(d.paidOn)}` : 'for the admin to pay'}?`}
          notes={[d.alreadyPaid && foreign && `${moneyIn('INR', Number(cleanMoneyText(d.rupees)))} was charged.`]} yes="Yes, send" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(d)} />
      ) : (
        <>
          <Button label="Send to accounts" variant="primary" disabled={send.busy} onPress={() => { const p = markPaidProblem(s, d); setProblem(p); if (!p) setAsking(true); }} />
          <Button label="Back" variant="ghost" disabled={send.busy} onPress={onBack} />
        </>
      )}
    </Section>
  );
}
