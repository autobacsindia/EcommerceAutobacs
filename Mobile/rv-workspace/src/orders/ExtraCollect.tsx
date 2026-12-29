/**
 * Collecting an approved extra charge, cancelling it, and sending it back (RV web's
 * ExtraChargeCard, same routes). Each shows only when the server's `can` says so,
 * and each is a last look at the amount and the person before anything is sent.
 *   Send payment link   Razorpay sends it by SMS and email; one live link at a time
 *   Paid by bank        goes to Accounts to check; the link is cancelled
 *   Refund              admin: through Razorpay, or one already paid back outside
 */
import { useState } from 'react';
import { Share } from 'react-native';
import type { QueryKey } from '@tanstack/react-query';
import { orderMoneyApi, type ExtraCharge, type Frame } from '../api';
import { methodLabel, newPaidOutside, paidOutsideProblem, type PaidOutside } from '../api/orderMoney';
import { MAX_ATTACHMENTS } from '../lib/attachments';
import { addDays, formatDay, formatWhen, istDate } from '../lib/dates';
import { transferProblem, type TransferDraft } from '../lib/deal';
import { rupees } from '../lib/format';
import { onTrip } from '../settings/lockRules';
import { colors } from '../theme';
import { Button, Field, T } from '../ui';
import { AttachmentStrip } from '../ui/Attachments';
import { DateField } from '../ui/DateField';
import { Actions, ActionText, Box, ConfirmMoney, PaidOutsideFields, useMoneyAction } from './moneyParts';

type Extra = Omit<ExtraCharge, 'salesPerson'>;
export type CollectStep = 'link' | 'bank' | 'cancel' | 'refund' | 'refundOutside';
const STEPS: readonly string[] = ['link', 'bank', 'cancel', 'refund', 'refundOutside'];
export const isCollectStep = (s: string | null): s is CollectStep => !!s && STEPS.includes(s);

export function mayCollect(x: Pick<Extra, 'can' | 'paidVia'>, step: CollectStep): boolean {
  const can = x.can ?? {};
  switch (step) {
    case 'link': return !!can.sendLink;
    case 'bank': return !!can.recordBank;
    case 'cancel': return !!can.cancel;
    // Only money that came through Razorpay can go back through it.
    case 'refund': return !!can.refund && x.paidVia === 'razorpay';
    case 'refundOutside': return !!can.refund;
  }
}

type Common = { records: readonly QueryKey[]; also: readonly QueryKey[]; onDone: () => void };
export function useCollect(x: Extra, common: Common) {
  const link = useMoneyAction({ ...common, send: (_: void) => orderMoneyApi.sendExtraLink(x.id), done: 'Payment link sent' });
  const bank = useMoneyAction({ ...common, send: (v: { d: TransferDraft; files: Frame[] }) => orderMoneyApi.recordExtraTransfer(x.id, x.amount, v.d, v.files), done: 'Sent to Accounts to check' });
  const cancel = useMoneyAction({ ...common, send: (_: void) => orderMoneyApi.cancelExtra(x.id), done: 'Extra charge cancelled' });
  const refund = useMoneyAction({
    ...common, send: (_: void) => orderMoneyApi.refundExtraByRazorpay(x.id),
    done: (r: ExtraCharge) => (r.refund?.status === 'completed' ? 'Refunded' : 'Refund sent to Razorpay'),
  });
  const outside = useMoneyAction({ ...common, send: (f: PaidOutside) => orderMoneyApi.refundExtraOutside(x.id, f), done: 'Refund recorded' });
  return { link, bank, cancel, refund, outside, all: [link, bank, cancel, refund, outside] };
}

export function CollectButtons({ x, open }: { x: Extra; open: (s: CollectStep) => void }) {
  const grow = { flexGrow: 1 } as const;
  return (
    <>
      {mayCollect(x, 'link') ? <Button label="Send payment link" variant="primary" icon="link-outline" onPress={() => open('link')} style={grow} /> : null}
      {mayCollect(x, 'bank') ? <Button label="Customer paid by bank" icon="business-outline" onPress={() => open('bank')} style={grow} /> : null}
      {mayCollect(x, 'refund') ? <Button label="Refund by Razorpay" variant="danger" onPress={() => open('refund')} style={grow} /> : null}
      {mayCollect(x, 'refundOutside') ? <Button label="Record a refund paid outside" onPress={() => open('refundOutside')} style={grow} /> : null}
      {mayCollect(x, 'cancel') ? <Button label="Cancel it" variant="danger" onPress={() => open('cancel')} style={grow} /> : null}
    </>
  );
}

/** The live link, to share again, and a bank transfer Accounts is checking. */
export function PayLink({ x }: { x: Extra }) {
  const [error, setError] = useState('');
  if (x.bankTransferPending) return <T kind="small">The customer’s bank transfer is with Accounts to check.</T>;
  if (!x.payUrl) return null;
  return (
    <Box title="Payment link" hint={x.payBy ? `Works until ${formatWhen(x.payBy)}` : undefined}>
      <T kind="small" selectable>{x.payUrl}</T>
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <Button
        label="Share the link" icon="share-outline"
        onPress={() => { setError(''); onTrip(() => Share.share({ message: `${rupees(x.amount)} extra for order ${x.orderNumber}: ${x.payUrl}` })).catch(() => setError('Could not open the share menu.')); }}
      />
    </Box>
  );
}

