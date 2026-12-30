/** What people read after changing the sales calendar (components/ui/ActionMessage). Facts come from the server's answer. */
import type { ActionMessageInput } from '@/components/ui/ActionMessage';
import { longDayLabel } from '@/lib/monthGrid';
import { whenOf, whoOf, type EventDetail, type EventWrite } from './types';

export type CalendarAct = 'added' | 'changed' | 'done' | 'reopened' | 'deleted';
const WORDS: Record<CalendarAct, string> = {
  added: 'is on the calendar', changed: 'saved', done: 'marked done', reopened: 'opened again', deleted: 'deleted from the calendar',
};

/** `before` is the event on screen: a delete's answer carries none. */
export function calendarMessage(act: CalendarAct, res: EventWrite, before?: EventDetail): ActionMessageInput {
  const e = res.event ?? before;
  const id = `calendar:${e?.id ?? 'event'}`;
  const name = e?.title ? `“${e.title}”` : 'The event';
  if (res.outcome === 'duplicate') return { id, title: `${name} was already saved`, detail: 'Nothing was added twice.' };
  if (res.outcome === 'unchanged') return { id, title: `${name} was already up to date`, detail: 'Nothing changed.' };
  const facts: string[] = [];
  if (e?.day) facts.push(`${longDayLabel(e.day)}, ${whenOf({ time: e.time }).replace('All day', 'all day')}.`);
  if (e && 'people' in e) facts.push(`For: ${whoOf(e)}.`);
  if (res.movedToOfficeHours) facts.push('Moved to office hours.');
  return { id, title: `${name} ${WORDS[act]}`, detail: facts.join(' ') || undefined };
}
