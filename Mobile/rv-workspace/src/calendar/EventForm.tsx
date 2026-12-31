/**
 * Add or change one calendar event (the same fields as RV web). `existing` = changing it;
 * `moveOnly` = someone else made it, so only its date, time and reminder can change.
 * Never optimistic: nothing reads as saved until the server says so. If a colleague saved
 * first, their version is named and the person chooses.
 */
import { useRef, useState } from 'react';
import { Switch, View } from 'react-native';
import { useMutation, useQuery } from '@tanstack/react-query';
import { calendarApi, errorMessage } from '../api';
import {
  assignChoices, CATEGORIES, COLOUR_KEYS, COLOUR_NAMES, conflictOf, DETAILS_MAX, EVENT_CATEGORIES, formBody, formProblem,
  REMINDERS, startForm, TITLE_MAX, type CalendarPerson, type CalendarYou, type EventDetail, type EventForm as Form, type EventWrite, type LeadPick,
} from '../lib/calendar';
import { useAccess } from '../auth/session';
import { useOfficeHours } from '../hooks/useOfficeHours';
import { newClientId } from '../lib/device';
import { clockText, hoursOn } from '../lib/officeHours';
import { leadPicksFor } from '../lib/metaSwitch';
import { calendarColors, colors, radius, spacing } from '../theme';
import { Button, Card, Field, Row, T } from '../ui';
import { DateField } from '../ui/DateField';
import { SearchBar } from '../ui/premium';
import { useDebounced } from '../ui/useDebounced';
import { CALENDAR_KEY, Pill, Wrap } from './parts';
import { Pressable } from '../ui/selectable';

export function EventForm({ day, you, people, existing, moveOnly = false, onSaved, onCancel }: {
  day: string;
  you: CalendarYou;
  people: CalendarPerson[];
  existing?: EventDetail;
  moveOnly?: boolean;
  onSaved: (r: EventWrite) => void;
  onCancel: () => void;
}) {
  // One id per form: a double tap, or a retry after a lost answer, makes one event.
  const [clientId] = useState(newClientId);
  const lines = useOfficeHours();
  const [f, setF] = useState<Form>(() => startForm(day, you, existing, hoursOn(lines, day)?.start));
  const hours = hoursOn(lines, f.day);
  const open = hours?.start ?? '09:00';
  const [lead, setLead] = useState<LeadPick | null>(null);
  const [rev, setRev] = useState(existing?.rev ?? 0);
  const [theirs, setTheirs] = useState<EventDetail | null>(null);
  const [tried, setTried] = useState(false);
  const set = (change: Partial<Form>) => setF((was) => ({ ...was, ...change }));
  const rules = { lead, moveOnly, canAssign: you.canAssign };
  const problem = formProblem(f, rules);

  // A second tap in the same instant comes before the button is drawn as busy: stop it here.
  const sending = useRef(false);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => (existing ? calendarApi.update(existing.id, rev, formBody(f, rules)) : calendarApi.create(clientId, formBody(f, rules))),
    onSuccess: onSaved,
    onError: (e) => { const now = conflictOf(e); if (now) { setTheirs(now); setRev(now.rev); } },
    onSettled: () => { sending.current = false; },
  });
  const send = () => {
    setTried(true);
    if (problem || sending.current) return;
    sending.current = true;
    setTheirs(null);
    save.mutate();
  };

  const full = !moveOnly && !lead;
  const picksLead = !existing && you.role !== 'marketing' && (f.category === 'follow_up' || f.category === 'lead');
  const colour = f.colour ?? CATEGORIES[f.category].colour;

  return (
    <View style={{ gap: spacing.md }}>
      {theirs ? (
        <Card style={{ gap: spacing.sm, backgroundColor: colors.warnSoft, borderColor: colors.warn }}>
          <T>Someone else changed this while you had it open. It is now “{theirs.title}”. Your changes are not saved yet.</T>
          <Row style={{ gap: spacing.sm }}>
            <Button label="Keep theirs" onPress={onCancel} style={{ flex: 1 }} />
            <Button label="Save mine" variant="primary" loading={save.isPending} onPress={send} style={{ flex: 1 }} />
          </Row>
        </Card>
      ) : null}

      {!moveOnly ? (
        <Card style={{ gap: spacing.md }}>
          <Field label="Title" value={f.title} maxLength={TITLE_MAX} onChangeText={(title) => set({ title })} placeholder={lead ? `Follow up with ${lead.name}` : 'e.g. Call about the body kit'} />
          <T kind="label">Type</T>
          <Wrap>
            {EVENT_CATEGORIES.map((c) => (
              <Pill key={c} label={CATEGORIES[c].one} colour={CATEGORIES[c].colour} on={f.category === c}
                onPress={() => { set({ category: c, colour: null }); if (c !== 'follow_up' && c !== 'lead') setLead(null); }} />
            ))}
          </Wrap>
          {f.category === 'due' ? <T kind="small">A note to remind you to collect. It does not change any order or payment.</T> : null}
          {picksLead ? (lead ? (
            <View style={{ gap: spacing.sm, backgroundColor: colors.greenSoft, borderRadius: radius.md, padding: spacing.md }}>
              <T kind="bodyBold">{[lead.name, lead.about].filter(Boolean).join(' · ')}</T>
              <T kind="small">{`Saving moves the next follow-up on this lead${lead.holder && !lead.holder.mine ? `, for ${lead.holder.name}` : ''}. The lead page shows the same date. ${hours ? `Follow-up times are ${clockText(hours.start)} to ${clockText(hours.end)}, Monday to Saturday.` : ''}`}</T>
              <Button label="Remove lead" onPress={() => setLead(null)} />
            </View>
          ) : <LeadPicker onPick={(l) => { setLead(l); set({ allDay: false }); }} />) : null}
        </Card>
      ) : null}

      <Card style={{ gap: spacing.md }}>
        <DateField label="Date" value={f.day} onChange={(d) => set({ day: d })} />
        {!lead ? (
          <Row>
            <T kind="label">All day</T>
            <Switch value={f.allDay} onValueChange={(allDay) => set({ allDay })} accessibilityLabel="All day" trackColor={{ true: colors.green, false: colors.line }} />
          </Row>
        ) : null}
        {!f.allDay ? (
          <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}><DateField label="Starts" mode="time" value={f.startTime} onChange={(startTime) => set({ startTime })} /></View>
            {!lead ? <View style={{ flex: 1 }}><DateField label="Ends (optional)" mode="time" value={f.endTime} onChange={(endTime) => set({ endTime })} /></View> : null}
            {!lead && f.endTime ? <Button label="Clear" onPress={() => set({ endTime: '' })} /> : null}
          </View>
        ) : null}
        {!lead ? (
          <>
            <T kind="label">Remind</T>
            <Wrap>{REMINDERS.map((r) => <Pill key={String(r.value)} label={r.label} on={f.reminderMin === r.value} onPress={() => set({ reminderMin: r.value })} />)}</Wrap>
            {f.allDay && f.reminderMin !== null ? <T kind="small">An all-day event counts from {clockText(open)}.</T> : null}
          </>
        ) : null}
      </Card>

      {full && you.canAssign ? (
        <Card style={{ gap: spacing.md }}>
          <T kind="label">Assigned to</T>
          <Wrap>
            <Pill role="checkbox" label="Whole sales team" on={f.wholeTeam} onPress={() => set({ wholeTeam: !f.wholeTeam })} />
            {!f.wholeTeam ? assignChoices(you, people, existing).map((p) => {
              const on = f.assigneeIds.includes(p.id);
              return <Pill key={p.id} role="checkbox" label={p.left ? `${p.name} (has left)` : p.name} on={on} onPress={() => set({ assigneeIds: on ? f.assigneeIds.filter((x) => x !== p.id) : [...f.assigneeIds, p.id] })} />;
            }) : null}
          </Wrap>
        </Card>
      ) : null}

      {full ? (
        <Card style={{ gap: spacing.md }}>
          <Field label="Customer name (optional)" value={f.customerName} maxLength={120} onChangeText={(customerName) => set({ customerName })} />
          <Field label="Customer phone (optional)" value={f.customerPhone} maxLength={20} keyboardType="phone-pad" onChangeText={(customerPhone) => set({ customerPhone })} />
          <Field label="Details (optional)" value={f.description} maxLength={DETAILS_MAX} multiline onChangeText={(description) => set({ description })} />
          <T kind="label">Colour</T>
          <Wrap>
            {COLOUR_KEYS.map((c) => (
              <Pressable key={c} onPress={() => set({ colour: c === CATEGORIES[f.category].colour ? null : c })} accessibilityRole="radio" accessibilityLabel={COLOUR_NAMES[c]} accessibilityState={{ selected: colour === c }}
                style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 3, borderColor: colour === c ? colors.ink : 'transparent', padding: 3 }}>
                <View style={{ flex: 1, borderRadius: 20, backgroundColor: calendarColors[c].main }} />
              </Pressable>
            ))}
          </Wrap>
        </Card>
      ) : null}

      {tried && problem ? <T style={{ color: colors.bad }}>{problem}</T> : null}
      {save.isError && !conflictOf(save.error) ? <T style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" variant="ghost" onPress={onCancel} style={{ flex: 1 }} />
        <Button label="Save" variant="primary" onPress={send} loading={save.isPending} disabled={!!theirs} style={{ flex: 2 }} />
      </View>
    </View>
  );
}