function BankForm({ x, act, onClose }: { x: Extra; act: ReturnType<typeof useCollect>['bank']; onClose: () => void }) {
  const today = istDate();
  const [d, setD] = useState<TransferDraft>({ reference: '', paidOn: today, note: '' });
  const [files, setFiles] = useState<Frame[]>([]);
  const [sure, setSure] = useState(false);
  const problem = transferProblem(d, files.length);
  if (sure) {
    return (
      <ConfirmMoney
        title={`Send ${rupees(x.amount)} to Accounts to check?`}
        rows={[['Amount', rupees(x.amount)], ['Paid by', x.customer.name], ['Reference', d.reference.trim()], ['Paid on', formatDay(d.paidOn)], ['Note', d.note.trim()]]}
        note="It stays unpaid until Accounts finds the money in the bank. Any payment link for it is cancelled, so the customer cannot pay twice."
        act={act} label="Send to Accounts" onConfirm={() => void act.run({ d, files })} onBack={() => setSure(false)}
      />
    );
  }
  return (
    <Box title={`Customer paid ${rupees(x.amount)} by bank or UPI`}>
      <Field label="UTR / bank or UPI reference" value={d.reference} onChangeText={(reference) => setD({ ...d, reference })} autoCapitalize="characters" autoCorrect={false} maxLength={40} />
      <DateField label="Day the customer paid" value={d.paidOn} onChange={(paidOn) => setD({ ...d, paidOn })} min={addDays(today, -90)} max={today} />
      <Field label="Note for Accounts (optional)" value={d.note} onChangeText={(note) => setD({ ...d, note })} multiline maxLength={500} />
      <AttachmentStrip label="Payment receipt: screenshot or PDF" files={files} onChange={setFiles} max={MAX_ATTACHMENTS} />
      {problem ? <T kind="caption">{problem}</T> : null}
      <ActionText act={act} />
      <Actions act={act} label="Continue" onPress={() => setSure(true)} onBack={onClose} disabled={!!problem} backLabel="Cancel" />
    </Box>
  );
}

function OutsideForm({ x, act, onClose }: { x: Extra; act: ReturnType<typeof useCollect>['outside']; onClose: () => void }) {
  const [f, setF] = useState(newPaidOutside);
  const [sure, setSure] = useState(false);
  const problem = paidOutsideProblem(f);
  if (sure) {
    return (
      <ConfirmMoney
        title={`Record a refund of ${rupees(x.amount)}?`}
        rows={[['Amount', rupees(x.amount)], ['Paid to', x.customer.name], ['How', methodLabel(f.offlineMethod)], ['Reference', f.reference.trim()], ['Paid on', formatDay(f.paidAt)]]}
        note="This only records money that has already gone back. It sends nothing, and it cannot be undone here."
        act={act} label="Record it" danger onConfirm={() => void act.run(f)} onBack={() => setSure(false)}
      />
    );
  }
  return (
    <Box title={`Refund of ${rupees(x.amount)} already paid back`}>
      <PaidOutsideFields value={f} onChange={setF} />
      {problem ? <T kind="caption">{problem}</T> : null}
      <ActionText act={act} />
      <Actions act={act} label="Continue" onPress={() => setSure(true)} onBack={onClose} disabled={!!problem} backLabel="Cancel" />
    </Box>
  );
}

export function CollectForm({ x, step, acts, onClose }: { x: Extra; step: CollectStep; acts: ReturnType<typeof useCollect>; onClose: () => void }) {
  if (step === 'bank') return <BankForm x={x} act={acts.bank} onClose={onClose} />;
  if (step === 'refundOutside') return <OutsideForm x={x} act={acts.outside} onClose={onClose} />;
  const who: [string, string][] = [['Amount', rupees(x.amount)], ['Customer', x.customer.name], ['Order', x.orderNumber], ['For', x.reason]];
  if (step === 'link') {
    return (
      <ConfirmMoney title={`Send a payment link for ${rupees(x.amount)}?`} rows={who} note="Razorpay sends it to the customer by SMS and email. You can share it on WhatsApp too."
        act={acts.link} label="Send the link" onConfirm={() => void acts.link.run()} onBack={onClose} />
    );
  }
  if (step === 'refund') {
    return (
      <ConfirmMoney title={`Send ${rupees(x.amount)} back through Razorpay?`} rows={who} note="The money goes back to the way the customer paid. This cannot be undone."
        act={acts.refund} label="Send the refund" danger onConfirm={() => void acts.refund.run()} onBack={onClose} />
    );
  }
  return (
    <ConfirmMoney title={`Cancel this ${rupees(x.amount)} extra charge?`} rows={who} note="Its payment link stops working. A new one can be asked for later."
      act={acts.cancel} label="Cancel the charge" danger onConfirm={() => void acts.cancel.run()} onBack={onClose} />
  );
}
