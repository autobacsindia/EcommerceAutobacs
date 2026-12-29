/**
 * One quotation, as the server shaped it: customer (call / WhatsApp), items and
 * every amount exactly as sent, hold note, and the discount request.
 *   Share PDF         GET /staff/sales/quotations/:id/pdf (the customer's copy)
 *   Approve / Reject  POST …/approval/decide — only when the server says
 *                     `canDecide` (GTM head for their team, admin). It carries the
 *                     priceKey on screen, so a quotation edited since is refused.
 *   Edit              opens the form (PUT …/:id, a new version) — sellers, while it is
 *                     open / expired, or accepted with nothing paid (`editAfterAccept`).
 *   Ask for approval  POST …/approval/request { reason } — the seller, when the server
 *                     says the discount needs it.
 *   Share on WhatsApp opens WhatsApp with RV web's message, after a yes. Like RV web,
 *                     PDF and WhatsApp are hidden while a discount is not approved.
 *   Client accepted   POST …/accept {} → the order, at the server's prices (after a yes); the
 *                     order screen then shows where the payment stands and makes the link.
 *   Cancel            POST …/cancel {} (after a yes) — open / expired only.
 *   On hold / Resume  POST …/hold { until, note }, POST …/resume {} — open / expired only.
 * RV web sends no version or idempotency key on these; the server's own state check
 * refuses a second press, and the screen reads the quotation again after every answer.
 */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, salesApi, workApi } from '../../src/api';
import { useAccess } from '../../src/auth/session';
import { formatWhen } from '../../src/lib/dates';
import { addressLine, rupees, statusLabel, whatsappNumber } from '../../src/lib/format';
import { editState, quotationMessage, revisionLine } from '../../src/lib/sales';
import { quotationActions, quotationChip } from '../../src/lib/deal';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { CarkartRequest } from '../../src/sales/CarkartRequest';
import { HoldControl } from '../../src/sales/HoldControl';
import { openPdf } from '../../src/lib/openPdf';
import { QUOTATIONS_KEY, quotationKey } from '../../src/work/keys';
import { APPROVAL_TONE, QUOTATION_TONE } from '../../src/work/tones';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Li, Screen, T } from '../../src/ui';
import { ContactButtons } from '../../src/ui/Contact';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

function Money({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <T kind={strong ? 'bodyBold' : 'small'}>{label}</T>
      <T kind={strong ? 'h2' : 'body'}>{value}</T>
    </View>
  );
}

