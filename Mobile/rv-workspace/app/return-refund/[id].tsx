/**
 * The customer refund on a returned item, for accounts — RV web's ReturnRefundBox
 * and RefundPayoutBox, same endpoints:
 *   GET  /staff/returns/:id
 *   POST /staff/returns/:id/refund-preview { serviceLines }    the server's figure for what is ticked
 *   POST /staff/returns/:id/refund { …, expectedAmount }       Razorpay order: the server sends it
 *                                                              bank/cash order: records money already paid back (reference)
 *   POST /staff/returns/:id/payout { bank…, expectedAmount, formKey, rev? }   bank/cash order: send to the admin to pay
 *   POST /staff/returns/:id/payout/cancel { rev }
 *
 * Every figure is the SERVER's: the screen shows the preview for exactly what is
 * ticked, the button carries that number, and it is sent back as `expectedAmount`
 * — the server recomputes and refuses (409) if it moved, then claims the return
 * so a second press, a retry or two people cannot refund twice. Changing a tick
 * drops the confirmation, so the amount confirmed is the amount on screen.
 * Nothing changes here until the server answered; a refusal re-reads everything.
 * The admin's side, as on RV web's RefundPayoutBox:
 *   POST /staff/returns/:id/payout/reveal                       the full account number (audit-logged)
 *   POST /staff/returns/:id/payout/pay { reference, paidAt, via, rev }   paid from the bank — record the UTR
 *   POST /staff/returns/:id/payout/reject { reason, rev }       send it back to accounts
 * "Record it" asks once more with the amount, name and account on screen; the
 * server refuses a second pay (409), and a changed request (rev) is refused too.
 * The full account number lives only in this screen's state.
 */
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { clientId, errorMessage, moneyApi, type Payout, type PayoutVia, type RefundPreview, type ReturnDetail } from '../../src/api';
import { PAYOUT_VIA, payoutPaidProblem } from '../../src/api/money';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { bankProblem, digitsOnly, OFFLINE_REFUND_METHODS, refundBlock, type Bank, type OfflineRefundMethod } from '../../src/lib/money';
import { HOME_KEY, REFUNDS_KEY, RETURNS_KEY, returnRefundKey } from '../../src/work/keys';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../../src/ui';
import { DateField } from '../../src/ui/DateField';
import { DetailSkeleton, ReasonBox } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

function Line({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
      <T kind={strong ? 'bodyBold' : 'small'} style={{ flex: 1 }}>{k}</T>
      <T kind={strong ? 'bodyBold' : 'small'}>{v}</T>
    </View>
  );
}

function PickupChanges({ changes }: { changes?: NonNullable<ReturnDetail['refundDetail']>['deductionChanges'] }) {
  if (!changes?.length) return null;
  return (
    <View style={{ backgroundColor: colors.warnSoft, borderRadius: radius.md, padding: 10, gap: 2 }}>
      <T kind="label" style={{ color: colors.warn }}>The pickup cost was changed after inspection</T>
      {changes.map((c, i) => (
        <T key={`${c.at}-${i}`} kind="caption">
          {rupees(c.from)} → {rupees(c.to)}{c.byName ? ` by ${c.byName}` : ''}, {formatWhen(c.at)}. Reason: {c.reason}
        </T>
      ))}
    </View>
  );
}

/** After any refund answer: re-read this return, the refund lists and Home. */
function useAfter(id: string) {
  const qc = useQueryClient();
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: returnRefundKey(id) }),
    qc.invalidateQueries({ queryKey: REFUNDS_KEY }),
    qc.invalidateQueries({ queryKey: RETURNS_KEY }),
    qc.invalidateQueries({ queryKey: HOME_KEY }),
  ]);
}

const EMPTY_BANK: Bank = { accountName: '', accountNumber: '', accountNumberConfirm: '', ifsc: '', bankName: '', upiId: '' };

