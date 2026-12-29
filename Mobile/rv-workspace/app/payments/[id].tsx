/**
 * One payment request, opened (GET /payment-requests/:id) — the same record and
 * the same buttons as RV web's payment panel:
 *   who raised it, what for, who is paid and how (bank / UPI details), the bills,
 *   the margin warning, supplier credit, the history — then only the buttons the
 *   server's `can` allows this person now:
 *     Approve · Decline          accounts or the admin
 *     Put on hold · Release hold accounts or the admin
 *     Record payment             the admin only, after paying from the company bank
 *     Cancel request             who raised it, their head, the admin
 * The workflow is the server's: raised → accounts approves → the admin pays.
 * Every figure is the server's and nothing changes on screen until it answered.
 * "Record payment" moves no money: it stores how the admin paid, the reference
 * and the screenshot, and sends back the figures this screen showed (payVersion)
 * so a request edited meanwhile is refused.
 *     Edit · Edit payment        their own screens (payments/edit, payments/correct)
 * What it is linked to (order, project, task, other ID) is changed in LinkRows; supplier credit and refunds in SupplierMoney.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { deskApi, errorMessage, payDeskApi, type Frame, type PayAction, type PayDetail, type PayFile, type PayInput, type PaidMethod } from '../../src/api';
import { amountText, billAmount, fileLabel, HISTORY_LABELS, kindLine, PAID_METHODS, payByLine, payPaths, payProblem } from '../../src/api/payDesk';
import { AMOUNT_MISMATCH, MAX_PROOF_REASON, payProofProblem, payProofState } from '../../src/lib/payProof';
import { useSlipReader } from '../../src/payments/useSlipReader';
import { courierAmountText, paidAlreadyLine } from '../../src/lib/courierExpense';
import { MAX_ATTACHMENTS } from '../../src/lib/attachments';
import { formatDay, formatWhen, istDate } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { isoOfWhen, whenOf, type When } from '../../src/lib/marketingForms';
import { openPdf } from '../../src/lib/openPdf';
import { AuthImage } from '../../src/tasks/AuthImage';
import { LinkRows } from '../../src/payments/LinkRows';
import { MoveToCourier } from '../../src/payments/MoveToCourier';
import { useAccess } from '../../src/auth/session';
import { importable } from '../../src/api/imports';
import { ImportTracker, StartImport } from '../../src/payments/ImportTracker';
import { CreditOnPayment, SupplierRefundCard } from '../../src/payments/SupplierMoney';
import { APPROVALS_KEY, COURIERS_KEY, HOME_KEY, MY_PAYMENTS_KEY, WORK_QUEUE_KEY } from '../../src/work/keys';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, Segmented, T, type Tone } from '../../src/ui';
import { AttachmentStrip } from '../../src/ui/Attachments';
import { DetailSkeleton, ReasonBox, Section } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { WhenField } from '../../src/ui/WhenField';
import { loaded } from '../../src/lib/queryState';

export const PAYMENT_KEY = ['payment-request'] as const;

const tone = (status: string): Tone =>
  status === 'paid' ? 'ok' : status === 'declined' || status === 'cancelled' ? 'bad' : status === 'on_hold' ? 'warn' : 'info';

function Row({ k, v, copy }: { k: string; v?: string | null; copy?: boolean }) {
  if (!v) return null;
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
      <T kind="small" style={{ width: 104, color: colors.muted }}>{k}</T>
      <T kind="small" style={{ flex: 1, color: colors.ink }} selectable={copy}>{v}</T>
    </View>
  );
}

function Notice({ tone: t, children }: { tone: 'warn' | 'bad'; children: string }) {
  return (
    <View style={{ backgroundColor: t === 'bad' ? colors.badSoft : colors.warnSoft, borderRadius: radius.md, padding: spacing.md }}>
      <T kind="small" style={{ color: t === 'bad' ? colors.bad : colors.warn }}>{children}</T>
    </View>
  );
}

/** Bills, QR and payment screenshots: photos open in place, PDFs in the phone's viewer. */
function Files({ r }: { r: PayDetail }) {
  const [big, setBig] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const open = (key: string, path: string, name: string, title: string) => {
    setError(null);
    setOpening(key);
    deskApi.downloadFile(path, name).then((uri) => openPdf(uri, title)).catch((e: unknown) => setError(errorMessage(e))).finally(() => setOpening(null));
  };
  const isPdf = (f: PayFile) => f.contentType === 'application/pdf';
  const photos = r.files.filter((f) => !isPdf(f));
  return (
    <Section title="Bills and papers">
      <Button
        label={r.status === 'paid' ? 'Payment receipt (PDF)' : 'Request slip (PDF)'}
        icon="document-text-outline"
        loading={opening === 'slip'}
        onPress={() => open('slip', payPaths.slip(r.id), `${r.status === 'paid' ? 'Receipt' : 'Payment-request'}-${r.number}.pdf`, r.number)}
      />
      {r.files.filter(isPdf).map((f) => (
        <Button key={f.id} label={`${fileLabel(r.files, f)} (PDF)`} icon="attach-outline" loading={opening === f.id}
          onPress={() => open(f.id, payPaths.file(r.id, f.id), f.name || `${r.number}-${f.kind}.pdf`, fileLabel(r.files, f))} />
      ))}
      {photos.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {photos.map((f) => {
            const url = payPaths.file(r.id, f.id);
            return (
              <View key={f.id} style={{ alignItems: 'center', gap: 4, width: 96 }}>
                <AuthImage url={url} onPress={() => setBig(big === url ? null : url)} />
                <T kind="caption" style={{ textAlign: 'center' }}>{fileLabel(r.files, f)}</T>
              </View>
            );
          })}
        </View>
      ) : null}
      {big ? <AuthImage url={big} style={{ width: '100%', height: 420 }} onPress={() => setBig(null)} /> : null}
      {!r.files.length ? <T kind="caption">No bill or screenshot attached.</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </Section>
  );
}

