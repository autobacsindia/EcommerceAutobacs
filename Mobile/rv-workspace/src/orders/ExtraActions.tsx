/**
 * What may be done to an extra charge beyond approving it (RV web's ExtraChargeCard +
 * RecordReceivedForm, same routes), each only when the server's `can` says so:
 *   Edit             while Accounts has not decided yet
 *   Edit (received)  money paid outside the website: guarded by the entry's rev
 *   Void             a wrong "money received" entry; it stops counting
 *   New price        a paid extra shows as the product's new price instead
 *   Receipt          the paid extra's PDF
 *   Cancel, payment link, "customer paid by bank", refund: ExtraCollect.tsx
 * GST, totals, margin and points are worked out again by the server.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, type QueryKey } from '@tanstack/react-query';
import { deskApi, errorMessage, orderMoneyApi, type ExtraCharge, type ExtraEdit, type ReceivedEdit } from '../api';
import { deskPaths } from '../api/desk';
import { extraEditProblem, MAX_RECEIVED_PROOF, newReceivedProblem, RECEIVED_PURPOSES, receivedEditProblem } from '../api/orderMoney';
import { formatDay, formatWhen, istDate } from '../lib/dates';
import { rupees } from '../lib/format';
import { openPdf } from '../lib/openPdf';
import { APPROVALS_KEY, EXTRA_RECEIVED_KEY, EXTRAS_KEY, HOME_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { PhotoStrip } from './dispatchParts';
import { CollectButtons, CollectForm, isCollectStep, mayCollect, PayLink, useCollect, type CollectStep } from './ExtraCollect';
import { Actions, ActionText, Box, Choices, ConfirmMoney, ReasonAction, useMoneyAction } from './moneyParts';

type Extra = Omit<ExtraCharge, 'salesPerson'>;
const isPriceChange = (x: Extra) => !!x.received && x.paidVia !== 'received_outside';

/** The order's product lines, read when a form needs to name one. */
function useLines(orderId?: string) {
  return useQuery({ queryKey: ['order', orderId ?? '', 'extra-lines'], queryFn: () => orderMoneyApi.extraLines(orderId!), enabled: !!orderId, retry: 0 });
}

/** What happened to it: decision, payment, refund, edit, void. */
export function ExtraFacts({ x }: { x: Extra }) {
  const lines = [
    x.received ? [x.received.purposeLabel, x.received.item?.name, x.received.gst > 0 ? `GST ${rupees(x.received.gst)} inside` : 'no GST'].filter(Boolean).join(' · ') : '',
    x.received && !isPriceChange(x) ? [`Customer paid on ${formatDay(istDate(new Date(x.received.on)))}`, x.received.reference ? `UTR ${x.received.reference}` : ''].filter(Boolean).join(' · ') : '',
    x.decidedAt ? `${x.status === 'rejected' ? 'Rejected' : 'Approved'} by ${x.decidedBy || 'staff'} · ${formatWhen(x.decidedAt)}${x.decisionNote ? `. ${x.decisionNote}` : ''}` : '',
    x.paidAt && (!x.received || isPriceChange(x)) ? `Paid ${formatWhen(x.paidAt)} by ${x.paidVia === 'bank_transfer' ? 'bank transfer' : 'Razorpay'}` : '',
    x.edited ? `Edited by ${x.edited.by || 'staff'} · ${formatWhen(x.edited.at)}` : '',
    x.voided ? `Voided by ${x.voided.by}. ${x.voided.reason}` : '',
    x.refund?.dueReason ? `Refund: ${x.refund.dueReason}` : '',
    x.refund?.status === 'completed' ? ['Refunded', x.refund.completedAt ? formatWhen(x.refund.completedAt) : '', x.refund.reference].filter(Boolean).join(' · ') : '',
  ].filter(Boolean);
  return (
    <>
      {lines.map((l) => <T key={l} kind="caption">{l}</T>)}
      {x.refund?.failureReason ? <T kind="small" style={{ color: colors.bad }}>{x.refund.failureReason}</T> : null}
    </>
  );
}

function EditForm({ x, act, onClose }: { x: Extra; act: ReturnType<typeof useMoneyAction<ExtraEdit, ExtraCharge>>; onClose: () => void }) {
  const [f, setF] = useState<ExtraEdit>({ amount: String(x.amount), reason: x.reason, editReason: '' });
  const problem = extraEditProblem(f);
  return (
    <Box title="Change this request" hint="Accounts has not decided it yet. Nothing is charged by saving.">
      <Field label="Amount in rupees" value={f.amount} onChangeText={(amount) => setF({ ...f, amount })} keyboardType="decimal-pad" maxLength={12} />
      <Field label="Reason" value={f.reason} onChangeText={(reason) => setF({ ...f, reason })} multiline maxLength={500} />
      <Field label="Why you are changing it (kept in the history)" value={f.editReason} onChangeText={(editReason) => setF({ ...f, editReason })} maxLength={500} />
      {problem && f.editReason ? <T kind="caption">{problem}</T> : null}
      <ActionText act={act} />
      <Actions act={act} label="Save" onPress={() => void act.run(f)} onBack={onClose} disabled={!!problem} backLabel="Cancel" />
    </Box>
  );
}