/** Accounts: the customer's bank details → "Send to admin for payment" (also the edit form, with the waiting request's rev). */
function PayoutForm({ r, amount, services, creditNoteNo, editing, onDone }: {
  r: ReturnDetail; amount: number; services: string[]; creditNoteNo: string; editing?: Payout | null; onDone?: () => void;
}) {
  const after = useAfter(r.id);
  const from = editing ?? r.payout ?? null; // a sent-back request prefills (never the number)
  const [bank, setBank] = useState<Bank>({ ...EMPTY_BANK, accountName: from?.accountName ?? '', ifsc: from?.ifsc ?? '', bankName: from?.bankName ?? '', upiId: from?.upiId ?? '' });
  const [confirming, setConfirming] = useState(false);
  // One key per form opening: the server stores a double tap or a retried send once.
  const formKey = useRef(clientId());
  const set = (k: keyof Bank) => (v: string) => {
    setConfirming(false);
    setBank((b) => ({ ...b, [k]: k === 'accountNumber' || k === 'accountNumberConfirm' ? digitsOnly(v) : v }));
  };
  const problem = bankProblem(bank);
  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => moneyApi.requestPayout(r.id, { bank, serviceLines: services, creditNoteNo, expectedAmount: amount, formKey: formKey.current, rev: editing?.rev }),
    onSuccess: () => {
      // The account number never stays in memory after it was sent.
      setBank((b) => ({ ...b, accountNumber: '', accountNumberConfirm: '' }));
      showToast({ text: editing ? 'Bank details saved' : 'Sent to the admin to pay', icon: 'checkmark-circle-outline', tone: 'ok' });
      onDone?.();
    },
    onError: () => setConfirming(false),
    onSettled: after,
  });
  const touched = !!(bank.accountNumber || bank.accountNumberConfirm || bank.ifsc);

  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{editing ? 'Change the bank details' : 'Customer’s bank account — the admin pays the refund to this'}</T>
      <Field label="Account holder name" maxLength={120} autoComplete="off" value={bank.accountName} onChangeText={set('accountName')} />
      <Field label="Account number" keyboardType="number-pad" autoComplete="off" value={bank.accountNumber} onChangeText={set('accountNumber')} />
      <Field label="Account number again" keyboardType="number-pad" autoComplete="off" contextMenuHidden value={bank.accountNumberConfirm} onChangeText={set('accountNumberConfirm')} />
      <Field label="IFSC" placeholder="e.g. SBIN0001234" maxLength={11} autoCapitalize="characters" autoComplete="off" value={bank.ifsc} onChangeText={set('ifsc')} />
      <Field label="Bank name" maxLength={120} autoComplete="off" value={bank.bankName} onChangeText={set('bankName')} />
      <Field label="UPI ID (optional)" placeholder="e.g. name@okaxis" maxLength={100} autoCapitalize="none" autoComplete="off" value={bank.upiId} onChangeText={set('upiId')} />
      {problem && touched ? <T kind="small" style={{ color: colors.warn }}>{problem}</T> : null}
      {send.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(send.error)}</T> : null}
      {confirming ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="bodyBold">
            {editing ? `Save these bank details for the ${rupees(amount)} refund?` : `Send ${rupees(amount)} to the admin to pay into account ending ${bank.accountNumber.slice(-4)}?`}
          </T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setConfirming(false)} style={{ flex: 1 }} disabled={send.isPending} />
            <Button label={editing ? 'Yes, save' : `Yes, send ${rupees(amount)}`} variant="primary" onPress={() => send.mutate()} loading={send.isPending} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {editing && onDone ? <Button label="Back" onPress={onDone} style={{ flex: 1 }} /> : null}
          <Button
            label={editing ? 'Save the new details' : `Send ${rupees(amount)} to admin for payment`}
            variant="primary"
            onPress={() => setConfirming(true)}
            disabled={!!problem || amount <= 0}
            style={{ flex: 1 }}
          />
        </View>
      )}
    </View>
  );
}

