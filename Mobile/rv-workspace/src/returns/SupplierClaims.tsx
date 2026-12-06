/**
 * The supplier track on one return — RV web's SupplierClaims: procurement
 * records each step with the supplier by hand; accounts confirms the promised
 * money actually arrived, once. Never blocks the customer refund.
 *
 * Which form shows follows the web exactly (lib/supply claimForms): the
 * server's `can.supplierClaims` / `can.supplierMoney` and the claim's status.
 * The promised amount is what the supplier said, typed in rupees; nothing is
 * worked out here. Recording a promise or money received asks first — the
 * server takes each of them once (a second try is refused with its message).
 */
import { useState } from 'react';
import { View } from 'react-native';
import type { ReturnCase, ReturnClaim } from '../api';
import { formatWhen } from '../lib/dates';
import { rupees } from '../lib/format';
import { richTextToPlain } from '../lib/richText';
import {
  canOpenClaim, CLAIM_STATUS_LABEL, claimForms, receivedBody, receivedProblem, SETTLEMENT_LABEL, settlementBody, settlementProblem,
  type SettlementKind,
} from '../lib/supply';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, Field, Segmented, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Choice, StepError, useReturnStep } from './ReturnForms';

const KINDS: { value: SettlementKind; label: string }[] = [
  { value: 'credit_note', label: 'Credit note' }, { value: 'refund', label: 'Refund to us' }, { value: 'free_replacement', label: 'Free replacement' },
];

