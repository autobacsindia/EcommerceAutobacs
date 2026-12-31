/**
 * A lead's follow-up, opened from the calendar: how did it go, or move the date. It is the
 * lead's own follow-up (the same writes as the Leads page), so both always show one date.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { calendarApi, errorMessage, leadsApi, type FollowUpInput } from '../../../src/api';
import { CALENDAR_KEY, History, Kind, leadKey, Line } from '../../../src/calendar/parts';
import { FeatureScreen } from '../../../src/featureFlags';
import { FollowUpForm } from '../../../src/leads/FollowUpForm';
import { useLeadWrite } from '../../../src/leads/useLeadWrite';
import { leadDueAt, whenOf, type LeadKind } from '../../../src/lib/calendar';
import { formatDay, istDate, istInstant } from '../../../src/lib/dates';
import { useHoursOn } from '../../../src/hooks/useOfficeHours';
import { hoursText } from '../../../src/lib/officeHours';
import { LATE_REASON_MIN } from '../../../src/lib/leads';
import { colors, spacing } from '../../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../../../src/ui';
import { useNoteCall } from '../../../src/sales/useNoteCall';
import { ContactButtons } from '../../../src/ui/Contact';
import { DetailSkeleton } from '../../../src/ui/kit';
import { WhenField } from '../../../src/ui/WhenField';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';

/** The server wants a reason for every move (moves are counted), as on RV web. */
type Move = { nextAt: string; reason: string };

function LeadContent() {
  const params = useLocalSearchParams<{ id: string; kind?: string }>();
  const id = String(params.id ?? '');
  const kind: LeadKind = params.kind === 'meta' ? 'meta' : 'lead';
  const router = useRouter();
  const q = useQuery({ queryKey: leadKey(kind, id), queryFn: () => calendarApi.lead(kind, id), staleTime: 0 });
  const pull = usePullRefresh(() => q.refetch());
  const noteCall = useNoteCall();
  const [mode, setMode] = useState<'view' | 'record' | 'move'>('view');

  // The calendar (this screen and the month) and both lead lists are read again after a write.
  const record = useLeadWrite(CALENDAR_KEY, ['leads'], async (input: FollowUpInput) => {
    const r = await (kind === 'meta' ? leadsApi.metaFollowUp(id, input) : leadsApi.websiteFollowUp(id, input));
    setMode('view');
    return r;
  });
  const move = useLeadWrite(CALENDAR_KEY, ['leads'], async (input: Move) => {
    const r = await (kind === 'meta' ? leadsApi.metaReschedule(id, input) : leadsApi.websiteReschedule(id, input));
    setMode('view');
    return r;
  });

  if (q.isPending) return <DetailSkeleton />;
  if (!q.data) return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  const l = q.data;
  const open = (m: 'record' | 'move') => { record.clearMessage(); move.clearMessage(); setMode(m); };
  const message = record.message ?? move.message;

  return (
    <Screen edges={['bottom']} {...pull}>
      <Stack.Screen options={{ title: 'Follow-up' }} />
      <Card style={{ gap: spacing.md }}>
        <T kind="h2">{l.title}</T>
        <Kind item={l} />
        {l.late ? <Chip label="Late" tone="bad" /> : null}
        <Line label="When">{l.day ? `${formatDay(l.day)}, ${whenOf({ time: l.time })}` : 'No date set'}</Line>
        <Line label="Assigned to">{l.holder?.name ?? 'Nobody'}</Line>
        <Line label="Customer">{[l.customer.name, l.about].filter(Boolean).join(' · ')}</Line>
        {l.customer.phone ? <Line label="Phone">{l.customer.phone}</Line> : null}
        <Line label="From">{l.from}</Line>
        <ContactButtons phone={l.customer.phone} onCall={() => noteCall(kind === 'meta' ? 'meta_lead' : 'lead', id)} />
      </Card>

      {mode !== 'record' && message ? <T style={{ color: message.bad ? colors.bad : colors.warn }}>{message.text}</T> : null}
      {mode === 'record' ? (
        <FollowUpForm hasDeadline lateReasonNeeded={l.lateReasonNeeded} dueAt={leadDueAt(l)} saving={record.isPending}
          error={record.message?.bad ? record.message.text : null} onSave={(input) => record.mutate(input)} onCancel={() => setMode('view')} />
      ) : null}
      {mode === 'move' ? <MoveForm start={l.day} time={l.time} saving={move.isPending} onSave={(m) => move.mutate(m)} onCancel={() => setMode('view')} /> : null}
      {mode === 'view' ? (
        <View style={{ gap: spacing.sm }}>
          {l.can.work ? <Button label="How did it go?" variant="primary" onPress={() => open('record')} /> : null}
          {l.can.work && l.day ? <Button label="Change date" icon="calendar-outline" onPress={() => open('move')} /> : null}
          <Button label="Open lead" icon="open-outline" onPress={() => router.push(kind === 'meta' ? { pathname: '/meta-leads/[id]', params: { id } } : { pathname: '/leads/[id]', params: { id } })} />
        </View>
      ) : null}
      <History lines={l.history} />
    </Screen>
  );
}

function MoveForm({ start, time, saving, onSave, onCancel }: {
  start: string | null; time: string | null; saving: boolean; onSave: (m: Move) => void; onCancel: () => void;
}) {
  const today = istDate();
  const [when, setWhen] = useState({ date: start && start > today ? start : today, time: time ?? '11:00' });
  const hours = useHoursOn(when.date);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const ready = /^\d{4}-\d{2}-\d{2}$/.test(when.date) && /^\d{2}:\d{2}$/.test(when.time);
  const problem = !ready ? 'Pick a date and a time.'
    : istInstant(when.date, when.time) <= new Date().toISOString() ? 'Pick a time still to come.'
    : reason.trim().length < LATE_REASON_MIN ? 'Say why you are moving it.' : null;
  return (
    <Card style={{ gap: spacing.md, borderColor: colors.green }}>
      <WhenField label="Move the follow-up to" value={when} onChange={setWhen} defaultTime="11:00" hint={`Follow-up times are ${hours ? hoursText(hours) : 'office hours'}, Monday to Saturday. Other times move to the next opening.`} />
      <Field label="Why are you moving it? (needed)" value={reason} onChangeText={setReason} multiline maxLength={500} />
      {tried && problem ? <T style={{ color: colors.bad }}>{problem}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" variant="ghost" onPress={onCancel} style={{ flex: 1 }} />
        <Button label="Save date" variant="primary" loading={saving} style={{ flex: 2 }}
          onPress={() => { setTried(true); if (!problem) onSave({ nextAt: istInstant(when.date, when.time), reason: reason.trim() }); }} />
      </View>
    </Card>
  );
}

export default function CalendarLeadScreen() {
  const meta = useLocalSearchParams<{ kind?: string }>().kind === 'meta';
  const lead = <LeadContent />;
  return (
    <FeatureScreen feature="calendar" name="Sales calendar">
      {meta ? <FeatureScreen feature="meta-leads" name="Meta leads">{lead}</FeatureScreen> : lead}
    </FeatureScreen>
  );
}
