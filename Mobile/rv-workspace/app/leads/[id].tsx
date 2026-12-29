/**
 * One website lead: what they did, call / WhatsApp, who is following up, and
 * the follow-up form. "Follow up" makes the lead yours (first press wins — the
 * server answers 409 with who has it). Contact details come only when the
 * server allows this person to see them.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, leadsApi, type FollowUpInput } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { couponLines } from '../../src/lib/couponFollowUp';
import { deadlineLine } from '../../src/lib/leads';
import { rupees } from '../../src/lib/format';
import { FollowUpForm } from '../../src/leads/FollowUpForm';
import { EditContact, LetGo, MoveLead, useMayMove } from '../../src/leads/ManageLead';
import { ResolveCard } from '../../src/leads/Resolve';
import { LeadInstagram } from '../../src/leads/LeadInstagram';
import { LeadPhone } from '../../src/leads/LeadPhone';
import { LeadWhatsApp } from '../../src/leads/LeadWhatsApp';
import { LeadQuotes } from '../../src/leads/LeadQuotes';
import { LeadHistory } from '../../src/leads/History';
import { useLeadWrite } from '../../src/leads/useLeadWrite';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Screen, T } from '../../src/ui';
import { useNoteCall } from '../../src/sales/useNoteCall';
import { ContactButtons } from '../../src/ui/Contact';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { DetailSkeleton } from '../../src/ui/kit';
import { loaded } from '../../src/lib/queryState';
import { FeatureScreen } from '../../src/featureFlags';

const LIST = ['leads', 'website'] as const;

function WebsiteLeadScreenContent() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const key = ['lead', 'website', id] as const;
  const q = useQuery({ queryKey: key, queryFn: () => leadsApi.website(id) });
  const pull = usePullRefresh(() => q.refetch());
  const noteCall = useNoteCall();
  const mayMove = useMayMove('website');
  const [recording, setRecording] = useState(false);
  const take = useLeadWrite(key, LIST, () => leadsApi.websiteTake(id));
  const release = useLeadWrite(key, LIST, () => leadsApi.websiteRelease(id));
  const record = useLeadWrite(key, LIST, async (input: FollowUpInput) => {
    const r = await leadsApi.websiteFollowUp(id, input);
    setRecording(false);
    return r;
  });

  // A failed refetch keeps the lead and any follow-up being typed.
  const v = loaded(q);
  if (v.kind === 'loading') return <DetailSkeleton />;
  if (v.kind === 'failed') return <Screen><ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /></Screen>;
  const l = v.data;
  const d = l.detail;
  const due = deadlineLine(l.nextFollowUp, formatWhen);
  const mine = !!l.followingUp?.mine;
  // As on RV web: the person following up, or whoever may move leads (GTM head, admin).
  const mayWork = !!l.followingUp && (mine || mayMove);
  const closed = l.status === 'won' || l.status === 'lost';
  const msg = take.message ?? release.message;

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: l.name || 'Lead' }} />
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">{l.name || 'No name'}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={l.resolved ? 'resolved' : l.status} tone={l.status === 'won' ? 'ok' : l.status === 'lost' ? 'grey' : 'info'} />
          {l.followUpStatus ? <Chip label={l.followUpStatus.label} tone="grey" /> : null}
          {l.returning ? <Chip label="Came back" tone="grey" /> : null}
          {l.hasPurchased ? <Chip label="Has bought before" tone="ok" /> : null}
        </View>
        {[d.productName, d.makeModel, d.city].filter(Boolean).length ? (
          <T>{[d.productName, d.makeModel, d.city].filter(Boolean).join(' · ')}</T>
        ) : null}
        {d.items?.length ? (
          <T kind="small">
            {d.items.map((it) => `${it.removed || !it.name ? 'Product removed' : it.name}${it.variantLabel ? ` — ${it.variantLabel}` : ''}${it.quantity ? ` × ${it.quantity}` : ''}`).join('\n')}
          </T>
        ) : null}
        {d.total != null ? <T kind="bodyBold">Cart value {rupees(d.total)}</T> : null}
        {d.instagram ? <T kind="small">{`Instagram${d.instagram.username ? ` @${d.instagram.username}` : ''}${d.instagram.keywords.length ? ` · commented "${d.instagram.keywords.join('", "')}"` : ''}`}</T> : null}
        <T kind="caption">Came in {formatWhen(l.createdAt)}{d.orderNumber ? ` · ${d.orderNumber}` : ''}</T>
      </Card>

      {l.coupon ? (
        <Card style={{ gap: spacing.xs }}>
          <T kind="label">{l.coupon.kind === 'gift' ? 'Gift coupon' : 'QR coupon'}</T>
          <T kind="bodyBold" selectable style={{ letterSpacing: 1 }}>{l.coupon.code}</T>
          {couponLines(l.coupon).map((line) => <T key={line} kind="small">{line}</T>)}
        </Card>
      ) : null}

      {l.whatsapp ? <LeadWhatsApp chat={l.whatsapp} /> : null}
      {l.instagramChat ? <LeadInstagram chat={l.instagramChat} /> : null}

      {l.contact ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="small">{[l.contact.phone, l.contact.email].filter(Boolean).join(' · ') || 'No phone or email saved'}</T>
          <ContactButtons phone={l.contact.phone} email={l.contact.email} onCall={() => noteCall('lead', id)} noMessages={l.noMessages} />
          {l.noMessages ? <T kind="small" style={{ color: colors.bad }}>Do not message: this customer replied STOP on WhatsApp. Call them instead.</T> : null}
          <EditContact id={id} contact={l.contact} />
        </Card>
      ) : null}

      <Card style={{ gap: spacing.sm }}>
        <T kind="label">Following up</T>
        <T>{!l.followingUp ? (closed ? 'Nobody.' : 'Nobody yet.') : mine ? `You ${closed ? 'were' : 'are'} following up on this lead.` : `${l.followingUp.name} ${closed ? 'was' : 'is'} following up.`}</T>
        {due ? <T kind="bodyBold" style={l.nextFollowUp?.overdue ? { color: colors.bad } : undefined}>{due}</T> : null}
        {l.quietDays > 0 ? <T kind="small" style={{ color: colors.warn }}>Nothing recorded for {l.quietDays} days.</T> : null}
        {!l.followingUp && !closed ? (
          <Button label="Follow up — make it mine" variant="primary" icon="hand-left-outline" loading={take.isPending} onPress={() => take.mutate(undefined)} />
        ) : null}
        {mayWork && !closed && !recording ? (
          <View style={{ gap: spacing.sm }}>
            <Button label="Record follow-up" variant="primary" onPress={() => { record.clearMessage(); setRecording(true); }} />
            <LetGo holder={l.followingUp!} loading={release.isPending} onConfirm={() => release.mutate(undefined)} />
          </View>
        ) : null}
        {!closed ? <MoveLead kind="website" id={id} holder={l.followingUp?.name ?? null} /> : null}
        {msg ? <T style={{ color: msg.bad ? colors.bad : colors.warn }}>{msg.text}</T> : null}
      </Card>

      {recording && mayWork && !closed ? (
        <FollowUpForm
          hasDeadline
          lateReasonNeeded={false}
          noBuyReasons={l.coupon?.reasons}
          dueAt={l.nextFollowUp?.at ?? null}
          saving={record.isPending}
          error={record.message?.bad ? record.message.text : null}
          onSave={(input) => record.mutate(input)}
          onCancel={() => setRecording(false)}
        />
      ) : record.message && !record.message.bad ? (
        <T style={{ color: colors.warn }}>{record.message.text}</T>
      ) : null}

      {l.phone ? <LeadPhone history={l.phone} /> : null}
      {l.status !== 'won' ? <ResolveCard kind="website" id={id} resolved={l.resolved} canResolve={l.canResolve} refresh={[key, LIST]} /> : null}
      <LeadQuotes kind="lead" id={id} closed={!!l.resolved} />
      <LeadHistory lines={l.history ?? []} />
    </Screen>
  );
}

/** Feature switch "Leads" (Developer head, staff panel → Feature switches). */
export default function WebsiteLeadScreen() {
  return <FeatureScreen feature="leads" name="Leads"><WebsiteLeadScreenContent /></FeatureScreen>;
}