/** The request waiting for the admin: what is to be paid, and what accounts may still do. */
function PayoutWaiting({ r, payout, amount, services, creditNoteNo }: { r: ReturnDetail; payout: Payout; amount: number; services: string[]; creditNoteNo: string }) {
  const after = useAfter(r.id);
  const [mode, setMode] = useState<null | 'edit' | 'cancel'>(null);
  const cancel = useMutation({
    meta: { haptic: true },
    mutationFn: () => moneyApi.cancelPayout(r.id, payout.rev),
    onSuccess: () => { setMode(null); showToast({ text: 'Request cancelled', icon: 'checkmark-circle-outline', tone: 'ok' }); },
    onError: () => setMode(null),
    onSettled: after,
  });
  if (mode === 'edit') {
    return <PayoutForm r={r} amount={amount} services={services} creditNoteNo={creditNoteNo} editing={payout} onDone={() => setMode(null)} />;
  }
  return (
    <View style={{ gap: spacing.sm }}>
      <Chip label={payout.statusLabel || 'Waiting for the admin to pay'} tone="warn" />
      <Line k="To pay" v={rupees(payout.amount)} strong />
      <Line k="Account holder" v={payout.accountName} />
      <Line k="Account number" v={payout.accountNumber} />
      <Line k="IFSC" v={payout.ifsc} />
      <Line k="Bank" v={payout.bankName} />
      {payout.upiId ? <Line k="UPI ID" v={payout.upiId} /> : null}
      <T kind="caption">Sent by {payout.requestedByName || '—'}{payout.requestedAt ? ` · ${formatWhen(payout.requestedAt)}` : ''}</T>
      {payout.can.pay || payout.can.reject ? <AdminPayout r={r} payout={payout} /> : <T kind="small">The admin pays this from the bank and records the UTR — the refund then completes here.</T>}
      {!payout.can.pay && payout.revealedAt ? (
        <T kind="small" style={{ color: colors.warn }}>
          Admin is paying this{payout.revealedByName ? ` (${payout.revealedByName})` : ''} — it can no longer be edited or cancelled here.
        </T>
      ) : null}
      {cancel.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(cancel.error)}</T> : null}
      {mode === 'cancel' ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="bodyBold">Cancel this {rupees(payout.amount)} request? The admin will not pay it.</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Keep it" onPress={() => setMode(null)} style={{ flex: 1 }} disabled={cancel.isPending} />
            <Button label="Cancel request" variant="danger" onPress={() => cancel.mutate()} loading={cancel.isPending} style={{ flex: 1 }} />
          </View>
        </View>
      ) : payout.can.edit || payout.can.cancel ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {payout.can.edit ? <Button label="Edit bank details" onPress={() => setMode('edit')} style={{ flex: 1 }} /> : null}
          {payout.can.cancel ? <Button label="Cancel request" variant="danger" onPress={() => setMode('cancel')} style={{ flex: 1 }} /> : null}
        </View>
      ) : null}
    </View>
  );
}

/** The admin: see the full number, pay from the bank and record the UTR — or send it back. */
function AdminPayout({ r, payout }: { r: ReturnDetail; payout: Payout }) {
  const after = useAfter(r.id);
  const [full, setFull] = useState<string | null>(null);
  const [via, setVia] = useState<PayoutVia>('bank_transfer');
  const [reference, setReference] = useState('');
  const [paidAt, setPaidAt] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const reveal = useMutation({ mutationFn: () => moneyApi.revealPayout(r.id), onSuccess: setFull });
  const pay = useMutation({
    meta: { haptic: true },
    mutationFn: () => moneyApi.payPayout(r.id, { reference, paidAt, via, rev: payout.rev }),
    onSuccess: () => showToast({ text: `${rupees(payout.amount)} recorded as paid`, icon: 'checkmark-circle-outline', tone: 'ok' }),
    onSettled: () => { setConfirming(false); return after(); },
  });
  const reject = useMutation({
    meta: { haptic: true },
    mutationFn: (reason: string) => moneyApi.rejectPayout(r.id, reason, payout.rev),
    onSuccess: () => { setRejecting(false); showToast({ text: 'Sent back to Accounts', icon: 'arrow-undo-outline' }); },
    onSettled: after,
  });
  const busy = pay.isPending || reject.isPending;
  const problem = payoutPaidProblem({ reference });
  return (
    <View style={{ gap: spacing.sm }}>
      {full ? <Line k="Full account number" v={full} strong /> : (
        <Button label="Show full account number" icon="eye-outline" onPress={() => reveal.mutate()} loading={reveal.isPending} />
      )}
      {reveal.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(reveal.error)}</T> : null}
      {payout.can.pay ? (
        <View style={{ gap: spacing.sm, backgroundColor: colors.bg, borderRadius: radius.md, padding: 10 }}>
          <T kind="bodyBold">Paid it from the bank? Record it.</T>
          <T kind="label">How you paid</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {PAYOUT_VIA.map((m) => (
              <Pressable key={m.value} onPress={() => { setConfirming(false); setVia(m.value); }} accessibilityRole="radio" accessibilityState={{ selected: via === m.value }}>
                <Chip label={m.label} tone={via === m.value ? 'ok' : 'grey'} />
              </Pressable>
            ))}
          </View>
          <Field label="UTR / reference (required)" placeholder="e.g. UTR 412345678901" value={reference} onChangeText={(v) => { setConfirming(false); setReference(v); }} maxLength={120} autoCapitalize="characters" />
          <DateField label="Date paid (optional)" value={paidAt} onChange={setPaidAt} />
          {pay.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(pay.error)}</T> : null}
          {confirming ? (
            <View style={{ gap: spacing.sm }}>
              <T kind="bodyBold" style={{ color: colors.warn }}>
                Record {rupees(payout.amount)} as paid to {payout.accountName} ({full ?? payout.accountNumber}), ref {reference.trim()}? Only once the money has left the bank.
              </T>
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Button label="Back" onPress={() => setConfirming(false)} disabled={busy} style={{ flex: 1 }} />
                <Button label="Yes, record it" variant="primary" onPress={() => pay.mutate()} loading={pay.isPending} style={{ flex: 1 }} />
              </View>
            </View>
          ) : (
            <>
              {problem && reference ? <T kind="caption" style={{ color: colors.warn }}>{problem}</T> : null}
              <Button label={`I’ve paid ${rupees(payout.amount)} — record it`} variant="primary" icon="checkmark-done-outline" disabled={!!problem || busy} onPress={() => setConfirming(true)} />
            </>
          )}
        </View>
      ) : null}
      {payout.can.reject ? (
        rejecting ? (
          <ReasonBox label="Why are you sending it back? (Accounts sees this)" confirmLabel="Send back to Accounts" busy={reject.isPending} onCancel={() => setRejecting(false)} onConfirm={(reason) => reject.mutate(reason)} />
        ) : (
          <Button label="Send back to Accounts" variant="danger" icon="arrow-undo-outline" disabled={busy} onPress={() => setRejecting(true)} />
        )
      ) : null}
      {reject.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(reject.error)}</T> : null}
    </View>
  );
}

