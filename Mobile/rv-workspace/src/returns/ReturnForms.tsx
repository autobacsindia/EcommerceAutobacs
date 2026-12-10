/**
 * The steps on one return — RV web's ReturnPanel forms (Check 1, pickup, the
 * supplier's check, Check 2) on the phone, the same endpoints and bodies.
 *
 * Which form shows comes from the server's `can` flags on the return. Nothing
 * is optimistic: the return on screen is replaced only by the server's answer;
 * a refusal (someone did the step first) shows the server's words and the
 * return is read again. The button is off while sending. RV web sends no
 * version or idempotency key on these steps — the server's state machine
 * refuses a step that was already taken — and the app sends the same.
 *
 * Steps that message the customer (approve, reject, a failed pickup) or record
 * a booked courier ask first. The pickup cost is the real cost the person
 * types; what comes off the refund is the server's sum, shown on the refund.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, supplyApi, type FaultChoices, type Frame, type ReturnCase, type ReturnFault } from '../api';
import {
  anyCustomerFault, atSupplier, DEST_OTHER, DEST_WAREHOUSE, DISPOSITIONS, FAIL_ACTIONS, FAULT_LABEL, faultKey, faultNow, initialFaults,
  inspectionBody, inspectionProblem, MAX_RETURN_PHOTOS, pickupFailWarning, reviewBody, reviewProblem,
} from '../lib/supply';
import { richTextToPlain } from '../lib/richText';
import { HOME_KEY, REFUNDS_KEY, RETURNS_KEY, returnCaseKey } from '../work/keys';
import { PhotoStrip } from '../orders/dispatchParts';
import { colors } from '../theme';
import { Button, Field, Segmented, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Section } from '../ui/kit';
import { FilterChip } from '../ui/premium';
import { showToast } from '../ui/toast';

type Step = { step: string; body: Record<string, unknown>; photos?: Frame[]; done?: string };

/** One step: the server's return replaces the screen's; a refusal re-reads it; the lists it moved between refresh. */
export function useReturnStep(id: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { haptic: true },
    mutationFn: (s: Step) => supplyApi.returnAction(id, s.step, s.body, s.photos),
    onSuccess: (r, s) => {
      qc.setQueryData(returnCaseKey(id), r);
      showToast({ text: s.done ?? `Saved · ${r.ref}`, icon: 'checkmark-circle-outline', tone: 'ok' });
    },
    onError: () => void qc.invalidateQueries({ queryKey: returnCaseKey(id) }),
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: RETURNS_KEY, predicate: (q) => q.queryKey[1] !== 'one' }),
      qc.invalidateQueries({ queryKey: REFUNDS_KEY }),
      qc.invalidateQueries({ queryKey: HOME_KEY }),
    ]),
  });
}

export const Problem = ({ text }: { text?: string | null }) => (text ? <T kind="small" style={{ color: colors.bad }}>{text}</T> : null);
export const StepError = ({ error }: { error: unknown }) => (error ? <Problem text={errorMessage(error)} /> : null);

export function Choice<V extends string>({ value, onChange, options }: { value: V | ''; onChange: (v: V) => void; options: readonly { value: V; label: string }[] }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {options.map((o) => <FilterChip key={o.value} label={o.label} on={value === o.value} onPress={() => onChange(o.value)} />)}
    </View>
  );
}

const FAULT_OPTIONS: { value: ReturnFault; label: string }[] = [{ value: 'ours', label: FAULT_LABEL.ours }, { value: 'customer', label: FAULT_LABEL.customer }];
const PASS_OPTIONS = [{ value: 'pass', label: 'Passed' }, { value: 'fail', label: 'Failed' }] as const;
const passOf = (v: 'pass' | 'fail' | null) => (v === null ? null : v === 'pass');

// ── Check 1 ──────────────────────────────────────────────────────────────────

