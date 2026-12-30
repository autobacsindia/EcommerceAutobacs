/**
 * One support ticket (RV web admin/support/[id]): the conversation, a reply or a
 * team note, status and priority. A customer's message is shown as plain text only.
 * The reply route would email the customer twice for a repeated request, so it goes
 * through lib/sendOnce; the reply is written here only after the email has left.
 */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminDeskApi, errorMessage } from '../src/api';
import type { Ticket, TicketMessage } from '../src/api/adminDesk';
import { nextStatuses, replyLate, REPLY_SETTLE_MS, sentIds, TICKET_CHANNEL, TICKET_PRIORITY, TICKET_STATUS } from '../src/lib/adminDesk';
import { formatWhen } from '../src/lib/dates';
import { loaded } from '../src/lib/queryState';
import { NotSureError, sendGuard } from '../src/lib/sendOnce';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, Segmented, T } from '../src/ui';
import { ConfirmButton } from '../src/ui/ConfirmButton';
import { ContactButtons } from '../src/ui/Contact';
import { FilterSelect } from '../src/ui/FilterSelect';
import { DetailSkeleton, Section } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { SUPPORT_KEY, ticketKey } from '../src/work/keys';

function MessageCard({ m }: { m: TicketMessage }) {
  const note = m.visibility === 'internal';
  const who = note ? `Team note · ${m.author?.name ?? 'Team'}` : m.direction === 'inbound' ? m.author?.name || m.author?.email || 'Customer' : `${m.author?.name ?? 'Support'} (us)`;
  return (
    <Card style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        <Chip label={note ? 'Team only' : m.direction === 'inbound' ? 'Customer' : 'Sent'} tone={note ? 'warn' : m.direction === 'inbound' ? 'info' : 'ok'} />
        {m.isAutoReply ? <Chip label="Automatic reply" tone="grey" /> : null}
        {m.deliveryStatus === 'bounced' ? <Chip label="Bounced: the customer did not receive this" tone="bad" /> : null}
      </View>
      <T kind="caption">{who} · {formatWhen(m.createdAt)}</T>
      <T selectable>{m.bodyText}</T>
      {(m.attachments ?? []).map((a) => (/^https:\/\//i.test(a.url) ? <Button key={a.publicId} label={a.fileName} icon="attach-outline" onPress={() => void Linking.openURL(a.url)} /> : null))}
      {(m.rejectedAttachments ?? []).map((a) => <T key={a.fileName} kind="caption">Not kept: {a.fileName} ({a.reason})</T>)}
    </Card>
  );
}

function Reply({ t }: { t: Ticket }) {
  const qc = useQueryClient();
  const key = `support-reply:${t._id}`;
  const [open, setOpen] = useState(() => sendGuard.unsettled(key));
  const first = open ? JSON.parse(open) as { text: string; internal: boolean } : null;
  const [text, setText] = useState(first?.text ?? '');
  const [internal, setInternal] = useState(first?.internal ?? false);
  const [done, setDone] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: SUPPORT_KEY });
  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => sendGuard.run({
      key,
      what: JSON.stringify({ text, internal }),
      send: () => adminDeskApi.reply(t._id, text, internal),
      list: async () => sentIds((await adminDeskApi.ticket(t._id)).messages, text, internal),
      settleMs: internal ? 0 : REPLY_SETTLE_MS,
    }),
    onSuccess: (r) => {
      if (r === 'busy') return;
      setText('');
      setDone(internal ? 'Note added.' : r === 'found' ? 'Sent. The first try had gone through.' : 'The reply is on its way. It shows above once the email has left; pull down to refresh.');
      // The mail worker writes the message a moment later (RV web reads again too).
      if (!internal) setTimeout(() => void refresh(), 2500);
    },
    onSettled: () => { setOpen(sendGuard.unsettled(key)); return refresh(); },
  });
  const locked = !!open || send.isPending;
  return (
    <Section title="Reply">
      <Segmented value={internal ? 'note' : 'reply'} onChange={(v) => { if (!locked) { setInternal(v === 'note'); setDone(''); } }} options={[{ value: 'reply', label: 'Reply to customer' }, { value: 'note', label: 'Team note' }]} />
      <Field label={internal ? 'Note' : 'Your reply'} value={text} onChangeText={(v) => { setText(v); setDone(''); }} multiline editable={!locked} />
      <T kind="caption">{internal ? 'Visible to your team only, never sent to the customer.' : 'It will be emailed from support@autobacsindia.com.'}</T>
      {internal ? (
        <Button label={open ? 'Check and save' : 'Add note'} variant="primary" loading={send.isPending} disabled={!text.trim()} onPress={() => send.mutate()} />
      ) : (
        <ConfirmButton
          label={open ? 'Check and send' : 'Send reply'} question={`Email this reply to ${t.requester.email || 'the customer'}? It cannot be taken back.`} confirmLabel="Yes, send it"
          loading={send.isPending} disabled={!text.trim()} onConfirm={() => send.mutate()}
        />
      )}
      {send.error ? <T kind="small" style={{ color: send.error instanceof NotSureError ? colors.warn : colors.bad }}>{errorMessage(send.error)}</T> : done ? <T kind="small" style={{ color: colors.green }}>{done}</T> : null}
    </Section>
  );
}