export default function QuotationScreen() {
  const params = useLocalSearchParams<{ id: string; notice?: string }>();
  const id = String(params.id ?? '');
  const qc = useQueryClient();
  const access = useAccess();
  // Same endpoint as before, read with the fields the form and the buttons need.
  const query = useQuery({ queryKey: quotationKey(id), queryFn: () => salesApi.quotation(id) });
  const pull = usePullRefresh(() => query.refetch());
  const [deciding, setDeciding] = useState<null | 'approve' | 'reject'>(null);
  const [note, setNote] = useState('');

  const decide = useMutation({
    meta: { haptic: true },
    mutationFn: (decision: 'approve' | 'reject') =>
      workApi.decideDiscount(id, { decision, note, priceKey: query.data?.approval.priceKey ?? null }),
    onSuccess: (q) => {
      qc.setQueryData(quotationKey(id), q);
      void qc.invalidateQueries({ queryKey: QUOTATIONS_KEY });
      setDeciding(null);
      setNote('');
    },
    onError: () => void qc.invalidateQueries({ queryKey: quotationKey(id) }),
  });
  const [reason, setReason] = useState('');
  const ask = useMutation({
    meta: { haptic: true },
    mutationFn: () => salesApi.requestApproval(id, reason),
    onSuccess: (q) => {
      qc.setQueryData(quotationKey(id), q);
      void qc.invalidateQueries({ queryKey: QUOTATIONS_KEY });
      setReason('');
    },
    onError: () => void qc.invalidateQueries({ queryKey: quotationKey(id) }),
  });
  const reread = () => { void qc.invalidateQueries({ queryKey: quotationKey(id) }); void qc.invalidateQueries({ queryKey: QUOTATIONS_KEY }); };
  const accept = useMutation({
    meta: { haptic: true },
    mutationFn: () => salesApi.acceptQuotation(id),
    onSuccess: ({ orderId }) => {
      reread();
      void qc.invalidateQueries({ queryKey: ['orders'] });
      router.push({ pathname: '/orders/[id]', params: { id: orderId, list: 'mine' } });
    },
    onError: reread,
  });
  const cancel = useMutation({ meta: { haptic: true }, mutationFn: () => salesApi.cancelQuotation(id), onSuccess: reread, onError: reread });
  const [sharing, setSharing] = useState(false);
  const pdf = useMutation({
    meta: { haptic: false },
    mutationFn: async () => {
      const q = query.data!;
      await openPdf(await workApi.quotationPdf(q), `Quotation ${q.number}`);
    },
  });

  if (query.isPending) return <DetailSkeleton />;
  if (query.error && !query.data) return <Screen><ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} /></Screen>;
  const q = query.data;
  const a = q.approval;
  const address = addressLine(q.shippingAddress ?? null);
  // A Carkart request nobody has taken: take it first, the server refuses everything else.
  const unclaimed = !!q.partner?.unclaimed;
  const seller = access.newQuotation && !unclaimed;
  const chip = quotationChip(q);
  const leadOpens = q.lead?.kind === 'meta' ? access.metaLeads : access.websiteLeads;
  const edit = editState(q);
  // RV web: an open quotation above the limit cannot be shared until it is approved.
  const act = quotationActions(q);
  const needsApproval = act.needsApproval;
  const busy = accept.isPending || cancel.isPending;
  const canAsk = seller && q.status === 'open' && (a.state === 'needed' || a.state === 'rejected');
  const wa = whatsappNumber(q.customer.phone);

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: q.number }} />
      {params.notice ? <Card><T kind="small" style={{ color: colors.bad }}>{String(params.notice).slice(0, 400)}</T></Card> : null}
      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="h2">{q.number}{q.version > 1 ? ` · v${q.version}` : ''}</T>
            <T kind="caption">Made {formatWhen(q.createdAt)} · valid until {formatWhen(q.validUntil)}</T>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <T kind="h2">{rupees(q.totalAmount)}</T>
            <T kind="caption">Quotation total</T>
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={chip?.label ?? statusLabel(q.status)} tone={chip ? 'warn' : QUOTATION_TONE[q.status] ?? 'grey'} />
          {a.state !== 'not_needed' ? <Chip label={`Discount ${statusLabel(a.state)}`} tone={APPROVAL_TONE[a.state] ?? 'grey'} /> : null}
        </View>
        {q.hold && !(seller && act.canHold) ? (
          <T kind="small" style={{ color: q.hold.due ? colors.bad : colors.warn }}>
            On hold until {formatWhen(q.hold.until)}{q.hold.note ? ` — ${q.hold.note}` : ''}
          </T>
        ) : null}
        {q.salesPerson ? <T kind="caption">Sales person: {q.salesPerson}</T> : null}
        {q.lead ? (
          <Pressable disabled={!leadOpens} accessibilityRole={leadOpens ? 'link' : undefined}
            onPress={() => router.push({ pathname: q.lead!.kind === 'meta' ? '/meta-leads/[id]' : '/leads/[id]', params: { id: q.lead!.id } })}>
            <T kind="small" style={leadOpens ? { color: colors.green } : undefined}>From lead: {q.lead.name}</T>
          </Pressable>
        ) : null}
      </Card>

      {q.partner ? <CarkartRequest q={q} canAct={access.newQuotation} /> : null}

      {a.state === 'pending' ? (
        <Section title="Discount request">
          <T>
            {a.requestedByName ?? 'The seller'} asks for {a.percent != null ? `${a.percent}%` : 'a discount'} (above the {a.threshold}% limit)
            {a.requestedAt ? ` · ${formatWhen(a.requestedAt)}` : ''}
          </T>
          {a.reason ? <T kind="small">Reason: {a.reason}</T> : null}
          {a.canDecide ? (
            deciding ? (
              <View style={{ gap: spacing.sm }}>
                <Field label={deciding === 'reject' ? 'Why not? (the seller sees this)' : 'Note (optional)'} value={note} onChangeText={setNote} multiline maxLength={300} />
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <Button label="Back" onPress={() => { setDeciding(null); setNote(''); }} style={{ flex: 1 }} disabled={decide.isPending} />
                  <Button
                    label={deciding === 'approve' ? 'Approve discount' : 'Reject discount'}
                    variant={deciding === 'approve' ? 'primary' : 'danger'}
                    style={{ flex: 1 }}
                    loading={decide.isPending}
                    disabled={deciding === 'reject' && note.trim().length < 3}
                    onPress={() => decide.mutate(deciding)}
                  />
                </View>
              </View>
            ) : (
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Button label="Reject" variant="danger" onPress={() => setDeciding('reject')} style={{ flex: 1 }} />
                <Button label="Approve" variant="primary" onPress={() => setDeciding('approve')} style={{ flex: 1 }} />
              </View>
            )
          ) : <T kind="caption">Waiting for the GTM head.</T>}
          {decide.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(decide.error)}</T> : null}
        </Section>
      ) : a.decidedByName ? (
        <T kind="caption">Discount {statusLabel(a.state).toLowerCase()} by {a.decidedByName}{a.decidedAt ? ` · ${formatWhen(a.decidedAt)}` : ''}</T>
      ) : null}

      <Section title="Customer">
        <T kind="bodyBold">{q.customer.name || 'No name'}</T>
        <T kind="small">{[q.customer.phone, q.customer.email].filter(Boolean).join(' · ')}</T>
        {address ? <T kind="small">{address}</T> : null}
        <ContactButtons phone={q.customer.phone} email={q.customer.email} />
      </Section>

      <Section title={`Items (${q.items.length})`}>
        {q.items.map((it, i) => (
          <Li key={`${it.name}-${i}`} last={i === q.items.length - 1}>
            <View style={{ flex: 1, gap: 2 }}>
              <T kind="bodyBold">{it.name}{it.variantLabel ? ` — ${it.variantLabel}` : ''}</T>
              <T kind="caption">
                × {it.quantity} · {rupees(it.price)}
                {it.listPrice != null && it.listPrice > it.price ? ` (list ${rupees(it.listPrice)})` : ''}
              </T>
            </View>
          </Li>
        ))}
        <View style={{ gap: 4, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm }}>
          <Money label="Subtotal" value={rupees(q.subtotal)} />
          {q.discount?.percent ? <Money label={`Discount (${q.discount.percent}%)`} value={q.discount.reason || ''} /> : null}
          <Money label="Total" value={rupees(q.totalAmount)} strong />
        </View>
      </Section>

      {q.notes ? <Section title="Notes"><T>{q.notes}</T></Section> : null}
      {q.revisions?.length ? (
        <Section title="Earlier versions">{q.revisions.map((r) => <T key={r.version} kind="small">{revisionLine(r)}</T>)}</Section>
      ) : null}

      {canAsk ? (
        <Section title="Needs approval">
          <T kind="small">
            {a.state === 'rejected' ? 'The discount was rejected. Edit the prices, or ask again with a reason.' : `This discount is above the ${a.threshold}% limit. The GTM head or the admin must approve it before it can be shared.`}
          </T>
          <Field label="Why does this customer need this discount?" value={reason} onChangeText={setReason} maxLength={300} />
          <Button label="Request approval" variant="primary" loading={ask.isPending} disabled={reason.trim().length < 3} onPress={() => ask.mutate()} />
          {ask.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(ask.error)}</T> : null}
        </Section>
      ) : null}

      {q.status !== 'cancelled' && !needsApproval && !unclaimed ? (
        <>
          <Button label="Share PDF" icon="share-outline" loading={pdf.isPending} onPress={() => pdf.mutate()} />
          {pdf.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(pdf.error)}</T> : null}
          {wa && seller ? (
            sharing ? (
              <Card style={{ gap: spacing.sm }}>
                <T kind="bodyBold">Message {q.customer.name || 'the customer'} on WhatsApp?</T>
                <T kind="small">WhatsApp opens with the message for {q.number} ({rupees(q.totalAmount)}). You press send there, and attach the PDF yourself.</T>
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <Button label="Cancel" onPress={() => setSharing(false)} style={{ flex: 1 }} />
                  <Button
                    label="Open WhatsApp"
                    variant="primary"
                    style={{ flex: 1 }}
                    onPress={() => {
                      setSharing(false);
                      void Linking.openURL(`https://wa.me/${wa}?text=${encodeURIComponent(quotationMessage(q, rupees(q.totalAmount), formatWhen(q.validUntil)))}`);
                    }}
                  />
                </View>
              </Card>
            ) : <Button label="Share on WhatsApp" icon="logo-whatsapp" onPress={() => setSharing(true)} />
          ) : null}
        </>
      ) : null}
      {seller && edit.allowed ? (
        <Button label={edit.reopening ? 'Edit (cancels the unpaid order)' : 'Edit quotation'} icon="create-outline"
          onPress={() => router.push({ pathname: '/quotations/edit/[id]', params: { id: q.id } })} />
      ) : seller && q.status === 'accepted' && q.editAfterAccept?.reason ? (
        <T kind="caption">{q.editAfterAccept.reason}</T>
      ) : null}
      {seller && act.canHold ? (
        <HoldControl hold={q.hold} what="quotation" onHold={(b) => salesApi.holdQuotation(id, b)} onResume={() => salesApi.resumeQuotation(id)} onDone={reread} />
      ) : null}
      {seller && act.canAccept ? (
        <Section title="Has the client agreed?">
          <T kind="small">This creates the order at these prices (stock and prices are re-checked first). You then send how to pay.</T>
          <ConfirmButton
            label="Client accepted — create order" icon="checkmark-circle-outline" confirmLabel="Yes, create the order"
            question={`Create the order for ${rupees(q.totalAmount)} from ${q.number}?`}
            loading={accept.isPending} disabled={busy && !accept.isPending} onConfirm={() => accept.mutate()}
          />
          {accept.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(accept.error)}</T> : null}
        </Section>
      ) : null}
      {q.status === 'expired' ? (
        <T kind="small" style={{ color: colors.warn }}>This quotation has passed its validity date. Edit it to re-check prices and stock, share the new version, then accept it.</T>
      ) : null}
      {q.status === 'accepted' && q.orderId && seller ? (
        <Button label="Go to the order & payment" icon="arrow-forward-outline" variant="primary"
          onPress={() => router.push({ pathname: '/orders/[id]', params: { id: q.orderId!, list: 'mine' } })} />
      ) : null}
      {seller && act.canCancel ? (
        <>
          <ConfirmButton
            label="Cancel quotation" variant="danger" confirmLabel="Yes, cancel it" question={`Cancel quotation ${q.number}?`}
            loading={cancel.isPending} disabled={busy && !cancel.isPending} onConfirm={() => cancel.mutate()}
          />
          {cancel.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(cancel.error)}</T> : null}
        </>
      ) : null}
    </Screen>
  );
}
