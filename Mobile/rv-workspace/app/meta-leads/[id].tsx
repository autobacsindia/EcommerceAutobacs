/**
 * One Meta (Facebook) lead: the form answers we keep, call / WhatsApp, who is
 * following up, the "next follow-up by" deadline, and the follow-up form. The
 * server owns the deadline rules (office hours, late reasons); the app only
 * offers sensible choices and shows what the server saved.
 */
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, leadsApi, type FollowUpInput } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { cameIn, deadlineLine, MOVE_REASON_MAX, moveReasonOk, nextChoices } from '../../src/lib/leads';
import { FollowUpForm } from '../../src/leads/FollowUpForm';
import { EditMetaLead, MoveLead } from '../../src/leads/ManageLead';
import { ResolveCard } from '../../src/leads/Resolve';
import { LeadQuotes } from '../../src/leads/LeadQuotes';
import { LeadHistory } from '../../src/leads/History';
import { useLeadWrite } from '../../src/leads/useLeadWrite';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../../src/ui';
import { useNoteCall } from '../../src/sales/useNoteCall';
import { ContactButtons } from '../../src/ui/Contact';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { DetailSkeleton } from '../../src/ui/kit';
import { FeatureScreen } from '../../src/featureFlags';

const LIST = ['leads', 'meta'] as const;

function MetaLeadScreenContent() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const key = ['lead', 'meta', id] as const;
  const q = useQuery({ queryKey: key, queryFn: () => leadsApi.meta(id) });
  const pull = usePullRefresh(() => q.refetch());
  const noteCall = useNoteCall();
  const [recording, setRecording] = useState(false);
  const [moving, setMoving] = useState(false);
  const [why, setWhy] = useState('');
  const choices = useMemo(() => nextChoices(), []);
  const take = useLeadWrite(key, LIST, () => leadsApi.metaTake(id));
  const release = useLeadWrite(key, LIST, () => leadsApi.metaRelease(id));
  const record = useLeadWrite(key, LIST, async (input: FollowUpInput) => {
    const r = await leadsApi.metaFollowUp(id, input);
    setRecording(false);
    return r;
  });
  // The server asks why every time the date moves; the reason stays in the lead's history.
  const reschedule = useLeadWrite(key, LIST, async (nextAt: string) => {
    const r = await leadsApi.metaReschedule(id, { nextAt, reason: why });
    setMoving(false);
    setWhy('');
    return r;
  });

  if (q.isPending) return <DetailSkeleton />;
  if (q.error && !q.data) return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  const { lead: l, you } = q.data;
  const mine = !!l.followingUp?.mine;
  const closed = !!l.resolved;
  const due = deadlineLine(l.nextFollowUp, formatWhen);
  const canMove = moveReasonOk(why);
  const msg = take.message ?? release.message ?? reschedule.message;

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: l.name || 'Meta lead' }} />
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">{l.name || 'No name'}</T>
        <T>{[l.product, l.tab, l.campaign].filter(Boolean).join(' · ')}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {l.followUpStatus ? <Chip label={l.followUpStatus.label} tone="grey" /> : <Chip label="Not followed up yet" tone="warn" />}
          {l.status ? <Chip label={l.status} tone="grey" /> : null}
        </View>
        <T kind="caption">{cameIn(l)}</T>
      </Card>

      {l.contactHidden && !closed ? (
        <Card><T kind="small">Phone and email show once you follow up on this lead.</T></Card>
      ) : l.phone || l.email ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="small">{[l.phone, l.email].filter(Boolean).join(' · ')}</T>
          <ContactButtons phone={l.phone} email={l.email} onCall={() => noteCall('meta_lead', id)} />
        </Card>
      ) : null}

      <Card style={{ gap: spacing.sm }}>
        <T kind="label">Following up</T>
        <T>{!l.followingUp ? (closed ? 'Nobody.' : 'Nobody yet.') : mine ? `You ${closed ? 'were' : 'are'} following up on this lead.` : `${l.followingUp.name} ${closed ? 'was' : 'is'} following up.`}</T>
        {due ? <T kind="bodyBold" style={l.nextFollowUp?.overdue ? { color: colors.bad } : undefined}>{due}</T> : null}
        {!l.followingUp && you.canFollowUp && !closed ? (
          <Button label="Follow up — make it mine" variant="primary" icon="hand-left-outline" loading={take.isPending} onPress={() => take.mutate(undefined)} />
        ) : null}
        {mine && !closed && !recording ? (
          <View style={{ gap: spacing.sm }}>
            <Button label="Record follow-up" variant="primary" onPress={() => { record.clearMessage(); setRecording(true); setMoving(false); }} />
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              {l.nextFollowUp ? <Button label="Change next date" style={{ flex: 1 }} onPress={() => setMoving(!moving)} /> : null}
              <Button label="Let go" style={{ flex: 1 }} loading={release.isPending} onPress={() => release.mutate(undefined)} />
            </View>
          </View>
        ) : null}
        {moving && !closed ? (
          <View style={{ gap: spacing.sm }}>
            <Field label="Why is it moving?" placeholder="e.g. Customer asked us to call after the weekend" value={why} onChangeText={setWhy} multiline maxLength={MOVE_REASON_MAX} />
            <T kind="small">{canMove ? 'Move the next follow-up to:' : 'Type the reason first, then choose the new time.'}</T>
            {choices.map((c) => (
              <Button key={c.key} label={c.label} disabled={!canMove || reschedule.isPending} loading={reschedule.isPending && reschedule.variables === c.at.toISOString()} onPress={() => reschedule.mutate(c.at.toISOString())} />
            ))}
          </View>
        ) : null}
        {you.canManage && !closed ? <MoveLead kind="meta" id={id} holder={l.followingUp?.name ?? null} /> : null}
        {msg ? <T style={{ color: msg.bad ? colors.bad : colors.warn }}>{msg.text}</T> : null}
      </Card>

      {recording && !closed ? (
        <FollowUpForm
          hasDeadline
          lateReasonNeeded={!!l.nextFollowUp?.lateReasonNeeded}
          dueAt={l.nextFollowUp?.at ?? null}
          saving={record.isPending}
          error={record.message?.bad ? record.message.text : null}
          onSave={(input) => record.mutate(input)}
          onCancel={() => setRecording(false)}
        />
      ) : record.message && !record.message.bad ? (
        <T style={{ color: colors.warn }}>{record.message.text}</T>
      ) : null}

      {you.canEdit ? <EditMetaLead lead={l} /> : null}
      <ResolveCard kind="meta" id={id} resolved={l.resolved} canResolve={l.canResolve} refresh={[key, LIST]} />
      <LeadQuotes kind="meta" id={id} closed={closed} />
      <LeadHistory lines={l.history ?? []} />
    </Screen>
  );
}

/** Feature switch "Meta leads" (Developer head, staff panel → Feature switches). */
export default function MetaLeadScreen() {
  return <FeatureScreen feature="meta-leads" name="Meta leads"><MetaLeadScreenContent /></FeatureScreen>;
}
