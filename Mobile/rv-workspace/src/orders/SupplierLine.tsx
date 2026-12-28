/**
 * Supplier money on one order line — RV web's LineSupplierPayment + SupplierParts:
 *   - the line's supplier payments (the server's amounts and status)
 *   - "Request supplier payment" when procurement may (opens the form screen)
 *   - a made-to-order deal's figures, read only (set up and paid in parts on RV web)
 *   - supplier parts: split an item across suppliers, change a supplier with a
 *     reason, edit or remove a part, each part with its own payments
 *   - the change history, and accounts' Approve / Reject of a change
 *
 * Buttons show only when the server lists 'supplier_parts' / 'supplier_review'
 * in the line's actions (and `canShip` for raising a payment). Every change goes
 * to the server and the order shown is its answer — nothing is optimistic. The
 * part endpoints take no version field (RV web sends none): the server applies
 * each as a compare-and-set on the line and refuses a stale one.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, moneyApi, type OrderPayment, type OrderPayments, type SupplierDeal, type SupplierPart, type WorkOrder } from '../api';
import { formatDay, formatWhen } from '../lib/dates';
import {
  CHANGE_REASONS, changeNotes, changeProblem, lineSupplierView, livePayment, money, PART_STATE_LABEL, partFlags, partName,
  paymentMoney, paymentsByPart, reviewText,
} from '../lib/money';
import { APPROVALS_KEY, orderPaymentsKey } from '../work/keys';
import { colors, radius, spacing } from '../theme';
import { Button, Chip, Field, T, type Tone } from '../ui';
import { ReasonBox } from '../ui/kit';
import { Pressable } from '../ui/selectable';

type Line = WorkOrder['lines'][number];

/** One order's supplier payments and deals — one read, shared by every line. */
export function useOrderPayments(orderId: string, enabled: boolean) {
  return useQuery({ queryKey: orderPaymentsKey(orderId), queryFn: () => moneyApi.orderPayments(orderId), enabled, retry: 0 });
}

const payTone = (s: OrderPayment['status']): Tone => (s === 'paid' ? 'ok' : s === 'declined' || s === 'cancelled' ? 'bad' : s === 'on_hold' ? 'warn' : 'info');

