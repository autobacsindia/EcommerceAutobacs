/** The first times that suit everyone the event is for. The server says when, never why somebody is busy. */
import { useState } from 'react';
import { errorMessage } from '../api';
import { addDays, formatClock, formatDay } from '../lib/dates';
import { Button, T } from '../ui';
import { useFreeTimes } from './hooks';
import type { FreeTime } from './model';
import { Note, Pick, Picks } from './ui';

const DAYS = 14;
const USUAL_MIN = 60;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

export function FreeTimes({ ask, from, startTime, endTime, ignore, onPick }: { ask: Record<string, unknown>; from: string; startTime: string; endTime: string; ignore?: string; onPick: (t: FreeTime) => void }) {
  const [open, setOpen] = useState(false);
  const length = startTime && endTime > startTime ? Math.min(Math.max(minutes(endTime) - minutes(startTime), 15), 480) : USUAL_MIN;
  const q = useFreeTimes({ kind: ask.kind, audience: ask.audience, from, to: addDays(from, DAYS - 1), length, ...(ignore ? { ignore } : {}) }, open);
  if (!open) return <Button label="Find a time that suits them" icon="time-outline" variant="ghost" onPress={() => setOpen(true)} />;
  if (q.isPending) return <T kind="small">Looking for a time…</T>;
  if (q.isError) return <Note tone="bad">{errorMessage(q.error)}</Note>;
  if (!q.data.length) return <Note>No time in office hours suits all of them in these two weeks.</Note>;
  return (
    <>
      <T kind="small">Free for all of them</T>
      <Picks>{q.data.map((t) => <Pick key={t.day + t.start} label={`${formatDay(t.day)}, ${formatClock(t.start)}`} on={false} onPress={() => onPick(t)} />)}</Picks>
    </>
  );
}