/** The admin records a payment already made from the company bank. */
function PayForm({ r, busy, error, onBack, onSend }: { r: PayDetail; busy: boolean; error: string; onBack: () => void; onSend: (i: PayInput) => void }) {
  const foreign = billAmount(r);
  const [method, setMethod] = useState<PaidMethod>('razorpay');
  const [reference, setReference] = useState('');
  const [when, setWhen] = useState<When>(() => whenOf(new Date().toISOString()));
  const [paidFrom, setPaidFrom] = useState<'inr' | 'foreign'>('inr');
  const [rupeesDebited, setRupeesDebited] = useState('');
  const [sent, setSent] = useState('');
  const [account, setAccount] = useState('');
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<Frame[]>([]);
  const [proofReason, setProofReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  // The screenshot is read as it is attached; it fills the empty reference and the time, to be checked.
  const slip = useSlipReader({
    files: proof,
    excludeId: r.id,
    onRead: (f) => {
      if (f.reference) setReference((v) => (v.trim() ? v : f.reference));
      if (f.transactionAt && Date.parse(f.transactionAt) <= Date.now()) setWhen(whenOf(f.transactionAt));
      setConfirming(false);
    },
  });
  const proofCheck = payProofState({ state: slip.state, amount: slip.amount, hasFiles: proof.length > 0, expectedAmount: r.amount, foreign: Boolean(foreign) });
  const [problem, setProblem] = useState('');

  const input = (): PayInput => ({
    method, reference, transactionAt: isoOfWhen(when) || '', paidFrom, rupees: rupeesDebited, sentAmount: sent, accountLabel: account, note, proof,
    check: proofCheck, slipToken: slip.token, proofReason,
  });
  const check = () => {
    const p = payProblem(r, input()) || payProofProblem(proofCheck, proofReason);
    setProblem(p);
    if (!p) setConfirming(true);
  };
  const who = r.payee?.name || 'the payee';

  return (
    <View style={{ gap: spacing.md }}>
      <T>
        Pay <T kind="bodyBold">{foreign || rupees(r.amount)}</T> to {who} from the company bank first. Then record it here{foreign && paidFrom === 'inr' ? ' with the rupees the bank debited' : ''}.
      </T>
      <T kind="caption">This does not send money. It only saves how you paid.</T>
      {foreign ? (
        <View style={{ gap: 4 }}>
          <T kind="label">Paid from</T>
          <Segmented
            value={paidFrom}
            onChange={(v) => { setPaidFrom(v); setConfirming(false); if (v === 'foreign') setRupeesDebited(''); }}
            options={[{ value: 'inr', label: 'Rupee account (₹)' }, { value: 'foreign', label: `${r.currency} account` }]}
          />
        </View>
      ) : null}
      {foreign && paidFrom === 'inr' ? (
        <Field
          label={`Rupees debited by the bank (₹)${r.rupeesPending ? '' : ` — empty keeps ${rupees(r.amount)}`}`}
          value={rupeesDebited} onChangeText={(v) => { setRupeesDebited(v); setConfirming(false); }} keyboardType="decimal-pad" placeholder="From the bank statement, e.g. 56227"
        />
      ) : null}
      {foreign && paidFrom === 'foreign' ? (
        <>
          <Field label={`Amount sent (${r.currency}) — must be the bill, ${foreign}`} value={sent} onChangeText={(v) => { setSent(v); setConfirming(false); }} keyboardType="decimal-pad" />
          <Field label="Which account (optional)" value={account} onChangeText={setAccount} maxLength={80} placeholder="e.g. HR's Thailand account" />
        </>
      ) : null}
      <View style={{ gap: 4 }}>
        <T kind="label">How it was paid</T>
        <Segmented value={method} onChange={(v) => { setMethod(v); setConfirming(false); }} options={PAID_METHODS.slice(0, 3)} />
        <Segmented value={method} onChange={(v) => { setMethod(v); setConfirming(false); }} options={PAID_METHODS.slice(3)} />
      </View>
      <Field label="Payout ID / UTR (optional)" value={reference} onChangeText={(v) => { setReference(v); setConfirming(false); }} autoCapitalize="characters" maxLength={120} />
      <WhenField label="When the money was sent" value={when} onChange={(w) => { setWhen(w); setConfirming(false); }} />
      <AttachmentStrip label="Payment screenshots" files={proof} onChange={(f) => { setProof(f); setConfirming(false); }} max={MAX_ATTACHMENTS} />
      {proofCheck.kind === 'reading' ? <T kind="small">Reading the screenshot…</T> : null}
      {proofCheck.kind === 'matched' ? <T kind="small" style={{ color: colors.green }}>Screenshot shows {rupees(proofCheck.amount)}. It matches the {rupees(r.amount)} to pay.</T> : null}
      {proofCheck.kind === 'mismatch' ? <Notice tone="bad">{`${AMOUNT_MISMATCH} Screenshot: ${rupees(proofCheck.amount)}. To pay: ${rupees(r.amount)}.`}</Notice> : null}
      {proof.length ? slip.warnings.filter((w) => w.code !== 'amount_mismatch').map((w) => <Notice key={w.code} tone="warn">{w.message}</Notice>) : null}
      {proofCheck.kind === 'reason' ? (
        <Field
          label={`${proof.length && slip.message ? slip.message : proofCheck.why} Type why you are sure this payment of ${foreign || rupees(r.amount)} is right. Accounts will see it.`}
          value={proofReason} onChangeText={(v) => { setProofReason(v); setConfirming(false); }} multiline maxLength={MAX_PROOF_REASON}
          placeholder="e.g. Photo is blurry, checked the amount in the HDFC statement"
        />
      ) : null}
      <Field label="Note (optional)" value={note} onChangeText={setNote} multiline maxLength={500} />
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      {confirming ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="bodyBold">
            Mark {r.number} as paid — {foreign || rupees(r.amount)} to {who} by {PAID_METHODS.find((m) => m.value === method)?.label}{reference.trim() ? `, ref ${reference.trim()}` : ''}?
          </T>
          {r.status === 'submitted' ? <T kind="small">Accounts has not approved it yet. Recording the payment approves it too.</T> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setConfirming(false)} style={{ flex: 1 }} disabled={busy} />
            <Button label="Yes, mark paid" variant="primary" onPress={() => onSend(input())} loading={busy} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Back" onPress={onBack} style={{ flex: 1 }} />
          <Button label="Mark as paid" variant="primary" onPress={check} style={{ flex: 1 }} />
        </View>
      )}
    </View>
  );
}