function Handling({ t }: { t: Ticket }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (change: { status: string } | { priority: string }) => adminDeskApi.setTicket(t._id, change),
    onSuccess: () => { setStatus(''); setPriority(''); },
    onSettled: () => qc.invalidateQueries({ queryKey: SUPPORT_KEY }),
  });
  const steps = nextStatuses(t.status);
  return (
    <Section title="Status and priority">
      <T kind="small">{TICKET_STATUS[t.status]?.label ?? t.status} · {TICKET_PRIORITY[t.priority] ?? t.priority} priority · {t.assignee?.name ?? 'Unassigned'}</T>
      <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
        <FilterSelect label="New status" value={status} onChange={setStatus} options={steps} allLabel="Change status" />
        <FilterSelect label="New priority" value={priority} onChange={setPriority} options={Object.entries(TICKET_PRIORITY).filter(([v]) => v !== t.priority).map(([value, label]) => ({ value, label }))} allLabel="Change priority" />
      </View>
      {steps.some((s) => s.value === status) ? (
        <ConfirmButton key={status} label={`Mark as ${TICKET_STATUS[status].label}`} question="Change the status? The customer sees it with their request on the website. No email is sent." confirmLabel="Yes, change it" loading={save.isPending} onConfirm={() => save.mutate({ status })} />
      ) : null}
      {priority && priority !== t.priority ? <Button label={`Set ${TICKET_PRIORITY[priority]} priority`} loading={save.isPending} onPress={() => save.mutate({ priority })} /> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
    </Section>
  );
}

export default function SupportTicket() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const q = useQuery({ queryKey: ticketKey(id), queryFn: () => adminDeskApi.ticket(id) });
  const pull = usePullRefresh(() => q.refetch());
  const v = loaded(q);
  if (v.kind === 'loading') return <DetailSkeleton />;
  if (v.kind === 'failed') return <Screen><ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /></Screen>;
  const { ticket: t, messages } = v.data;
  const o = t.order;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: t.reference }} />
      {q.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(q.error)} Showing what was loaded.</T> : null}
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">{t.subject}</T>
        <T kind="caption">{[TICKET_CHANNEL[t.channel], t.requester.name, t.requester.email, t.requester.phone].filter(Boolean).join(' · ')}</T>
        {t.requesterVerified === false ? <T kind="small" style={{ color: colors.warn }}>Unverified sender: anyone can fake an email address. Confirm who this is before sharing order details.</T> : null}
        {t.firstResponseDueAt && !t.firstRespondedAt ? <T kind="small" style={{ color: replyLate(t, q.dataUpdatedAt) ? colors.bad : colors.ink2 }}>First reply due {formatWhen(t.firstResponseDueAt)}</T> : null}
        <ContactButtons phone={t.requester.phone} />
      </Card>
      {messages.map((m) => <MessageCard key={m._id} m={m} />)}
      <Reply t={t} />
      <Handling t={t} />
      {o ? (
        <Section title="Linked order">
          <T kind="small">{[o.orderNumber ?? o._id.slice(-8), o.status, typeof o.totalAmount === 'number' ? `₹${o.totalAmount.toLocaleString('en-IN')}` : '', o.createdAt ? formatWhen(o.createdAt) : ''].filter(Boolean).join(' · ')}</T>
          <Button label="Open order" onPress={() => router.push({ pathname: '/orders/[id]', params: { id: o._id } })} />
        </Section>
      ) : null}
      {t.returnRequest ? <Section title="Linked return"><T kind="small">{t.returnRequest.status ?? 'Return'}</T></Section> : null}
      {t.product ? <Section title="Linked product"><T kind="small">{t.product.name}</T></Section> : null}
    </Screen>
  );
}