function Tick({ label, on, disabled, onPress }: { label: string; on: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 6, opacity: disabled ? 0.5 : 1 }}
    >
      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.green : colors.muted} />
      <T style={{ flex: 1 }}>{label}</T>
    </Pressable>
  );
}

function RefundBox({ r }: { r: ReturnDetail }) {
  const after = useAfter(r.id);
  const [services, setServices] = useState<string[]>([]);
  const [creditNoteNo, setCreditNoteNo] = useState('');
  // Money that leaves us cannot be pulled back: the first press only asks, the second sends.
  const [confirming, setConfirming] = useState(false);
  const offline = r.refundRoute === 'offline';
  const [paidSelf, setPaidSelf] = useState(false);
  const [offlineMethod, setOfflineMethod] = useState<OfflineRefundMethod>('bank_transfer');
  const [reference, setReference] = useState('');
  const [paidAt, setPaidAt] = useState('');
  const waiting = offline && r.payout?.status === 'waiting_admin';
  const toAdmin = offline && !paidSelf;

  const preview = useQuery({
    queryKey: [...returnRefundKey(r.id), 'preview', services],
    queryFn: () => moneyApi.refundPreview(r.id, services),
    retry: 0,
  });
  const p: RefundPreview | undefined = preview.data;

  const send = useMutation({
    meta: { haptic: true },
    mutationFn: (amount: number) => moneyApi.sendReturnRefund(r.id, {
      serviceLines: services, creditNoteNo, expectedAmount: amount,
      ...(offline && { offline: { offlineMethod, reference, paidAt } }),
    }),
    onSuccess: () => showToast({ text: offline ? 'Refund recorded' : 'Refund sent', icon: 'checkmark-circle-outline', tone: 'ok' }),
    // Refused (the amount moved, over the limit, already sent): back to the first step and re-read.
    onError: () => setConfirming(false),
    onSettled: after,
  });

  const block = p ? refundBlock(p, { offline, reference }) : '';
  const methodLabel = OFFLINE_REFUND_METHODS.find((m) => m.value === offlineMethod)?.label;

  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="bodyBold">{offline ? 'Refund by bank transfer' : 'Refund to the customer’s original payment'}</T>
      {offline && !waiting ? (
        <T kind="small">
          {toAdmin
            ? 'This order was paid by bank transfer or cash, so the site cannot send the money. Enter the customer’s bank details and send it to the admin, who pays it and records the UTR.'
            : 'Already paid the customer back yourself (for example cash at the counter)? Record it here with the reference.'}
        </T>
      ) : null}
      {offline && !waiting && r.payout?.status === 'rejected' ? (
        <T kind="small" style={{ color: colors.bad }}>
          The admin sent this back{r.payout.decidedByName ? ` (${r.payout.decidedByName})` : ''}: {r.payout.rejectReason}. Fix the details and send it again.
        </T>
      ) : null}

      {preview.isPending ? <T kind="small">Working out the refund…</T> : null}
      {preview.error ? <ErrorState message={errorMessage(preview.error)} onRetry={() => void preview.refetch()} /> : null}

      {p ? (
        <>
          <PickupChanges changes={r.refundDetail?.deductionChanges} />
          <View style={{ backgroundColor: colors.bg, borderRadius: radius.md, padding: 10, gap: 4 }}>
            <Line k="Item(s) — what the customer paid" v={rupees(p.breakdown.goodsNet)} />
            {p.breakdown.shippingShare > 0 ? <Line k="Delivery charge share (our fault)" v={`+ ${rupees(p.breakdown.shippingShare)}`} /> : null}
            {p.breakdown.service > 0 ? <Line k="Installation (our fault)" v={`+ ${rupees(p.breakdown.service)}`} /> : null}
            {p.breakdown.pickupDeduction > 0 ? <Line k="Pickup cost (customer’s reason)" v={`− ${rupees(p.breakdown.pickupDeduction)}`} /> : null}
            {p.breakdown.restocking > 0 ? <Line k="Restocking" v={`− ${rupees(p.breakdown.restocking)}`} /> : null}
            <Line k="Refund" v={rupees(p.refundNow)} strong />
            {p.refundNow < p.breakdown.total ? <T kind="caption" style={{ color: colors.warn }}>Capped at what is left of what the customer paid on this order.</T> : null}
          </View>

          {waiting && r.payout ? (
            <PayoutWaiting r={r} payout={r.payout} amount={p.refundNow} services={services} creditNoteNo={creditNoteNo} />
          ) : (
            <>
              {p.hasOurFault && p.serviceLineOptions.length > 0 ? (
                <View>
                  <T kind="label">Installation on the bill to refund (our fault)</T>
                  {p.serviceLineOptions.map((o) => (
                    <Tick
                      key={o.orderItemId}
                      label={`${o.name} — paid ${rupees(o.netPaid)}${o.alreadyRefunded ? ' (already refunded)' : ''}`}
                      on={services.includes(o.orderItemId)}
                      disabled={o.alreadyRefunded || send.isPending}
                      onPress={() => { setConfirming(false); setServices((s) => (s.includes(o.orderItemId) ? s.filter((x) => x !== o.orderItemId) : [...s, o.orderItemId])); }}
                    />
                  ))}
                </View>
              ) : null}
              <Field label="GST credit note number (optional)" value={creditNoteNo} onChangeText={setCreditNoteNo} maxLength={60} />

              {toAdmin ? (
                p.canSend
                  ? <PayoutForm key={r.payout?.rev ?? 0} r={r} amount={p.refundNow} services={services} creditNoteNo={creditNoteNo} />
                  : <T kind="small" style={{ color: colors.warn }}>Customer refunds are sent by the accounts team or an admin.</T>
              ) : (
                <>
                  {offline ? (
                    <View style={{ gap: spacing.sm }}>
                      <T kind="label">How you paid it back</T>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {OFFLINE_REFUND_METHODS.map((m) => (
                          <Pressable
                            key={m.value}
                            onPress={() => { setConfirming(false); setOfflineMethod(m.value); }}
                            accessibilityRole="radio"
                            accessibilityState={{ selected: offlineMethod === m.value }}
                            style={{
                              paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1,
                              borderColor: offlineMethod === m.value ? colors.green : colors.line, backgroundColor: offlineMethod === m.value ? colors.greenSoft : colors.card,
                            }}
                          >
                            <T kind="label" style={{ color: offlineMethod === m.value ? colors.green : colors.ink2 }}>{m.label}</T>
                          </Pressable>
                        ))}
                      </View>
                      <Field label="UTR / reference (required)" placeholder="e.g. UTR 412345678901" value={reference} onChangeText={(v) => { setConfirming(false); setReference(v); }} maxLength={80} />
                      <DateField label="Date paid (optional)" value={paidAt} onChange={setPaidAt} />
                    </View>
                  ) : null}
                  {block ? <T kind="small" style={{ color: colors.warn }}>{block}</T> : null}
                  {send.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(send.error)}</T> : null}
                  {confirming ? (
                    <View style={{ gap: spacing.sm, backgroundColor: colors.warnSoft, borderRadius: radius.md, padding: 10 }}>
                      <T kind="bodyBold">
                        {offline
                          ? `Record ${rupees(p.refundNow)} as paid back by ${methodLabel} (ref ${reference.trim()})? Only do this once the money has left our bank.`
                          : `Send ${rupees(p.refundNow)} to the customer’s original payment? This cannot be undone.`}
                      </T>
                      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                        <Button label="Back" onPress={() => setConfirming(false)} style={{ flex: 1 }} disabled={send.isPending} />
                        <Button
                          label={offline ? `Yes, record ${rupees(p.refundNow)}` : `Yes, send ${rupees(p.refundNow)}`}
                          variant="primary"
                          onPress={() => send.mutate(p.refundNow)}
                          loading={send.isPending}
                          disabled={preview.isFetching}
                          style={{ flex: 1 }}
                        />
                      </View>
                    </View>
                  ) : (
                    <Button
                      label={offline ? `Record refund of ${rupees(p.refundNow)}` : `Send refund of ${rupees(p.refundNow)}`}
                      variant="primary"
                      icon="send-outline"
                      onPress={() => setConfirming(true)}
                      disabled={!!block || preview.isFetching || send.isPending}
                    />
                  )}
                </>
              )}
              {offline ? (
                <Button
                  label={paidSelf ? 'Send the bank details to the admin instead' : 'Already paid the customer yourself? Record it instead'}
                  variant="ghost"
                  onPress={() => { setConfirming(false); setPaidSelf((x) => !x); }}
                />
              ) : null}
            </>
          )}
        </>
      ) : null}
    </Card>
  );
}