export function ReviewForm({ r }: { r: ReturnCase }) {
  const act = useReturnStep(r.id);
  const [faults, setFaults] = useState<FaultChoices>(() => initialFaults(r.lines));
  const [dest, setDest] = useState<string>(DEST_WAREHOUSE);
  const [otherSupplier, setOtherSupplier] = useState('');
  const [notes, setNotes] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const input = { faults, dest, otherSupplier, notes };
  const problem = reviewProblem(r.lines, input);
  const destinations = [
    { value: DEST_WAREHOUSE, label: 'Our warehouse' },
    ...r.destinationOptions.suppliers.map((s) => ({ value: s, label: `Straight to ${s}` })),
    { value: DEST_OTHER, label: 'Another supplier' },
  ];

  return (
    <Section title="Check 1 — the customer’s photos and video">
      {r.lines.map((l, i) => {
        const key = faultKey(l, i);
        const f = faults[key];
        return (
          <View key={key} style={{ gap: 6 }}>
            <T kind="bodyBold">{l.name}</T>
            <T kind="small">{l.reasonLabel}</T>
            <Segmented value={f.confirmed} onChange={(v) => setFaults({ ...faults, [key]: { ...f, confirmed: v } })} options={FAULT_OPTIONS} />
            {f.confirmed !== l.fault.claimed ? (
              <Field label="Why is it different from what the customer said? (required)" value={f.note} maxLength={500} onChangeText={(note) => setFaults({ ...faults, [key]: { ...f, note } })} />
            ) : null}
          </View>
        );
      })}
      <T kind="label">Where does the item go?</T>
      <Choice value={dest} onChange={setDest} options={destinations} />
      {dest === DEST_OTHER ? <Field label="Supplier name" value={otherSupplier} onChangeText={setOtherSupplier} maxLength={120} /> : null}
      <T kind="caption">Send big or heavy items straight to the supplier.</T>
      <Field label="Note (optional)" value={notes} onChangeText={setNotes} maxLength={1000} />
      {!rejecting ? (
        <>
          <ConfirmButton
            label="Approve"
            question="Approve this return? The customer is told it was approved, and the pickup step opens."
            confirmLabel="Yes, approve"
            disabled={!!problem}
            loading={act.isPending}
            onConfirm={() => act.mutate({ step: 'review', body: reviewBody(input), done: `Approved · ${r.ref}` })}
          />
          <Problem text={problem} />
          <Button label="Reject…" variant="danger" disabled={act.isPending} onPress={() => setRejecting(true)} />
        </>
      ) : (
        <>
          <Field label="Why is it rejected? The customer is told." value={reason} onChangeText={setReason} multiline maxLength={1000} />
          <ConfirmButton
            label="Reject return"
            variant="danger"
            question="Reject this return? The customer is sent this reason. This cannot be undone here."
            confirmLabel="Yes, reject"
            disabled={!reason.trim()}
            loading={act.isPending}
            onConfirm={() => act.mutate({ step: 'review', body: { decision: 'reject', rejectionReason: reason.trim() }, done: `Rejected · ${r.ref}` })}
          />
          <Button label="Back" onPress={() => setRejecting(false)} disabled={act.isPending} />
        </>
      )}
      <StepError error={act.error} />
    </Section>
  );
}

// ── Pickup ───────────────────────────────────────────────────────────────────

