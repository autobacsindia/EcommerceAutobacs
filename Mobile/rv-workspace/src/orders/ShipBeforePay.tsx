/**
 * B2B / B2C on a GTM order, accounts' approval, changing the type, and "ship before
 * payment" (RV web OrderPayLater, SalesTypeApprove, SalesTypeChange). The server decides
 * who, when and which orders; nothing here changes until it has answered.
 */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, queuesApi, type PayLaterState, type SalesTypeChangeOption, type SalesTypeInfo } from '../api';
import { formatDay, formatWhen, istDate } from '../lib/dates';
import { rupees } from '../lib/format';
import { BLANK_BUYER, checkLine, linkBlockedText, NOTE_MAX, noteReady, payLaterLine, payLaterTone, typeChangeBody, typeChangeProblem, type BuyerDraft } from '../lib/shipBeforePay';
import { APPROVALS_KEY, PAY_LATER_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Chip, Field, T } from '../ui';
import { Section } from '../ui/kit';

const day = (iso: string) => formatDay(istDate(new Date(iso)));

function useReread() {
  const qc = useQueryClient();
  return () => { for (const queryKey of [PAY_LATER_KEY, APPROVALS_KEY, ['orders'], ['order']]) void qc.invalidateQueries({ queryKey }); };
}

const Problem = ({ error }: { error: unknown }) => (error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(error)}</T> : null);

export function TypeInfo({ info, detail = true }: { info: SalesTypeInfo; detail?: boolean }) {
  const line = detail ? checkLine(info, formatWhen) : null;
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
        <Chip label={info.label} tone={info.type === 'b2b' ? 'info' : 'ok'} />
        <T kind="small" style={{ flex: 1 }}>{info.reason}</T>
      </View>
      {info.company?.legalName || info.company?.gstin ? <T kind="caption">{[info.company.legalName, info.company.gstin ? `GSTIN ${info.company.gstin}` : ''].filter(Boolean).join(' · ')}</T> : null}
      {line ? <T kind="caption">{line}</T> : null}
      {info.alert ? <T kind="small" style={{ color: colors.bad }}>{info.alert}</T> : null}
      {detail ? info.check?.changes?.map((c, i) => (
        <T key={`${c.at}-${i}`} kind="caption">{c.fromLabel} → {c.toLabel} by {c.byName || 'accounts'}{c.at ? ` on ${formatWhen(c.at)}` : ''}: “{c.reason}”{c.payLaterNote ? ` ${c.payLaterNote}` : ''}</T>
      )) : null}
    </View>
  );
}

export function ApproveType({ orderId, label }: { orderId: string; label: 'B2B' | 'B2C' }) {
  const [note, setNote] = useState('');
  const reread = useReread();
  const save = useMutation({ meta: { haptic: true }, mutationFn: () => queuesApi.approveSalesType(orderId, note), onSuccess: () => { setNote(''); reread(); } });
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label="Note (accounts)" placeholder={label === 'B2B' ? 'e.g. GSTIN checked, regular dealer' : 'e.g. Black Friday 10% offer checked'} value={note} onChangeText={setNote} maxLength={NOTE_MAX} multiline />
      <Button label={`Approve as ${label}`} variant="primary" icon="checkmark" disabled={!noteReady(note)} loading={save.isPending} onPress={() => save.mutate()} />
      <Problem error={save.error} />
    </View>
  );
}

export function ChangeType({ orderId, option }: { orderId: string; option: SalesTypeChangeOption }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [buyer, setBuyer] = useState<BuyerDraft>(BLANK_BUYER);
  const reread = useReread();
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => queuesApi.changeSalesType(orderId, typeChangeBody(option.to, reason, buyer)),
    onSuccess: () => { setOpen(false); setReason(''); setBuyer(BLANK_BUYER); reread(); },
  });
  if (!option.allowed) return option.why ? <T kind="caption">Change to {option.toLabel}: not possible. {option.why}</T> : null;
  if (!open) return <Button label={`Change to ${option.toLabel}`} icon="swap-horizontal-outline" onPress={() => { setOpen(true); save.reset(); }} />;
  const set = (patch: Partial<BuyerDraft>) => setBuyer((b) => ({ ...b, ...patch }));
  const toB2B = option.to === 'b2b';
  const problem = typeChangeProblem(option.to, reason, buyer);
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="bodyBold">Change this order to {option.toLabel}</T>
      <T kind="small">The amount does not change. The change and your reason are saved in the order’s history.{toB2B ? ' A B2B bill shows the company name and GSTIN.' : ' The company name and GSTIN are removed from the bill.'}</T>
      {toB2B ? (
        <>
          <Field label="Company name (as on GST registration)" value={buyer.legalName} maxLength={200} onChangeText={(legalName) => set({ legalName })} />
          <Field label="GSTIN" placeholder="32ABCDE1234F1Z5" value={buyer.gstin} maxLength={15} autoCapitalize="characters" autoCorrect={false} onChangeText={(v) => set({ gstin: v.replace(/\s/g, '').toUpperCase() })} />
          <Field label="Billing address" value={buyer.addressLine1} maxLength={200} onChangeText={(addressLine1) => set({ addressLine1 })} />
          <Field label="Billing city" value={buyer.city} maxLength={80} onChangeText={(city) => set({ city })} />
          <Field label="Billing PIN code" value={buyer.postalCode} maxLength={6} keyboardType="number-pad" onChangeText={(v) => set({ postalCode: v.replace(/\D/g, '') })} />
        </>
      ) : null}
      <Field label="Why are you changing it?" placeholder={toB2B ? 'e.g. Customer is a dealer, gave GSTIN' : 'e.g. Customer is buying for personal use'} value={reason} onChangeText={setReason} maxLength={NOTE_MAX} multiline />
      {problem ? <T kind="caption">{problem}</T> : null}
      <Button label={`Yes, change to ${option.toLabel}`} variant="primary" disabled={!!problem} loading={save.isPending} onPress={() => save.mutate()} />
      <Problem error={save.error} />
      <Button label="Close" variant="ghost" disabled={save.isPending} onPress={() => setOpen(false)} />
    </View>
  );
}