/** Changes the entry `x`, or (without one) adds money the customer has already paid outside the website. */
export function ReceivedForm({ x, orderId, customer, act, onClose }: {
  x?: Extra; orderId?: string; customer: string; act: ReturnType<typeof useMoneyAction<ReceivedEdit, ExtraCharge>>; onClose: () => void;
}) {
  const was = x?.received;
  const lines = useLines(orderId);
  // The entry as opened (its rev included): if anyone saved since, the server refuses this one.
  const [f, setF] = useState<ReceivedEdit>(() => ({
    rev: x?.rev ?? 0, amount: x ? String(x.amount) : '', purpose: x ? was?.purpose ?? 'product' : '', lineId: was?.item?.lineId ?? '', reason: x?.reason ?? '',
    receivedOn: was ? istDate(new Date(was.on)) : istDate(), reference: was?.reference ?? '', proof: [],
  }));
  const [sure, setSure] = useState(false);
  const items = lines.data ?? [];
  const purpose = RECEIVED_PURPOSES.find((p) => p.value === f.purpose);
  const room = Math.max(0, MAX_RECEIVED_PROOF - (was?.proof.length ?? 0));
  // A price change must name its product: wait for the order's lines.
  const problem = f.purpose === 'product' && !lines.data ? 'The order’s products are not loaded yet.' : (x ? receivedEditProblem : newReceivedProblem)(f, items);
  if (sure) {
    return (
      <ConfirmMoney
        title={x ? 'Save this change?' : `Record ${rupees(Number(f.amount))} already received?`}
        rows={[
          ['Amount', !x ? rupees(Number(f.amount)) : f.amount === String(x.amount) ? rupees(x.amount) : `${rupees(Number(f.amount))} (was ${rupees(x.amount)})`], ['Paid by', customer], ['For', purpose?.label ?? ''],
          ['Product', f.purpose === 'product' ? items.find((l) => l.lineId === f.lineId)?.name ?? items[0]?.name ?? '' : ''], ['Paid on', formatDay(f.receivedOn)], ['Reference', f.reference.trim()],
        ]}
        note={x ? 'Totals, GST, margin and Roav Points are worked out again. The change is kept in the entry’s history.' : 'It counts at once, without approval. A wrong entry can be edited or voided later.'}
        act={act}
        label={x ? 'Save changes' : 'Record it'}
        onConfirm={() => void act.run(f)}
        onBack={() => setSure(false)}
      />
    );
  }
  return (
    <Box title={x ? 'Change this entry' : 'Record money already received'} hint={x ? undefined : 'For money the customer has already paid outside the website.'}>
      <Choices label="What was this payment for?" options={RECEIVED_PURPOSES} value={f.purpose} onChange={(v) => setF({ ...f, purpose: v as ReceivedEdit['purpose'] })} />
      {purpose ? <T kind="caption">{purpose.hint}</T> : null}
      {f.purpose === 'product' && lines.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(lines.error)}</T> : null}
      {f.purpose === 'product' && items.length > 1 ? (
        <Choices label="Which product’s price changed?" options={items.map((l) => ({ value: l.lineId, label: `${l.name || 'Product'}${l.quantity > 1 ? ` × ${l.quantity}` : ''}, ${rupees(l.price)} each` }))} value={f.lineId} onChange={(lineId) => setF({ ...f, lineId })} />
      ) : null}
      <Field label={`Amount received in rupees${f.purpose === 'product' ? ', GST included' : ''}`} value={f.amount} onChangeText={(amount) => setF({ ...f, amount })} keyboardType="decimal-pad" maxLength={12} />
      <DateField label="Day the customer paid" value={f.receivedOn} onChange={(receivedOn) => setF({ ...f, receivedOn })} max={istDate()} />
      <Field label="Reason (the customer sees this on their order)" value={f.reason} onChangeText={(reason) => setF({ ...f, reason })} multiline maxLength={500} />
      <Field label="UTR / UPI reference (optional)" value={f.reference} onChangeText={(reference) => setF({ ...f, reference })} maxLength={40} autoCorrect={false} />
      {room > 0 ? <PhotoStrip photos={f.proof} onChange={(proof) => setF({ ...f, proof })} max={room} label={x ? 'Add another screenshot (optional)' : 'The customer’s payment screenshot'} /> : null}
      {problem ? <T kind="caption">{problem}</T> : null}
      <ActionText act={act} />
      <Actions act={act} label="Continue" onPress={() => setSure(true)} onBack={onClose} disabled={!!problem} backLabel="Cancel" />
    </Box>
  );
}

