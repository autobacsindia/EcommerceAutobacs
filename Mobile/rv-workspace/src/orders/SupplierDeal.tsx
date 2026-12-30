/**
 * Made to order, paid in parts (RV web's SupplierDealCard, SetUpDealForm and the deal
 * part of PaymentRequestForm; same routes):
 *   NewDealForm  supplier, total agreed, advance now and completion date. The server
 *                saves the deal and its advance together, or neither.
 *   DealCard     the server's figures and payments; next part, change, remove, each
 *                only when the server says so (`can`).
 *
 * The server refuses a second deal for an item, a part past the agreed total and a
 * part while another one waits, so a repeat cannot ask for the money twice.
 * Bank and UPI details typed here live in the open form only.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { ApiError, orderMoneyApi, teamsApi, type Frame, type PickedSupplier, type SupplierDeal, type WorkOrder } from '../api';
import { raisedNotice, type RaisedPayment } from '../api/money';
import { dealEditProblem, dealPayProblem, newDealProblem, type DealEdit, type DealPay } from '../api/orderMoney';
import { formatDay } from '../lib/dates';
import { rupees } from '../lib/format';
import { money } from '../lib/money';
import { payeeDraft, payeeProblem } from '../lib/payee';
import { PayeeFields } from '../payments/PayeeFields';
import { Tick } from '../payments/parts';
import { payLine, PickedSupplierRow, SupplierPick } from '../payments/SupplierPick';
import { EXPENSE_OPTIONS_KEY, HOME_KEY, MY_PAYMENTS_KEY, orderPaymentsKey, SUPPLIERS_KEY, WORK_QUEUE_KEY } from '../work/keys';
import { colors, radius, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { PhotoStrip } from './dispatchParts';
import { Actions, ActionText, Box, Choices, ConfirmMoney, Rows, useMoneyAction } from './moneyParts';

type Line = WorkOrder['lines'][number];

const touched = (orderId: string) => [['order', orderId], WORK_QUEUE_KEY, MY_PAYMENTS_KEY, SUPPLIERS_KEY, HOME_KEY];
const plain = (v: string) => v.replace(/,/g, '').trim();
const signOf = (currency: string) => (currency === 'INR' ? '₹' : currency);

/** The advance of a new deal (`line`), or the next part of an existing one (`deal`). */
function DealPayForm({ orderId, line, deal, onClose }: { orderId: string; line?: Line; deal?: SupplierDeal; onClose: () => void }) {
  const [search, setSearch] = useState(deal?.supplierName ?? '');
  const [picked, setPicked] = useState<PickedSupplier | null>(null);
  const [payee, setPayee] = useState(() => payeeDraft(null, 'upi'));
  const [saveSupplier, setSaveSupplier] = useState(false);
  const [qr, setQr] = useState<Frame[]>([]);
  const [bills, setBills] = useState<Frame[]>([]);
  const [chosen, setCurrency] = useState('INR');
  const [f, setF] = useState({ agreedTotal: '', amount: '', completionDate: '', description: '', reference: '' });
  const [useCredit, setUseCredit] = useState(false);
  const [margin, setMargin] = useState(false);
  const [marginReason, setMarginReason] = useState('');
  const [sure, setSure] = useState(false);
  const options = useQuery({ queryKey: [...EXPENSE_OPTIONS_KEY, 'procurement'], queryFn: () => teamsApi.expenseOptions('procurement'), staleTime: 10 * 60_000, enabled: !deal });

  const currency = deal?.currency ?? chosen;
  const currencies = options.data?.currencies ?? [];
  const typedPayee = { ...payee, name: search };
  const credit = picked?.credit?.find((b) => b.currency === currency && b.owed > 0);
  const pay: DealPay = {
    orderId, currency, amount: f.amount, description: f.description, reference: f.reference, supplierId: picked?.id, payee: picked ? undefined : typedPayee,
    saveSupplier, useCredit: !!credit && useCredit, marginReason: margin ? marginReason : '', bills, qr,
  };
  const act = useMoneyAction<void, RaisedPayment>({
    send: () => (deal
      ? orderMoneyApi.payDealPart(deal.id, pay)
      : orderMoneyApi.createDeal({ ...pay, itemIds: [line!.itemId], agreedTotal: f.agreedTotal, completionDate: f.completionDate })),
    records: [orderPaymentsKey(orderId)], also: touched(orderId), done: raisedNotice, onDone: onClose,
    onRefused: (e) => {
      setSure(false);
      // Below the minimum margin: the server's words are shown and accounts gets the reason.
      if (e instanceof ApiError && e.code === 'MARGIN_BELOW') setMargin(true);
    },
  });
  const problem = picked?.payment?.method === 'none' ? `Add how we pay ${picked.name} (bank or UPI) in Suppliers first.`
    : (!picked && payeeProblem(typedPayee, { optional: false, hasQr: qr.length > 0 }))
    || (deal ? dealPayProblem(pay, deal.leftToAsk) : newDealProblem({ ...pay, ...f }))
    || (margin && marginReason.trim().length < 3 ? 'Say why the margin is lower. Accounts will see it.' : '');
  const what = deal ? deal.itemNames.join(', ') : [line!.name, line!.variantLabel].filter(Boolean).join(', ');

  if (sure) {
    return (
      <ConfirmMoney
        title={deal ? 'Ask accounts to pay this part?' : 'Save this deal and ask accounts to pay the advance?'}
        rows={[
          [deal ? 'Amount' : 'Advance', money(Number(f.amount), currency)],
          ['Goes to', picked?.name ?? search.trim()],
          ['How', picked ? payLine(picked) : payee.method === 'bank' ? 'Bank transfer to the account typed here' : payee.upiId.trim() ? `UPI ${payee.upiId.trim()}` : 'UPI, with the QR attached'],
          ['For', what],
          ...(deal ? [] : [['Agreed total', money(Number(f.agreedTotal), currency)], ['Finished by', formatDay(f.completionDate)]] as const),
        ]}
        note={`Accounts approves it, then the admin pays.${pay.useCredit ? ' Supplier credit comes off it: the server works out what is left to transfer.' : ''}`}
        act={act}
        label="Yes, send it"
        onConfirm={() => void act.run()}
        onBack={() => setSure(false)}
      />
    );
  }
  return (
    <Box
      title={deal ? 'Request next supplier payment' : 'Made to order: pay in parts'}
      hint={deal
        ? `Agreed ${money(deal.agreedTotal, currency)}, paid ${money(deal.paid, currency)}.${deal.leftToAsk != null ? ` Up to ${money(deal.leftToAsk, currency)} can be asked for now.` : ''}`
        : 'Enter the supplier, the total agreed with them, the advance and when they will finish. The day the advance is paid is recorded by itself.'}
    >
      <T kind="caption">For {what}</T>
      {picked ? <PickedSupplierRow s={picked} disabled={act.busy} onChange={() => { setPicked(null); setUseCredit(false); }} /> : (
        <>
          <SupplierPick label="Pick a saved supplier, or type a new name" name={search} onName={setSearch} onPick={setPicked} />
          {search.trim().length >= 2 ? (
            <>
              <PayeeFields value={payee} onChange={setPayee} optional={false} />
              <PhotoStrip photos={qr} onChange={setQr} max={1} label="Their payment QR" />
              <Tick on={saveSupplier} onChange={setSaveSupplier} label="Save as a new supplier for next time" />
            </>
          ) : null}
        </>
      )}
      {picked && credit ? <Tick on={useCredit} onChange={setUseCredit} label="Use supplier credit on this payment" hint={`${picked.name} owes us ${credit.owedText}.`} /> : null}
      {!deal && currencies.length > 1 ? <Choices label="Currency" options={currencies.map((c) => ({ value: c.code, label: c.code }))} value={currency} onChange={(c) => { setCurrency(c); setUseCredit(false); }} /> : null}
      {currency !== 'INR' ? <T kind="caption">Accounts approves it in {currency}. The rupee amount is what the bank takes; the admin records it when paying.</T> : null}
      {deal ? null : <Field label={`Total agreed with the supplier (${signOf(currency)})`} value={f.agreedTotal} onChangeText={(v) => setF({ ...f, agreedTotal: plain(v) })} keyboardType="decimal-pad" maxLength={12} />}
      <Field label={deal ? `Amount (${signOf(currency)})` : `Advance to pay now (${signOf(currency)})`} value={f.amount} onChangeText={(v) => setF({ ...f, amount: plain(v) })} keyboardType="decimal-pad" maxLength={12} />
      {deal?.leftToAsk ? <Button label={`Pay the full balance (${money(deal.leftToAsk, currency)})`} onPress={() => setF({ ...f, amount: String(deal.leftToAsk) })} disabled={act.busy} /> : null}
      {deal ? null : <DateField label="Supplier finishes making it on" value={f.completionDate} onChange={(completionDate) => setF({ ...f, completionDate })} />}
      <Field label="Details (optional)" value={f.description} onChangeText={(description) => setF({ ...f, description })} multiline maxLength={1000} />
      <Field label="Supplier invoice number / other ID (optional)" value={f.reference} onChangeText={(reference) => setF({ ...f, reference })} maxLength={80} />
      <PhotoStrip photos={bills} onChange={setBills} max={5} label="The bill (photo or PDF)" />
      {margin ? <Field label="Why is the margin lower? (accounts sees this)" value={marginReason} onChangeText={setMarginReason} multiline maxLength={500} /> : null}
      {problem && (f.amount || picked) ? <T kind="caption">{problem}</T> : null}
      <ActionText act={act} />
      <Actions act={act} label="Continue" onPress={() => { act.clear(); setSure(true); }} onBack={onClose} disabled={!!problem} backLabel="Cancel" />
    </Box>
  );
}