export function PickupForm({ r }: { r: ReturnCase }) {
  const act = useReturnStep(r.id);
  const toSupplier = r.destination === 'supplier';
  const [provider, setProvider] = useState(r.courier?.provider || '');
  const [awb, setAwb] = useState(r.courier?.trackingNumber || '');
  const [bookedBy, setBookedBy] = useState<'us' | 'supplier'>(r.pickup?.bookedBy === 'supplier' ? 'supplier' : 'us');
  const [failing, setFailing] = useState(false);
  const [failNote, setFailNote] = useState('');
  const booked = r.status === 'courier_booked';

  return (
    <Section title={toSupplier ? `Pickup — straight to ${r.supplierName ?? 'the supplier'}` : 'Pickup to our warehouse'}>
      {r.can.pickup ? (
        <>
          <T kind="small">Book the pickup with the courier first, then record it here. Nothing is booked from this screen.</T>
          <Field label="Courier name" value={provider} onChangeText={setProvider} maxLength={80} />
          <Field label="Tracking / AWB number" value={awb} onChangeText={setAwb} maxLength={80} autoCapitalize="characters" />
          {toSupplier ? (
            <Segmented value={bookedBy} onChange={setBookedBy} options={[{ value: 'supplier', label: 'The supplier booked it' }, { value: 'us', label: 'We booked it' }]} />
          ) : null}
          <ConfirmButton
            label={booked ? 'Correct courier details' : 'Save pickup'}
            question={`${booked ? 'Change' : 'Record'} the pickup as ${provider.trim() || '—'} · ${awb.trim() || '—'}? The customer is emailed the pickup details.`}
            confirmLabel="Yes, save"
            disabled={!provider.trim() || !awb.trim()}
            loading={act.isPending}
            onConfirm={() => act.mutate({ step: 'pickup', body: { provider: provider.trim(), trackingNumber: awb.trim(), bookedBy }, done: `Pickup saved · ${r.ref}` })}
          />
        </>
      ) : null}
      {r.can.droppedAtStore ? (
        <ConfirmButton
          label="Customer dropped it at the store"
          variant="outline"
          question="Mark this item as handed over at our store? The customer is emailed that we have it, and it goes to inspection."
          confirmLabel="Yes, we have it"
          loading={act.isPending}
          onConfirm={() => act.mutate({ step: 'dropped-at-store', body: {} })}
        />
      ) : null}
      {r.can.received ? (
        <ConfirmButton
          label={toSupplier ? 'The supplier has it' : 'Received at our warehouse'}
          variant="outline"
          question={toSupplier ? 'Has the supplier confirmed the item reached them? The customer is emailed that it arrived.' : 'Is the item in our warehouse now? The customer is emailed that it arrived, and it goes to inspection.'}
          confirmLabel="Yes, received"
          loading={act.isPending}
          onConfirm={() => act.mutate({ step: 'received', body: {} })}
        />
      ) : null}
      {r.can.pickup && !failing ? <Button label="Pickup failed…" variant="danger" disabled={act.isPending} onPress={() => setFailing(true)} /> : null}
      {failing ? (
        <>
          <Field label="What happened? (customer not home, refused…)" value={failNote} onChangeText={setFailNote} maxLength={500} />
          <T kind="small" style={{ color: colors.warn }}>{pickupFailWarning(r.pickupAttempts)}</T>
          <ConfirmButton
            label="Record failed pickup"
            variant="danger"
            question={pickupFailWarning(r.pickupAttempts)}
            confirmLabel="Yes, record it"
            disabled={!failNote.trim()}
            loading={act.isPending}
            onConfirm={() => act.mutate({ step: 'pickup-failed', body: { note: failNote.trim(), expectedAttempts: r.pickupAttempts ?? 0 } }, { onSuccess: () => { setFailing(false); setFailNote(''); } })}
          />
          <Button label="Back" onPress={() => setFailing(false)} disabled={act.isPending} />
        </>
      ) : null}
      <StepError error={act.error} />
    </Section>
  );
}

// ── The supplier's check (procurement) ───────────────────────────────────────

export function SupplierCheckForm({ r }: { r: ReturnCase }) {
  const act = useReturnStep(r.id);
  const [passed, setPassed] = useState<'pass' | 'fail' | null>(null);
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<Frame[]>([]);
  return (
    <Section title="The supplier’s check">
      <Segmented value={passed} onChange={setPassed} options={[...PASS_OPTIONS]} />
      <Field label="What the supplier said" value={notes} onChangeText={setNotes} multiline maxLength={1000} />
      <PhotoStrip photos={photos} onChange={setPhotos} max={MAX_RETURN_PHOTOS} label="The supplier’s photos (optional)" />
      <Button
        label="Save the supplier’s check"
        variant="primary"
        disabled={passed === null || !notes.trim()}
        loading={act.isPending}
        onPress={() => act.mutate({ step: 'supplier-check', body: { passed: passOf(passed), notes: notes.trim() }, photos })}
      />
      <T kind="caption">Operations then confirms it — they decide whose fault it is for the customer.</T>
      <StepError error={act.error} />
    </Section>
  );
}

// ── Check 2 ──────────────────────────────────────────────────────────────────