/** Where an order that shipped before payment stands. */
export function PayLaterStatus({ p }: { p: PayLaterState }) {
  const line = payLaterLine(p, day);
  const blocked = linkBlockedText(p.linkBlocked);
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row' }}><Chip label={p.label} tone={payLaterTone(p.label)} /></View>
      {line ? <T kind="caption" style={p.overdueDays > 0 ? { color: colors.bad } : undefined}>{line}</T> : null}
      {blocked ? <T kind="small" style={{ color: colors.bad }}>{blocked}</T> : null}
    </View>
  );
}

const optionKey = (orderId: string) => [...PAY_LATER_KEY, 'option', orderId] as const;

export function ShipBeforePay({ orderId }: { orderId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const reread = useReread();
  const q = useQuery({ queryKey: optionKey(orderId), queryFn: () => queuesApi.payLaterOption(orderId) });
  const save = useMutation({ meta: { haptic: true }, mutationFn: () => queuesApi.approvePayLater(orderId, reason), onSuccess: () => { setOpen(false); reread(); } });
  if (q.isPending) return <T kind="caption">Checking…</T>;
  if (!q.data) return <T kind="small" style={{ color: colors.bad }}>{errorMessage(q.error)}</T>;
  const { approved, canApprove, why, dueDays, owed } = q.data;
  const p = approved?.payLater;
  if (p) {
    return (
      <View style={{ gap: 4 }}>
        <T kind="bodyBold">Ship before payment</T>
        <PayLaterStatus p={p} />
        <T kind="caption">Approved by {p.approvedBy || 'the admin / accounts'} on {formatWhen(p.approvedAt)}: “{p.reason}”</T>
        {p.payUrl ? <Button label="Open the payment link" icon="open-outline" onPress={() => void Linking.openURL(p.payUrl!)} /> : null}
      </View>
    );
  }
  if (!canApprove) return why ? <T kind="caption">Ship before payment: not available. {why.replace(/^Ship before payment: not available — /, '')}</T> : null;
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="bodyBold">Ship before payment</T>
      <T kind="small">For a customer who will only pay after getting the tracking. The order goes to the team now, unpaid. When it is sent, the customer gets a payment link. It is due {dueDays} days after dispatch{owed ? `. Customers owe ${rupees(owed)} on these orders now` : ''}.</T>
      {open ? (
        <>
          <Field label="Why can this customer pay after dispatch?" placeholder="e.g. Regular customer, always pays after tracking" value={reason} onChangeText={setReason} maxLength={NOTE_MAX} multiline />
          <T kind="small" style={{ color: colors.warn }}>The order will ship without payment. It is marked paid only when the customer pays the link or accounts confirms a bank transfer.</T>
          <Button label="Yes, ship before payment" variant="primary" disabled={!noteReady(reason)} loading={save.isPending} onPress={() => save.mutate()} />
          <Problem error={save.error} />
          <Button label="Close" variant="ghost" disabled={save.isPending} onPress={() => setOpen(false)} />
        </>
      ) : <Button label="Ship before payment…" icon="paper-plane-outline" onPress={() => { save.reset(); setOpen(true); }} />}
    </View>
  );
}

/** Order page, accounts and the admin: the type, its check, and ship before payment. Nothing on a website order. */
export function OrderSalesType({ orderId }: { orderId: string }) {
  const q = useQuery({ queryKey: optionKey(orderId), queryFn: () => queuesApi.payLaterOption(orderId) });
  const t = q.data?.salesType;
  if (!t) return null;
  return (
    <Section title="B2B or B2C">
      <TypeInfo info={t} />
      {t.check?.status === 'pending' ? <ApproveType orderId={orderId} label={t.label} /> : null}
      {q.data?.typeChange ? <ChangeType orderId={orderId} option={q.data.typeChange} /> : null}
      <ShipBeforePay orderId={orderId} />
    </Section>
  );
}