function Claim({ r, c }: { r: ReturnCase; c: ReturnClaim }) {
  const act = useReturnStep(r.id);
  const base = `claims/${c._id}`;
  const show = claimForms(r, c);
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [courier, setCourier] = useState('');
  const [awb, setAwb] = useState('');
  const [kind, setKind] = useState<SettlementKind>('credit_note');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'bank' | 'deducted'>('bank');
  const [utr, setUtr] = useState('');
  const [prRef, setPrRef] = useState('');
  const got = c.settlement?.received;
  const receivedInput = { method, utr, prRef, note };

  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <T kind="bodyBold">{c.supplierName}</T>
        <Chip label={CLAIM_STATUS_LABEL[c.status] ?? c.status} tone={c.status === 'settled' ? 'ok' : c.status === 'rejected' ? 'bad' : 'info'} />
      </View>
      {c.paymentRequestRef ? <T kind="caption">paid by {c.paymentRequestRef}</T> : null}
      {c.answer?.accepted != null ? (
        <T kind="small">Supplier {c.answer.accepted ? 'accepted' : 'rejected'}{c.answer.reference ? ` (ref ${c.answer.reference})` : ''}{c.answer.note ? ` — ${c.answer.note}` : ''}</T>
      ) : null}
      {c.loss?.recorded ? <T kind="small" style={{ color: colors.bad }}>Recorded as a loss against {c.supplierName}. The customer is refunded anyway.</T> : null}
      {c.shipBack?.trackingNumber ? <T kind="small">Sent back with {c.shipBack.courier} · AWB {c.shipBack.trackingNumber}</T> : null}
      {c.supplierCheck?.passed != null ? <T kind="small">Supplier’s check: {c.supplierCheck.passed ? 'passed' : 'failed'}{c.supplierCheck.notes ? ` — ${richTextToPlain(c.supplierCheck.notes)}` : ''}</T> : null}
      {c.settlement?.kind ? (
        <T kind="small">
          Promised: {SETTLEMENT_LABEL[c.settlement.kind] ?? c.settlement.kind}{c.settlement.amountPaise ? ` of ${rupees(c.settlement.amountPaise / 100)}` : ''}
          {c.settlement.reference ? ` (ref ${c.settlement.reference})` : ''}{c.settlement.promisedAt ? ` · ${formatWhen(c.settlement.promisedAt)}` : ''}
        </T>
      ) : null}
      {got?.at ? (
        <T kind="small" style={{ color: colors.green }}>
          Received {got.method === 'bank' ? `in the bank (UTR ${got.utr})` : got.method === 'deducted' ? `— deducted from ${got.deductedFromRef}` : `— ${got.note}`}
          {got.byName ? ` · confirmed by ${got.byName}` : ''}
        </T>
      ) : null}

      {show.answer ? (
        <>
          <Field label="Supplier’s reference / RMA no." value={ref} onChangeText={setRef} maxLength={120} />
          <Field label="Note (required if rejected)" value={note} onChangeText={setNote} maxLength={1000} />
          <Button
            label="Supplier accepted"
            variant="primary"
            loading={act.isPending}
            onPress={() => act.mutate({ step: `${base}/answer`, body: { accepted: true, reference: ref.trim() || undefined, note: note.trim() || undefined } })}
          />
          <ConfirmButton
            label="Supplier rejected"
            variant="danger"
            question={`Record that ${c.supplierName} rejected the claim? It is written down as a loss against them. The customer is refunded anyway.`}
            confirmLabel="Yes, rejected"
            disabled={!note.trim()}
            loading={act.isPending}
            onConfirm={() => act.mutate({ step: `${base}/answer`, body: { accepted: false, note: note.trim() } })}
          />
        </>
      ) : null}
      {show.shipBack ? (
        <>
          <Field label="Courier (sending it back)" value={courier} onChangeText={setCourier} maxLength={80} />
          <Field label="Tracking number" value={awb} onChangeText={setAwb} maxLength={80} autoCapitalize="characters" />
          <Button
            label="Sent back to supplier"
            disabled={!courier.trim() || !awb.trim()}
            loading={act.isPending}
            onPress={() => act.mutate({ step: `${base}/ship-back`, body: { courier: courier.trim(), trackingNumber: awb.trim() } })}
          />
        </>
      ) : null}
      {show.settlement ? (
        <>
          <T kind="label">What did the supplier promise?</T>
          <Choice value={kind} onChange={setKind} options={KINDS} />
          {kind !== 'free_replacement' ? <Field label="Amount (₹)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" maxLength={10} /> : null}
          <Field label="Their reference" value={ref} onChangeText={setRef} maxLength={120} />
          <ConfirmButton
            label="Record what the supplier promised"
            question={kind === 'free_replacement'
              ? `Record that ${c.supplierName} promised a free replacement?`
              : `Record that ${c.supplierName} promised ${SETTLEMENT_LABEL[kind].toLowerCase()} of ₹${amount.trim() || '—'}? Accounts then waits for this money.`}
            confirmLabel="Yes, record it"
            disabled={!!settlementProblem(kind, amount)}
            loading={act.isPending}
            onConfirm={() => act.mutate({ step: `${base}/settlement`, body: settlementBody(kind, amount, ref) })}
          />
        </>
      ) : null}
      {show.received ? (
        <>
          <T kind="label">{show.replacement ? 'Did the replacement arrive?' : 'Has the money arrived?'}</T>
          {!show.replacement ? (
            <Segmented value={method} onChange={setMethod} options={[{ value: 'bank', label: 'In our bank' }, { value: 'deducted', label: 'Taken off a supplier bill' }]} />
          ) : null}
          {!show.replacement && method === 'bank' ? <Field label="Bank reference (UTR)" value={utr} onChangeText={setUtr} maxLength={120} autoCapitalize="characters" /> : null}
          {!show.replacement && method === 'deducted' ? <Field label="Supplier payment request (PR-0000)" value={prRef} onChangeText={setPrRef} maxLength={20} autoCapitalize="characters" /> : null}
          {show.replacement ? <Field label="How it arrived" value={note} onChangeText={setNote} maxLength={500} /> : null}
          <ConfirmButton
            label="Confirm received"
            question={show.replacement
              ? 'Confirm the free replacement arrived? This closes the claim and cannot be undone here.'
              : 'Confirm this money arrived? It is recorded once against the supplier and cannot be undone here.'}
            confirmLabel="Yes, received"
            disabled={!!receivedProblem(show.replacement, receivedInput)}
            loading={act.isPending}
            onConfirm={() => act.mutate({ step: `${base}/received`, body: receivedBody(show.replacement, receivedInput) })}
          />
        </>
      ) : null}
      <StepError error={act.error} />
    </Card>
  );
}

function OpenClaim({ r }: { r: ReturnCase }) {
  const act = useReturnStep(r.id);
  const [name, setName] = useState(r.supplierName ?? '');
  return (
    <Card style={{ gap: spacing.sm }}>
      <Field label="Supplier name" value={name} onChangeText={setName} maxLength={120} />
      <Button label="Open a supplier claim" disabled={!name.trim()} loading={act.isPending} onPress={() => act.mutate({ step: 'claims', body: { supplierName: name.trim() } })} />
      <StepError error={act.error} />
    </Card>
  );
}

/** Shown when there is a claim, or procurement may open one (the web's own rule). */
export function SupplierClaims({ r }: { r: ReturnCase }) {
  if (!(r.supplierClaims.length > 0 || (r.can.supplierClaims && r.inspection?.passed))) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">Supplier claim</T>
      {r.supplierClaims.length === 0
        ? <T kind="small">No supplier claim — the item came from our own stock, or no supplier was recorded.</T>
        : r.supplierClaims.map((c) => <Claim key={c._id} r={r} c={c} />)}
      {canOpenClaim(r) ? <OpenClaim r={r} /> : null}
    </View>
  );
}