export function NewDealForm({ orderId, line, onClose }: { orderId: string; line: Line; onClose: () => void }) {
  return <DealPayForm orderId={orderId} line={line} onClose={onClose} />;
}

function EditDeal({ orderId, d, onClose }: { orderId: string; d: SupplierDeal; onClose: () => void }) {
  const [f, setF] = useState<DealEdit>({ agreedTotal: String(d.agreedTotal), completionDate: d.completionDate ?? '', note: '' });
  const act = useMoneyAction<void, void>({
    send: () => orderMoneyApi.editDeal(d.id, f), records: [orderPaymentsKey(orderId)], also: touched(orderId), done: 'Deal changed', onDone: onClose,
  });
  const asked = d.paid + d.waiting;
  return (
    <Box title="Change the deal">
      <Field label={`Agreed total (${signOf(d.currency)})`} value={f.agreedTotal} onChangeText={(v) => setF({ ...f, agreedTotal: plain(v) })} keyboardType="decimal-pad" maxLength={12} />
      {asked > 0 ? <T kind="caption">At least {money(asked, d.currency)} (already asked for)</T> : null}
      <DateField label="Completion date" value={f.completionDate} onChange={(completionDate) => setF({ ...f, completionDate })} min={d.startDate || undefined} />
      <Field label="Why did it change?" value={f.note} onChangeText={(note) => setF({ ...f, note })} placeholder="e.g. supplier delayed by a week" maxLength={500} />
      <ActionText act={act} />
      <Actions act={act} label="Save change" onPress={() => void act.run()} onBack={onClose} disabled={!!dealEditProblem(f)} backLabel="Cancel" />
    </Box>
  );
}