function Done({ r }: { r: ReturnDetail }) {
  const d = r.refundDetail!;
  return (
    <Card style={{ gap: 4 }}>
      <T kind="bodyBold" style={{ color: colors.green }}>Refund {d.status === 'completed' ? 'sent' : 'on its way'}: {rupees(d.finalAmount ?? 0)}</T>
      <Line k="Item(s)" v={rupees(d.productValue ?? 0)} />
      {d.shippingShare ? <Line k="Delivery charge share" v={`+ ${rupees(d.shippingShare)}`} /> : null}
      {(d.serviceLines ?? []).map((l) => <Line key={l.orderItemId} k={l.name} v={`+ ${rupees(l.amountPaise / 100)}`} />)}
      {d.pickupDeduction ? <Line k={`Pickup cost${d.pickupDeductionReason ? ` (${d.pickupDeductionReason})` : ''}`} v={`− ${rupees(d.pickupDeduction)}`} /> : null}
      {d.creditNoteNo ? <Line k="GST credit note" v={d.creditNoteNo} /> : null}
      <PickupChanges changes={d.deductionChanges} />
    </Card>
  );
}

export default function ReturnRefund() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = String(params.id ?? '');
  const q = useQuery({ queryKey: returnRefundKey(id), queryFn: () => moneyApi.returnDetail(id) });
  const qc = useQueryClient();
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: returnRefundKey(id) }));
  if (q.isPending) return <DetailSkeleton />;
  if (q.error && !q.data) {
    return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  }
  const r = q.data;
  const done = r.refundDetail?.status === 'completed' || r.refundDetail?.status === 'processing';
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: r.ref }} />
      <Card style={{ gap: 4 }}>
        <T kind="h2">{r.ref}</T>
        <T kind="small">{[r.customer, r.orderNumber ? `order ${r.orderNumber}` : ''].filter(Boolean).join(' · ')}</T>
        {r.items.map((i, n) => <T key={`${i.name}-${n}`} kind="small">{i.name} × {i.quantity} — {i.reasonLabel}</T>)}
        {r.stage ? <Chip label={r.stage} tone="info" /> : null}
      </Card>
      {done ? <Done r={r} /> : r.can.refund ? <RefundBox r={r} /> : (
        <Card><T kind="small">This return is not waiting for a refund from you. Accounts sends the refund once the return has passed inspection.</T></Card>
      )}
      <T kind="caption" style={{ textAlign: 'center' }}>Pickup, inspection and supplier claims on a return are done on RV web.</T>
    </Screen>
  );
}