export function InspectionForm({ r }: { r: ReturnCase }) {
  const act = useReturnStep(r.id);
  const supplierSide = atSupplier(r);
  const [passed, setPassed] = useState<'pass' | 'fail' | null>(() => {
    const p = supplierSide ? r.inspection?.supplierCheck?.passed : null;
    return p == null ? null : p ? 'pass' : 'fail';
  });
  const [notes, setNotes] = useState('');
  const [disposition, setDisposition] = useState('');
  const [failAction, setFailAction] = useState('');
  const [faults, setFaults] = useState<FaultChoices>({});
  const [pickupCost, setPickupCost] = useState('');
  const [pickupReason, setPickupReason] = useState('');
  const [photos, setPhotos] = useState<Frame[]>([]);
  const [problem, setProblem] = useState('');
  const input = { passed: passOf(passed), notes, disposition, failAction, faults, pickupCost, pickupReason, photos: photos.length };

  const submit = () => {
    const p = inspectionProblem(r, input);
    setProblem(p);
    if (p) return;
    act.mutate({ step: 'inspection', body: inspectionBody(r, input), photos, done: `Inspection saved · ${r.ref}` });
  };

  return (
    <Section title={supplierSide ? 'Check 2 — confirm the supplier’s check' : 'Check 2 — inspect the item'}>
      {supplierSide && r.inspection?.supplierCheck ? (
        <T kind="small">Supplier: {r.inspection.supplierCheck.passed ? 'passed' : 'failed'}{r.inspection.supplierCheck.notes ? ` — ${richTextToPlain(r.inspection.supplierCheck.notes)}` : ''}</T>
      ) : null}
      <Segmented value={passed} onChange={setPassed} options={[...PASS_OPTIONS]} />
      <Field label="What you found" value={notes} onChangeText={setNotes} multiline maxLength={1000} />
      {passed === 'pass' ? (
        <>
          <T kind="label">What happens to the item?</T>
          <Choice value={disposition} onChange={setDisposition} options={DISPOSITIONS} />
        </>
      ) : null}
      {passed === 'fail' ? (
        <>
          <T kind="label">The item…</T>
          <Choice value={failAction} onChange={setFailAction} options={FAIL_ACTIONS} />
        </>
      ) : null}
      {r.lines.map((l, i) => {
        const key = faultKey(l, i);
        const now = faults[key]?.confirmed || faultNow(l);
        return (
          <View key={key} style={{ gap: 6 }}>
            <T kind="small">{l.name}</T>
            <Segmented value={now} onChange={(v) => setFaults({ ...faults, [key]: { confirmed: v, note: faults[key]?.note || '' } })} options={FAULT_OPTIONS} />
            {faults[key] && faults[key].confirmed !== faultNow(l) ? (
              <Field label="Why change it? (required)" value={faults[key].note} maxLength={500} onChangeText={(note) => setFaults({ ...faults, [key]: { ...faults[key], note } })} />
            ) : null}
          </View>
        );
      })}
      {passed === 'pass' && anyCustomerFault(r.lines, faults) ? (
        <>
          <Field label="Real pickup cost (₹) to deduct" value={pickupCost} onChangeText={setPickupCost} keyboardType="decimal-pad" maxLength={9} />
          <Field label="What for (courier + AWB, or receipt)" value={pickupReason} onChangeText={setPickupReason} maxLength={500} />
          <T kind="caption">Customer’s own reason: the real pickup cost comes off their refund. The refund itself is worked out by the server.</T>
        </>
      ) : null}
      <PhotoStrip photos={photos} onChange={setPhotos} max={MAX_RETURN_PHOTOS} label={supplierSide ? 'Photos (optional)' : 'Photos of the item (at least one)'} />
      <Problem text={problem} />
      <StepError error={act.error} />
      <ConfirmButton
        label="Save inspection"
        icon="cloud-upload-outline"
        question={passed === 'fail'
          ? 'Save this as FAILED? The customer is emailed that the return was not accepted.'
          : 'Save this as passed? The return moves on to the refund, and the inspection cannot be redone here.'}
        confirmLabel="Yes, save"
        disabled={passed === null}
        loading={act.isPending}
        onConfirm={submit}
      />
    </Section>
  );
}