function PriceChangeForm({ x, act, onClose }: { x: Extra; act: ReturnType<typeof useMoneyAction<string | undefined, ExtraCharge>>; onClose: () => void }) {
  const lines = useLines(x.orderId);
  const [lineId, setLineId] = useState(x.received?.item?.lineId ?? '');
  const items = lines.data ?? [];
  const many = items.length > 1;
  return (
    <Box
      title={isPriceChange(x) ? 'Move this price change to another product' : `Show ${rupees(x.amount)} as the product’s new price?`}
      hint={isPriceChange(x) ? undefined : `The customer had already paid this ${rupees(x.amount)}. It will stop showing as an extra and the product will show at its new price, with 18% GST inside. It counts in margin and Roav Points. The payment, receipt and refund stay as they are.`}
    >
      {lines.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(lines.error)}</T> : null}
      {lines.isPending ? <T kind="small">Loading the order’s products…</T> : null}
      {many ? <Choices label="Which product’s price changed?" options={items.map((l) => ({ value: l.lineId, label: `${l.name || 'Product'}, ${rupees(l.price)}${l.quantity > 1 ? ` × ${l.quantity}` : ''}` }))} value={lineId} onChange={setLineId} /> : null}
      {items.length === 1 ? <T kind="bodyBold">{items[0].name}</T> : null}
      <ActionText act={act} />
      <Actions act={act} label={isPriceChange(x) ? 'Save' : 'Yes, make it a price change'} onPress={() => void act.run(many ? lineId : undefined)} onBack={onClose} disabled={!items.length || (many && !lineId)} />
    </Box>
  );
}

/** `records`: the list this card is on, read again after any error. */
export function ExtraActions({ x, records }: { x: Extra; records: QueryKey }) {
  const [step, setStep] = useState<null | 'edit' | 'received' | 'price' | 'void' | CollectStep>(null);
  const common = {
    records: [records], also: [EXTRAS_KEY, EXTRA_RECEIVED_KEY, HOME_KEY, APPROVALS_KEY, ...(x.orderId ? [['order', x.orderId]] : [])],
    onDone: () => setStep(null),
  };
  const edit = useMoneyAction({ ...common, send: (f: ExtraEdit) => orderMoneyApi.editExtra(x.id, f), done: 'Saved' });
  const received = useMoneyAction({ ...common, send: (f: ReceivedEdit) => orderMoneyApi.editReceived(x.id, f), done: 'Saved' });
  const price = useMoneyAction({ ...common, send: (lineId: string | undefined) => orderMoneyApi.extraPriceChange(x.id, lineId), done: 'Shown as the product’s new price' });
  const undo = useMoneyAction({ ...common, send: (reason: string) => orderMoneyApi.voidExtra(x.id, reason), done: 'Voided. It no longer counts' });
  const collect = useCollect(x, common);
  const receipt = useMutation({ mutationFn: async () => openPdf(await deskApi.downloadFile(deskPaths.extraReceipt(x.id), `receipt-${x.orderNumber}.pdf`), 'Receipt') });
  const can = x.can ?? {};
  const close = () => setStep(null);
  const open = (to: typeof step) => { for (const a of [edit, received, price, undo, ...collect.all]) a.clear(); setStep(to); };

  if (step === 'edit' && can.edit) return <EditForm x={x} act={edit} onClose={close} />;
  if (step === 'received' && can.editReceived && x.received) return <ReceivedForm x={x} orderId={x.orderId} customer={x.customer.name} act={received} onClose={close} />;
  if (step === 'price' && can.makePriceChange) return <PriceChangeForm x={x} act={price} onClose={close} />;
  if (step === 'void' && can.void) {
    return (
      <Box title={`Void ${rupees(x.amount)}?`} hint="For an entry that was wrong. It no longer counts in the totals, and it cannot be edited after this.">
        <ReasonAction act={undo} label="Why is this entry wrong?" confirmLabel="Void it" onBack={close} />
      </Box>
    );
  }
  if (isCollectStep(step) && mayCollect(x, step)) return <CollectForm x={x} step={step} acts={collect} onClose={close} />;
  return (
    <View style={{ gap: spacing.sm }}>
      <PayLink x={x} />
      {[edit, received, price, undo, ...collect.all].map((a, i) => <ActionText key={i} act={a} />)}
      {receipt.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(receipt.error)}</T> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        <CollectButtons x={x} open={open} />
        {can.edit ? <Button label="Edit" icon="create-outline" onPress={() => open('edit')} style={{ flexGrow: 1 }} /> : null}
        {can.editReceived && x.received ? <Button label="Edit" icon="create-outline" onPress={() => open('received')} style={{ flexGrow: 1 }} /> : null}
        {can.makePriceChange && x.orderId ? <Button label={isPriceChange(x) ? 'Change product' : 'Make it a price change'} onPress={() => open('price')} style={{ flexGrow: 1 }} /> : null}
        {x.status === 'paid' ? <Button label="Receipt" icon="download-outline" loading={receipt.isPending} onPress={() => receipt.mutate()} style={{ flexGrow: 1 }} /> : null}
        {can.void ? <Button label="Void" variant="danger" onPress={() => open('void')} style={{ flexGrow: 1 }} /> : null}
      </View>
    </View>
  );
}