function PaymentRow({ r, muted }: { r: OrderPayment; muted?: boolean }) {
  return (
    <View style={{ backgroundColor: colors.bg, borderRadius: radius.md, padding: 10, gap: 4, opacity: muted ? 0.7 : 1 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <T kind="bodyBold">{r.number}{r.partLabel ? ` · ${r.partLabel}` : ''}</T>
        <T kind="bodyBold">{paymentMoney(r)}</T>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <Chip label={r.statusLabel} tone={payTone(r.status)} />
        <T kind="caption">to {r.payee}</T>
      </View>
      {r.credit ? <T kind="caption">{money(r.credit.amount, r.currency)} of it from supplier credit</T> : null}
      {r.status === 'on_hold' && r.hold?.note ? <T kind="caption" style={{ color: colors.warn }}>On hold: {r.hold.note}</T> : null}
      {r.status === 'declined' && r.decisionNote ? <T kind="caption" style={{ color: colors.bad }}>Declined: {r.decisionNote}</T> : null}
    </View>
  );
}

/** A made-to-order deal: the server's figures, read only. */
function DealCard({ d }: { d: SupplierDeal }) {
  return (
    <View style={{ backgroundColor: colors.bg, borderRadius: radius.md, padding: 10, gap: 4 }}>
      <T kind="bodyBold">Made to order — paid in parts · {d.supplierName}</T>
      <T kind="small">Agreed {money(d.agreedTotal, d.currency)} · paid {money(d.paid, d.currency)}{d.waiting > 0 ? ` · waiting ${money(d.waiting, d.currency)}` : ''}</T>
      <T kind="small" style={d.fullyPaid ? undefined : { color: colors.warn }}>
        {d.fullyPaid ? 'Fully paid' : `Balance due ${money(d.balanceDue, d.currency)} — it ships once this is paid`}
      </T>
      {d.completionDate ? <T kind="caption">Ready by {formatDay(d.completionDate)}</T> : null}
      {d.payments.map((p) => <T key={p.id} kind="caption">{p.number} · {p.partLabel} · {money(p.amount, d.currency)} · {p.statusLabel}</T>)}
      <T kind="caption">The next part is raised on RV web.</T>
    </View>
  );
}

function Pills({ options, value, onChange }: { options: { value: string; label: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1, borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card }}
          >
            <T kind="label" style={{ color: on ? colors.green : colors.ink2 }}>{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

function FormBox({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 10, gap: spacing.sm }}>
      <T kind="bodyBold">{title}</T>
      {hint ? <T kind="small">{hint}</T> : null}
      {children}
    </View>
  );
}

function AddForm({ first, busy, onCancel, onSubmit }: { first?: SupplierPart | null; busy: boolean; onCancel: () => void; onSubmit: (b: { supplierName: string; what: string }) => void }) {
  const [supplierName, setSupplierName] = useState('');
  const [what, setWhat] = useState('');
  return (
    <FormBox
      title={first ? 'Split across suppliers' : 'Add a supplier part'}
      hint={first
        ? `${first.supplierName} stays as part 1. Add what comes from another supplier — each part gets its own payment.`
        : 'Add one part at a time; each part gets its own payment.'}
    >
      <Field label="What is bought (optional)" placeholder="e.g. Locking mount" maxLength={120} value={what} onChangeText={setWhat} />
      <Field label="Supplier" placeholder="e.g. Mount Co" maxLength={120} value={supplierName} onChangeText={setSupplierName} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" onPress={onCancel} style={{ flex: 1 }} disabled={busy} />
        <Button label="Add part" variant="primary" onPress={() => onSubmit({ supplierName: supplierName.trim(), what: what.trim() })} disabled={!supplierName.trim()} loading={busy} style={{ flex: 1 }} />
      </View>
    </FormBox>
  );
}

function EditForm({ part, paid, busy, onCancel, onSubmit }: { part: SupplierPart; paid: boolean; busy: boolean; onCancel: () => void; onSubmit: (b: { what: string; supplierName?: string }) => void }) {
  const [what, setWhat] = useState(part.what);
  const [supplierName, setSupplierName] = useState(part.supplierName);
  return (
    <FormBox title="Edit this part">
      <Field label="What is bought" maxLength={120} value={what} onChangeText={setWhat} />
      <Field label="Supplier" maxLength={120} value={supplierName} onChangeText={setSupplierName} editable={!paid} />
      {paid ? <T kind="caption">This part has a supplier payment — to switch supplier, use “Change supplier” (with a reason).</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" onPress={onCancel} style={{ flex: 1 }} disabled={busy} />
        <Button label="Save" variant="primary" onPress={() => onSubmit({ what: what.trim(), ...(paid ? {} : { supplierName: supplierName.trim() }) })} disabled={!paid && !supplierName.trim()} loading={busy} style={{ flex: 1 }} />
      </View>
    </FormBox>
  );
}

function ChangeForm({ part, payments, busy, onCancel, onSubmit }: {
  part: SupplierPart; payments: OrderPayment[]; busy: boolean; onCancel: () => void;
  onSubmit: (b: { supplierName: string; reasonCode: string; reasonNote: string }) => void;
}) {
  const [supplierName, setSupplierName] = useState('');
  const [reasonCode, setReasonCode] = useState('');
  const [reasonNote, setReasonNote] = useState('');
  const problem = changeProblem({ supplierName, reasonCode, reasonNote }, payments);
  const blocked = payments.some((r) => r.status === 'approved' || r.status === 'on_hold');
  return (
    <FormBox
      title={`Change supplier${part.what ? ` for ${part.what}` : ''}`}
      hint={`Now: ${part.supplierName || 'no supplier'}. It stays in the history with your reason — nothing is deleted. Accounts reviews the change.`}
    >
      <Field label="New supplier" placeholder="e.g. Trek N Trade" maxLength={120} value={supplierName} onChangeText={setSupplierName} />
      <T kind="label">Why</T>
      <Pills options={CHANGE_REASONS} value={reasonCode} onChange={setReasonCode} />
      <Field label={reasonCode === 'other' ? 'Details' : 'Details (optional)'} placeholder="e.g. out of stock — refunded on 18 Nov" maxLength={300} multiline value={reasonNote} onChangeText={setReasonNote} />
      {changeNotes(payments).map((n) => <T key={n} kind="caption" style={{ color: colors.warn }}>{n}</T>)}
      {blocked || (problem && (supplierName || reasonCode)) ? <T kind="small" style={{ color: blocked ? colors.bad : colors.warn }}>{problem}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" onPress={onCancel} style={{ flex: 1 }} disabled={busy} />
        <Button label="Change supplier" variant="primary" onPress={() => onSubmit({ supplierName: supplierName.trim(), reasonCode, reasonNote: reasonNote.trim() })} disabled={!!problem} loading={busy} style={{ flex: 1 }} />
      </View>
    </FormBox>
  );
}

type Mode = null | { kind: 'add' } | { kind: 'change' | 'edit' | 'remove' | 'reject'; part: SupplierPart };

const itemLabel = (line: Line) => (line.variantLabel ? `${line.name} — ${line.variantLabel}` : line.name);

function raise(order: WorkOrder, line: Line, part?: SupplierPart) {
  router.push({
    pathname: '/payments/supplier',
    params: {
      orderId: order.id, orderNumber: order.orderNumber, itemId: line.itemId,
      item: part?.what ? `${itemLabel(line)} · part: ${part.what}` : itemLabel(line),
      ...(part ? { partId: part.id, supplier: part.supplierName } : line.supplierName ? { supplier: line.supplierName } : {}),
    },
  });
}

export function LineSupplier({ order, line, pay }: { order: WorkOrder; line: Line; pay: OrderPayments | undefined }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>(null);
  const requests = pay?.requests ?? [];
  const view = lineSupplierView(order, line, requests, pay?.deals ?? []);
  const parts = line.supplierParts ?? [];
  const canEdit = !!line.actions?.includes('supplier_parts');
  const canReview = !!line.actions?.includes('supplier_review');

  const send = useMutation({
    meta: { haptic: true },
    mutationFn: (run: () => Promise<WorkOrder>) => run(),
    onSuccess: (next) => {
      qc.setQueryData(['order', order.id, 'work'], next);
      setMode(null);
    },
    // Refused: the screen was behind (or the server said why) — read the order again.
    onError: () => void qc.invalidateQueries({ queryKey: ['order', order.id] }),
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: orderPaymentsKey(order.id) }),
      qc.invalidateQueries({ queryKey: APPROVALS_KEY }),
    ]),
  });
  const busy = send.isPending;
  const error = send.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(send.error)}</T> : null;
  const open = (m: Mode) => { send.reset(); setMode(m); };

  // Made to order: the deal holds the payments (shown once, on its first item). No parts on these (as on RV web).
  if (view.deal) {
    return (
      <View style={{ marginTop: spacing.xs }}>
        {view.dealShownHere ? <DealCard d={view.deal} /> : <T kind="caption">Paid in parts with {view.deal.itemNames[0]} — see above.</T>}
      </View>
    );
  }

  const byPart = paymentsByPart(parts, requests, line.itemId);
  const active = parts.filter((p) => p.status === 'active');
  const gone = parts.filter((p) => p.status !== 'active');
  const byId = new Map(parts.map((p) => [p.id, p]));

  const history = gone.length ? (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">Supplier changes</T>
      {gone.map((p) => {
        const next = p.replacedWith ? byId.get(p.replacedWith) : null;
        return (
          <View key={p.id} style={{ gap: 4, borderLeftWidth: 2, borderLeftColor: colors.line, paddingLeft: 8 }}>
            <T kind="small">
              {p.supplierName || 'No supplier'} → {next ? next.supplierName : 'removed'}{p.what ? ` (${p.what})` : ''}
            </T>
            <T kind="caption">
              {p.status === 'replaced' ? 'Changed' : 'Removed'}{p.replacedByName ? ` by ${p.replacedByName}` : ''}{p.replacedAt ? ` · ${formatWhen(p.replacedAt)}` : ''}{p.reason ? ` · ${p.reason}` : ''}
            </T>
            {p.review ? (
              <View style={{ gap: 4 }}>
                <Chip label={reviewText(p.review)} tone={p.review.status === 'pending' ? 'warn' : p.review.status === 'approved' ? 'ok' : 'bad'} />
                {p.review.status !== 'pending' && p.review.note ? <T kind="caption">{p.review.status === 'rejected' ? 'Why: ' : ''}{p.review.note}</T> : null}
              </View>
            ) : null}
            {(byPart.get(p.id) ?? []).map((r) => <PaymentRow key={r.id} r={r} muted />)}
            {p.review?.status === 'pending' && canReview ? (
              mode?.kind === 'reject' && mode.part.id === p.id ? (
                <ReasonBox
                  label="Why is this supplier change rejected? (procurement and the admin see this)"
                  confirmLabel="Reject change"
                  busy={busy}
                  onCancel={() => setMode(null)}
                  onConfirm={(note) => send.mutate(() => moneyApi.reviewPart(order.id, line.itemId, p.id, { decision: 'reject', note }))}
                />
              ) : (
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <Button label="Reject" variant="danger" onPress={() => open({ kind: 'reject', part: p })} disabled={busy} style={{ flex: 1 }} />
                  <Button label="Approve change" variant="primary" onPress={() => send.mutate(() => moneyApi.reviewPart(order.id, line.itemId, p.id, { decision: 'approve', note: '' }))} loading={busy} style={{ flex: 1 }} />
                </View>
              )
            ) : null}
          </View>
        );
      })}
    </View>
  ) : null;

  // ── Not split: the line's payments, "Request supplier payment", and procurement's two ways in. ──
  if (!line.split) {
    const current = parts[0] ?? null;
    if (!view.mine.length && !view.canRaise && !canEdit && !history) return null;
    return (
      <View style={{ gap: spacing.sm, marginTop: spacing.xs }}>
        {view.mine.map((r) => <PaymentRow key={r.id} r={r} />)}
        {view.canRaise && !mode ? (
          <>
            <Button label="Request supplier payment" variant="primary" icon="cash-outline" onPress={() => raise(order, line)} />
            <T kind="caption">Only when ordering from a supplier — our own stock ships without this. “Made to order — pay in parts” is set up on RV web.</T>
          </>
        ) : null}
        {canEdit && !mode ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {current ? <Button label="Change supplier" icon="swap-horizontal-outline" onPress={() => open({ kind: 'change', part: current })} style={{ flexGrow: 1 }} /> : null}
            <Button label="Split across suppliers" icon="git-branch-outline" onPress={() => open({ kind: 'add' })} style={{ flexGrow: 1 }} />
          </View>
        ) : null}
        {mode?.kind === 'change' ? (
          <ChangeForm part={mode.part} payments={byPart.get(mode.part.id) ?? []} busy={busy} onCancel={() => setMode(null)}
            onSubmit={(b) => send.mutate(() => moneyApi.changeSupplier(order.id, line.itemId, mode.part.id, b))} />
        ) : null}
        {mode?.kind === 'add' ? (
          <AddForm first={current} busy={busy} onCancel={() => setMode(null)} onSubmit={(b) => send.mutate(() => moneyApi.addPart(order.id, line.itemId, b))} />
        ) : null}
        {error}
        {history}
      </View>
    );
  }

  // ── Split: every part with its own supplier, status and payments. ──
  return (
    <View style={{ gap: spacing.sm, marginTop: spacing.xs, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 10 }}>
      <T kind="label">Suppliers for this item</T>
      {active.map((p, i) => {
        const pays = byPart.get(p.id) ?? [];
        const flags = partFlags({ canEdit, part: p, pays, activeCount: active.length });
        const mine = mode && 'part' in mode && mode.part.id === p.id ? mode.kind : null;
        return (
          <View key={p.id} style={{ gap: spacing.sm, paddingTop: i ? spacing.sm : 0, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
            <View style={{ gap: 4 }}>
              <T kind="bodyBold">Part {i + 1} · {p.what || 'Item'}</T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <T kind="small">from {p.supplierName}</T>
                <Chip label={PART_STATE_LABEL[p.state]} tone={p.state === 'ordered' ? 'ok' : p.state === 'payment_pending' ? 'warn' : 'grey'} />
              </View>
            </View>
            {pays.map((r) => <PaymentRow key={r.id} r={r} />)}
            {flags.canPay && !mode ? <Button label={`Request payment to ${p.supplierName}`} variant="primary" icon="cash-outline" onPress={() => raise(order, line, p)} /> : null}
            {canEdit && !mode ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                <Button label="Change supplier" onPress={() => open({ kind: 'change', part: p })} style={{ flexGrow: 1 }} />
                <Button label="Edit" onPress={() => open({ kind: 'edit', part: p })} style={{ flexGrow: 1 }} />
                {flags.canRemove ? <Button label="Remove" variant="danger" onPress={() => open({ kind: 'remove', part: p })} style={{ flexGrow: 1 }} /> : null}
              </View>
            ) : null}
            {mine === 'change' ? (
              <ChangeForm part={p} payments={pays} busy={busy} onCancel={() => setMode(null)} onSubmit={(b) => send.mutate(() => moneyApi.changeSupplier(order.id, line.itemId, p.id, b))} />
            ) : null}
            {mine === 'edit' ? (
              <EditForm part={p} paid={pays.some(livePayment)} busy={busy} onCancel={() => setMode(null)} onSubmit={(b) => send.mutate(() => moneyApi.editPart(order.id, line.itemId, p.id, b))} />
            ) : null}
            {mine === 'remove' ? (
              <View style={{ gap: spacing.sm }}>
                <T kind="bodyBold">Remove “{partName(p)}”? It stays in the history.</T>
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <Button label="Back" onPress={() => setMode(null)} style={{ flex: 1 }} disabled={busy} />
                  <Button label="Remove part" variant="danger" onPress={() => send.mutate(() => moneyApi.removePart(order.id, line.itemId, p.id))} loading={busy} style={{ flex: 1 }} />
                </View>
              </View>
            ) : null}
          </View>
        );
      })}
      {canEdit && !mode ? <Button label="Add another supplier part" icon="add-circle-outline" onPress={() => open({ kind: 'add' })} /> : null}
      {mode?.kind === 'add' ? <AddForm busy={busy} onCancel={() => setMode(null)} onSubmit={(b) => send.mutate(() => moneyApi.addPart(order.id, line.itemId, b))} /> : null}
      {error}
      {history}
    </View>
  );
}
