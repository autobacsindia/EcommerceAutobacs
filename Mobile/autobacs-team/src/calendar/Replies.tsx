/** "Are you coming?", and who has answered. */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { calendarApi, errorMessage } from '../api';
import { formatDay } from '../lib/dates';
import { spacing } from '../theme';
import { Card, Field, T } from '../ui';
import { eventKey, useCalendarChanged } from './hooks';
import { ANSWERS, answersFor, type Answer, type CompanyEvent } from './model';
import { Note, Pick, Picks } from './ui';

/** `onDay` = the date that is open of a repeating event. */
export function Replies({ e, onDay, me, ask }: { e: CompanyEvent; onDay: string; me: string; ask: boolean }) {
  const list = answersFor(e, onDay);
  const mine = list.find((r) => r.id === me);
  const [all, setAll] = useState(false);
  const [note, setNote] = useState(mine?.note ?? '');
  const qc = useQueryClient();
  const changed = useCalendarChanged();
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (answer: Answer | '') => calendarApi.reply(e.id, { answer, note: note.trim(), ...(onDay && !all ? { onDay } : {}) }),
    onSuccess: (event) => { qc.setQueryData(eventKey(e.id), event); changed(); },
  });
  const waiting = list.length ? e.audience.people.filter((p) => !list.some((r) => r.id === p.id) && p.name !== e.createdByName) : [];
  if (!ask && !list.length) return null;
  return (
    <Card style={{ gap: spacing.md }}>
      {ask ? (
        <>
          <T kind="bodyBold">Are you coming?</T>
          <Picks>{ANSWERS.map((a) => <Pick key={a.value} label={a.label} on={mine?.answer === a.value} disabled={save.isPending} onPress={() => save.mutate(mine?.answer === a.value && (mine.note ?? '') === note.trim() ? '' : a.value)} />)}</Picks>
          {onDay ? <Picks><Pick box label={`For every date, not only ${formatDay(onDay)}`} on={all} onPress={() => setAll(!all)} /></Picks> : null}
          <Field label="Note (optional, only the organiser reads it)" value={note} onChangeText={setNote} maxLength={200} />
          {save.isError ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
        </>
      ) : null}
      {ANSWERS.map((a) => {
        const who = list.filter((r) => r.answer === a.value);
        return who.length ? <T key={a.value} kind="small">{a.done} ({String(who.length)}): {who.map((r) => `${r.name}${r.note ? ` (${r.note})` : ''}`).join(', ')}</T> : null;
      })}
      {waiting.length ? <T kind="small">No answer yet: {waiting.map((p) => p.name).join(', ')}</T> : null}
    </Card>
  );
}