export function DealCard({ orderId, d }: { orderId: string; d: SupplierDeal }) {
  const [mode, setMode] = useState<null | 'pay' | 'edit' | 'remove'>(null);
  const remove = useMoneyAction<void, void>({
    send: () => orderMoneyApi.removeDeal(d.id), records: [orderPaymentsKey(orderId)], also: touched(orderId), done: 'Supplier deal removed', onDone: () => setMode(null),
  });
  const close = () => setMode(null);
  const changes = (d.history ?? []).filter((h) => h.action === 'changed');
  const waiting = d.payments.find((p) => ['submitted', 'approved', 'on_hold'].includes(p.status ?? ''));
  const live = d.payments.some((p) => p.status !== 'declined' && p.status !== 'cancelled');
  return (
    <View style={{ backgroundColor: colors.bg, borderRadius: radius.md, padding: 10, gap: spacing.sm }}>
      <T kind="bodyBold">Made to order, paid in parts: {d.supplierName}</T>
      <Rows rows={[
        ['Supplier cost', money(d.agreedTotal, d.currency)], ['Paid so far', money(d.paid, d.currency)],
        ['Waiting', d.waiting > 0 ? money(d.waiting, d.currency) : ''], ['Balance due', d.fullyPaid ? '' : money(d.balanceDue, d.currency)],
        ['Bank took', d.currency !== 'INR' && d.rupeesPaid ? rupees(d.rupeesPaid) : ''],
        ['Advance paid', d.startDate ? formatDay(d.startDate) : 'not paid yet'], ['Completion', d.completionDate ? formatDay(d.completionDate) : ''],
      ]} />
      <T kind="small" style={d.fullyPaid ? undefined : { color: colors.warn }}>{d.fullyPaid ? 'Supplier paid in full' : 'It ships once the balance is paid.'}</T>
      {d.payments.map((p) => (
        <View key={p.id} style={{ gap: 2 }}>
          <T kind="small">{p.partLabel}: {money(p.amount, d.currency)}{d.currency !== 'INR' && p.rupees != null ? ` (${rupees(p.rupees)} debited)` : ''}</T>
          <T kind="caption">{[p.number, p.statusLabel, p.paidAt ? `paid ${formatDay(p.paidAt)}` : '', p.balanceAfter != null ? `balance after ${money(p.balanceAfter, d.currency)}` : ''].filter(Boolean).join(' · ')}</T>
        </View>
      ))}
      {changes.map((h, i) => <T key={i} kind="caption">{formatDay(h.at)}, {h.byName}: {h.note}</T>)}

      {mode === 'pay' ? <DealPayForm orderId={orderId} deal={d} onClose={close} /> : null}
      {mode === 'edit' ? <EditDeal orderId={orderId} d={d} onClose={close} /> : null}
      {mode === 'remove' ? (
        <Box title="Remove this supplier deal?" hint="Its item goes back to a normal supplier payment.">
          <ActionText act={remove} />
          <Actions act={remove} label="Remove" danger onPress={() => void remove.run()} onBack={close} />
        </Box>
      ) : null}
      {mode ? null : (
        <>
          {d.can?.raise ? <Button label={live ? 'Request next payment' : 'Request advance'} variant="primary" icon="cash-outline" onPress={() => setMode('pay')} /> : null}
          {d.can && !d.can.raise && d.waiting > 0 && !d.fullyPaid ? <T kind="caption">The next payment can be raised once {waiting?.number ?? 'this one'} is paid.</T> : null}
          {d.can?.edit || d.can?.remove ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {d.can.edit ? <Button label="Change total or date" onPress={() => setMode('edit')} style={{ flexGrow: 1 }} /> : null}
              {d.can.remove ? <Button label="Remove" variant="danger" onPress={() => { remove.clear(); setMode('remove'); }} style={{ flexGrow: 1 }} /> : null}
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}
