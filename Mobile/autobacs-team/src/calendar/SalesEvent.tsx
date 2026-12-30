/** One sales calendar event: read it and mark it done, as on the website. Adding, moving and deleting stay there. */
import { useState } from 'react';
import { Linking } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { calendarApi, errorMessage } from '../api';
import { salesConflictOf } from '../api/calendar';
import { formatDay, formatTime, istDate } from '../lib/dates';
import { Button, ErrorState, Field, Row, SkeletonList, T } from '../ui';
import { useCalendarChanged } from './hooks';
import { asksOutcome, FOLLOW_UPS, NOTE_MAX, outcomeProblem, type FollowUp } from './sales';
import { Fact, Note, Pick, Picks } from './ui';

export function SalesEvent({ id }: { id: string }) {
  const key = ['company-calendar', 'sales', id];
  const q = useQuery({ queryKey: key, queryFn: () => calendarApi.salesEvent(id), staleTime: 0, retry: false });
  const qc = useQueryClient();
  const changed = useCalendarChanged();
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<FollowUp | ''>('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const mark = useMutation({
    meta: { haptic: true },
    mutationFn: (body: Parameters<typeof calendarApi.salesDone>[1]) => calendarApi.salesDone(id, body),
    onSuccess: (event) => { if (event) qc.setQueryData(key, event); setAsking(false); setProblem(''); changed(); },
    onError: (err) => {
      const now = salesConflictOf(err); // someone saved first: show the event as it now is
      if (now) { qc.setQueryData(key, now); setAsking(false); }
      setProblem(errorMessage(err));
    },
  });
  const e = q.data;
  if (!e) return q.isPending ? <SkeletonList rows={2} /> : <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const done = () => {
    if (!asksOutcome(e.category)) return mark.mutate({ rev: e.rev, done: true });
    if (!asking) return setAsking(true);
    const p = outcomeProblem(outcome, note);
    setProblem(p);
    if (!p && outcome) mark.mutate({ rev: e.rev, done: true, outcome, note: note.trim() });
  };
  return (
    <>
      {e.customer ? <Fact label="Customer">{e.customer.name}</Fact> : null}
      {e.customer?.phone ? <Button label={`Call ${e.customer.phone}`} icon="call-outline" onPress={() => void Linking.openURL(`tel:${e.customer!.phone}`)} /> : null}
      {e.description ? <Fact label="Details">{e.description}</Fact> : e.detailsHidden ? <T kind="small">Only the sales team sees the customer and notes.</T> : null}
      {e.done ? <Fact label="Done">{[e.doneAt ? `${formatDay(istDate(Date.parse(e.doneAt)))}, ${formatTime(e.doneAt)}` : '', e.doneByName, e.outcome?.label, e.outcome?.note].filter(Boolean).join(' · ') || 'Yes'}</Fact> : null}
      {asking ? (
        <>
          <T kind="bodyBold">How did it go?</T>
          <Picks>{FOLLOW_UPS.map((o) => <Pick key={o.value} label={o.label} on={outcome === o.value} onPress={() => setOutcome(o.value)} />)}</Picks>
          <Field label={outcome === 'other' ? 'What happened? (required)' : 'Note (optional)'} value={note} onChangeText={setNote} maxLength={NOTE_MAX} multiline />
        </>
      ) : null}
      {problem ? <Note tone="bad">{problem}</Note> : null}
      {!e.can.work ? null : e.done ? (
        <Button label="Mark not done" loading={mark.isPending} onPress={() => mark.mutate({ rev: e.rev, done: false })} />
      ) : (
        <Row>
          {asking ? <Button label="Cancel" disabled={mark.isPending} onPress={() => { setAsking(false); setProblem(''); }} style={{ flex: 1 }} /> : null}
          <Button label={asking ? 'Save follow-up' : 'Mark done'} variant="primary" loading={mark.isPending} onPress={done} style={{ flex: 1.4 }} />
        </Row>
      )}
    </>
  );
}