/** Find a lead by name or phone. One a colleague holds is listed, but cannot be planned. */
function LeadPicker({ onPick }: { onPick: (l: LeadPick) => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const metaOn = useAccess().metaLeads;
  const found = useQuery({
    queryKey: [...CALENDAR_KEY, 'search', q], queryFn: () => calendarApi.searchLeads(q), enabled: q.length >= 2,
    select: (l) => leadPicksFor(l, metaOn),
  });
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">Is this customer already a lead?</T>
      <SearchBar value={text} onChange={setText} placeholder="Search by name or phone" />
      {q.length >= 2 && found.isPending ? <T kind="small">Searching…</T> : null}
      {found.isError ? <T kind="small" style={{ color: colors.bad }}>Could not search leads. You can still type the customer below.</T> : null}
      {q.length >= 2 && found.data?.length === 0 ? <T kind="small">No lead found. Type the customer below.</T> : null}
      {q.length >= 2 ? found.data?.map((l) => (
        <Pressable key={`${l.kind}:${l.id}`} disabled={!l.canPlan} onPress={() => { onPick(l); setText(''); }} accessibilityRole="button" accessibilityState={{ disabled: !l.canPlan }}
          style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: spacing.md, opacity: l.canPlan ? 1 : 0.6 }}>
          <T kind="bodyBold">{l.name}</T>
          <T kind="small">{[l.about, l.from, l.canPlan ? '' : l.holder ? `${l.holder.name} is following up` : 'Nobody is following up yet. Take it on the Leads page first.'].filter(Boolean).join(' · ')}</T>
        </Pressable>
      )) : null}
    </View>
  );
}