type Mode = null | 'approve' | 'decline' | 'hold' | 'release' | 'cancel' | 'pay';

export default function PaymentDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: [...PAYMENT_KEY, id], queryFn: () => payDeskApi.get(id) });
  const mayTrack = useAccess().supplierEdit; // procurement and the admin; the server checks again
  const [mode, setMode] = useState<Mode>(null);
  const pull = usePullRefresh(query.refetch);

  // The order screen shows its supplier payments and stages, so it catches up too.
  const lists = () => Promise.all([MY_PAYMENTS_KEY, APPROVALS_KEY, HOME_KEY, ['order'], ['orders'], WORK_QUEUE_KEY].map((queryKey) => qc.invalidateQueries({ queryKey })));
  const done = (next: PayDetail) => {
    qc.setQueryData([...PAYMENT_KEY, id], next);
    setMode(null);
    return lists();
  };
  const act = useMutation({
    meta: { haptic: true },
    mutationFn: (v: { action: PayAction; note?: string; acceptBelowMargin?: boolean }) => payDeskApi.act(query.data!, v.action, v.note ?? '', v.acceptBelowMargin),
    onSuccess: done,
    // Refused (edited since, someone else decided): show where it stands now.
    onError: () => { void query.refetch(); void lists(); },
  });
  const pay = useMutation({
    meta: { haptic: true },
    mutationFn: (i: PayInput) => payDeskApi.pay(query.data!, i),
    onSuccess: done,
    // Changed under us: show the new figures at once, so the admin checks what they will pay.
    onError: () => { void query.refetch(); },
  });

  // A failed refetch (e.g. after a pay error offline) keeps the screen and the half-filled form.
  const v = loaded(query);
  if (v.kind === 'loading') return <><Stack.Screen options={{ title: 'Payment' }} /><DetailSkeleton /></>;
  if (v.kind === 'failed') {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Payment' }} />
        <ErrorState message={errorMessage(v.error)} onRetry={() => void query.refetch()} />
      </Screen>
    );
  }
  const r = v.data;
  const can = r.can ?? {};
  const below = !!r.margin?.below;
  const busy = act.isPending || pay.isPending;
  const any = can.approve || can.decline || can.pay || can.hold || can.release || can.cancel || can.edit || can.editPayment || can.editCourierExpense;
  const who = r.payee?.name || 'the payee';
  const open = (m: Mode) => { act.reset(); pay.reset(); setMode(m); };

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: r.number }} />
      <Card style={{ gap: 6 }}>
        <T kind="caption">{kindLine(r)}{r.teamLabel ? ` · ${r.teamLabel}` : ''}</T>
        <T kind="h1">{r.status === 'incomplete' ? courierAmountText(r) : amountText(r)}</T>
        {r.paidFrom ? <T kind="small">Paid from {r.paidFrom.label || `a ${r.paidFrom.currency} account`} — no rupees debited.</T>
          : r.rupeesPending ? <T kind="small">Rupee amount: what the bank debits — recorded when paid.</T>
          : billAmount(r) ? <T kind="small">Bill: {billAmount(r)}{r.fxRate ? ` @ ₹${r.fxRate}` : ''}</T> : null}
        <T kind="small">to {r.payee?.name || 'payee not given yet'}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
          <Chip label={r.statusLabel} tone={tone(r.status)} />
          {r.editedAt ? <Chip label="Edited after it was raised" tone="warn" /> : null}
        </View>
        {r.credit ? (
          <T kind="small">
            Supplier credit pays {rupees(r.credit.amount)}{r.bill != null ? ` of the ${rupees(r.bill)} bill` : ''}{r.paidByCredit ? ' — nothing to transfer; approving closes it as paid' : ''}.
          </T>
        ) : null}
      </Card>

      {r.orderCancelled ? <Notice tone="bad">This order (or the item) was cancelled, so this supplier payment cannot be paid. Decline it.</Notice> : null}
      {below ? <Notice tone="warn">{`Below the minimum margin (${r.margin?.pct ?? '—'}%, minimum ${r.margin?.minPct}%).${r.margin?.reason ? ` Reason: ${r.margin.reason}` : ''}`}</Notice> : null}
      {r.bankNotice && r.status !== 'paid' ? (
        <Notice tone="warn">{`This supplier's bank details were changed on ${formatWhen(r.bankNotice.at)} by ${r.bankNotice.byName || 'someone'}. Confirm them with the supplier by phone before paying.`}</Notice>
      ) : null}
      {r.status === 'incomplete' ? <Notice tone="warn">{`Details missing: ${(r.missing ?? []).join(', ').toLowerCase()}. It is not with accounts, or in any total, until that is filled in.`}</Notice> : null}
      {r.status === 'on_hold' ? <Notice tone="warn">{`On hold${r.decisionNote ? `: ${r.decisionNote}` : ''}${r.hold?.byName ? ` — held by ${r.hold.byName}` : ''}. It cannot be paid until the hold is released.`}</Notice> : null}

      <Section title="Who is paid">
        <Row k="Pay to" v={r.payee?.name} copy />
        {r.payee?.method === 'bank' && r.payee.accountNumber ? (
          <>
            <Row k="Pay by" v={`Bank transfer${r.payee.bankName ? ` · ${r.payee.bankName}` : ''}`} />
            <Row k="Account name" v={r.payee.accountName} copy />
            <Row k="Account no." v={r.payee.accountNumber} copy />
            <Row k={r.payee.ifsc ? 'IFSC' : 'SWIFT'} v={r.payee.ifsc || r.payee.swift} copy />
          </>
        ) : r.payee?.method === 'upi' && r.payee.upiId ? (
          <>
            <Row k="Pay by" v="UPI" />
            <Row k="UPI ID" v={r.payee.upiId} copy />
          </>
        ) : r.paidAlready ? null : <Row k="Pay by" v={payByLine(r.payee)} copy />}
        {r.paidAlready && r.status !== 'paid' ? <Row k="Already paid" v={paidAlreadyLine(r.paidAlready, (iso) => formatDay(istDate(Date.parse(iso))))} /> : null}
        {r.payee?.method === 'card' ? <Row k="Name on card" v={r.payee.cardName} /> : null}
        <Row k="Payee phone" v={r.payee?.phone} copy />
        <T kind="caption">Press and hold a line to copy it.</T>
      </Section>

      <Section title="What it is for">
        <Row k="Raised by" v={`${r.requestedBy} · ${formatWhen(r.createdAt)}`} />
        {r.reimbursement ? (
          <Row k="Spent on" v={[r.reimbursement.on ? formatDay(r.reimbursement.on.slice(0, 10)) : '', [r.reimbursement.from, r.reimbursement.to].filter(Boolean).join(' → ')].filter(Boolean).join(' · ')} />
        ) : null}
        {r.reimbursement?.type === 'fuel' && r.reimbursement.km != null ? (
          <Row k="Fuel" v={`${r.reimbursement.km} km × ₹${r.reimbursement.ratePerKm ?? '—'} per km = ${rupees(r.amount)}`} />
        ) : null}
        <LinkRows r={r} onSaved={(next) => { void done(next); }} />
        <Row k="Items" v={(r.itemNames ?? []).join(', ')} />
        <Row k="For" v={r.kind === 'supplier' && !r.order ? (r.supplierBillId ? 'A supplier bill (We owe suppliers)' : 'Stock / not for one order') : null} />
        <Row k="Customer" v={r.customer?.name ? [r.customer.name, r.customer.phone, r.customer.city].filter(Boolean).join(' · ') : null} />
        <Row k="Sale closed by" v={r.closedBy} />
        <Row k="Details" v={r.description} />
        {r.order ? <Button label={`Open order ${r.order.number}`} variant="ghost" icon="open-outline" onPress={() => router.push({ pathname: '/orders/[id]', params: { id: r.order!.id } })} /> : null}
      </Section>

      {r.custom ? (
        <Section title={r.custom.label || 'Custom payment'}>
          {r.custom.rows.map((row, i) => (
            <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
              <T kind="small" style={{ flex: 1 }}>{row.description} · {row.qty} × {rupees(row.rate)}{row.gstPct ? ` + ${row.gstPct}% GST` : ''}</T>
              <T kind="small" style={{ color: colors.ink }}>{rupees(row.amount)}</T>
            </View>
          ))}
          <Row k="Total" v={rupees(r.custom.total)} />
          <Row k="Paid by" v={r.custom.modeLabel} />
        </Section>
      ) : null}

      {r.payment ? (
        <Section title="How it was paid">
          <Row k="Paid" v={`${r.payment.method === 'credit' ? 'Supplier credit — nothing transferred' : r.payment.method.toUpperCase()}${r.payment.paidByName ? ` · by ${r.payment.paidByName}` : ''}`} />
          <Row k="Reference" v={r.payment.reference} copy />
          <Row k="Sent on" v={formatWhen(r.payment.transactionAt || r.payment.paidAt)} />
          <Row k="Recorded" v={formatWhen(r.payment.paidAt)} />
          <Row k="Added by hand" v={r.manual ? `by ${r.manual.addedByName} · ${formatWhen(r.manual.addedAt)}. Paid outside the panel` : null} />
          <Row k="Paid from" v={r.manual?.paidFrom} />
          <Row k="Sent by" v={r.manual?.paidBy} />
          <Row k="Related" v={r.manual?.relatedPayment?.number} />
        </Section>
      ) : null}
      {r.status === 'declined' && r.decisionNote ? <Notice tone="bad">{`Declined: ${r.decisionNote}`}</Notice> : null}

      <Files r={r} />

      {r.ownRequestNote ? <Notice tone="warn">{r.ownRequestNote}</Notice> : null}
      {mode === null ? <MoveToCourier key={r.id} r={r} onSaved={(next) => { qc.setQueryData([...PAYMENT_KEY, id], next); for (const queryKey of [PAYMENT_KEY, MY_PAYMENTS_KEY, COURIERS_KEY, HOME_KEY]) void qc.invalidateQueries({ queryKey }); }} /> : null}
      {any ? (
        <Section title="What you can do">
          {act.error && mode !== 'pay' ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(act.error)}</T> : null}
          {mode === 'pay' ? (
            <PayForm r={r} busy={pay.isPending} error={pay.error ? errorMessage(pay.error) : ''} onBack={() => setMode(null)} onSend={(i) => pay.mutate(i)} />
          ) : mode === 'decline' ? (
            <ReasonBox label={`Why is ${r.number} declined? (the person who raised it sees this)`} confirmLabel="Decline" busy={busy}
              onCancel={() => setMode(null)} onConfirm={(note) => act.mutate({ action: 'decline', note })} />
          ) : mode === 'hold' ? (
            <ReasonBox label={`Why is ${r.number} on hold? (e.g. funds arrive Friday)`} confirmLabel="Put on hold" busy={busy}
              onCancel={() => setMode(null)} onConfirm={(note) => act.mutate({ action: 'hold', note })} />
          ) : mode === 'approve' || mode === 'release' || mode === 'cancel' ? (
            <View style={{ gap: spacing.sm }}>
              <T kind="bodyBold">
                {mode === 'approve'
                  ? (below ? `I accept the lower margin — approve ${amountText(r)} to ${who}?` : `Approve ${amountText(r)} to ${who}?`)
                  : mode === 'release' ? `Release the hold on ${r.number}? It goes back to approved, and the admin can pay it.`
                  : `Cancel ${r.number}? Accounts will no longer see it.`}
              </T>
              {mode === 'approve' ? <T kind="small">{r.paidByCredit ? 'Supplier credit pays all of it, so approving closes it as paid.' : r.paidAlready ? 'It was paid already, so approving closes it as paid. Nobody pays it again.' : 'After approval it waits for the admin to pay.'}</T> : null}
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Button label="Back" onPress={() => setMode(null)} style={{ flex: 1 }} disabled={busy} />
                <Button
                  label={mode === 'approve' ? 'Yes, approve' : mode === 'release' ? 'Release hold' : 'Cancel request'}
                  variant={mode === 'cancel' ? 'danger' : 'primary'}
                  loading={busy}
                  style={{ flex: 1 }}
                  onPress={() => act.mutate({ action: mode, acceptBelowMargin: mode === 'approve' && below })}
                />
              </View>
            </View>
          ) : (
            <View style={{ gap: spacing.sm }}>
              {can.editPayment ? <Button label="Edit payment" icon="create-outline" onPress={() => router.push({ pathname: '/payments/correct', params: { id: r.id } })} /> : null}
              {can.edit ? <Button label={r.status === 'submitted' ? 'Edit' : 'Edit and send again'} icon="create-outline" onPress={() => router.push({ pathname: '/payments/edit', params: { id: r.id } })} /> : null}
              {can.editCourierExpense ? (
                <Button label={r.status === 'incomplete' ? 'Fill in details' : r.status === 'declined' ? 'Edit and send again' : 'Edit'} variant={r.status === 'incomplete' ? 'primary' : 'outline'}
                  icon="create-outline" onPress={() => router.push({ pathname: '/couriers/expense', params: { id: r.id } })} />
              ) : null}
              {can.approve ? <Button label="Approve" variant="primary" icon="checkmark-circle-outline" onPress={() => open('approve')} /> : null}
              {can.pay ? <Button label="Record payment" variant={can.approve ? 'outline' : 'primary'} icon="cash-outline" onPress={() => open('pay')} /> : null}
              {can.release ? <Button label="Release hold" variant="primary" icon="play-circle-outline" onPress={() => open('release')} /> : null}
              {can.hold ? <Button label="Put on hold" icon="pause-circle-outline" onPress={() => open('hold')} /> : null}
              {can.decline ? <Button label="Decline" variant="danger" icon="close-circle-outline" onPress={() => open('decline')} /> : null}
              {can.cancel ? <Button label="Cancel this request" variant="ghost" icon="trash-outline" onPress={() => open('cancel')} /> : null}
            </View>
          )}
        </Section>
      ) : null}

      {r.importShipment ? <ImportTracker id={r.importShipment.id} /> : mayTrack && importable(r) ? <StartImport requestId={r.id} /> : null}
      {r.supplierRefund ? <SupplierRefundCard r={r} refund={r.supplierRefund} /> : null}
      {can.credit && r.supplier?.id ? <CreditOnPayment r={r} /> : null}
      {r.edits?.length ? (
        <Section title="What was changed">
          {r.edits.map((e, i) => (
            <View key={i} style={{ gap: 2 }}>
              <T kind="small" style={{ color: colors.ink }}>{e.byName} · {formatWhen(e.at)}</T>
              {e.changes.map((c, j) => <T key={j} kind="small">{c.field}: was {c.from || 'empty'}, now {c.to || 'empty'}</T>)}
              <T kind="caption">Reason: {e.reason}</T>
            </View>
          ))}
        </Section>
      ) : null}
      <Section title="History">
        {r.history.map((h, i) => (
          <View key={i} style={{ gap: 2 }}>
            <T kind="small" style={{ color: colors.ink }}><T kind="bodyBold">{HISTORY_LABELS[h.action] || h.action}</T> · {h.byName}</T>
            <T kind="caption">{formatWhen(h.at)}</T>
            {h.note ? <T kind="caption">“{h.note}”</T> : null}
          </View>
        ))}
      </Section>
    </Screen>
  );
}
