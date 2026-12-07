/**
 * The lesson form (RV web components/lessons/LessonForm): title, who can see it,
 * job or topic, who keeps it up to date, and the notes.
 *
 * Notes: RV web saves formatted HTML. The phone has a plain text box, so it
 * edits notes as lines — a paragraph per line, "## " for a heading, "• " for a
 * bullet, "1. " for a numbered step — and only notes it can save back exactly
 * as they were (lib/richText notesForEditing). Notes with bold, links,
 * checklists and the like are shown, not edited: `notesEditable` is false and
 * they are never sent, so nobody's formatting is flattened.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, learnApi } from '../api';
import { LESSON_NOTES_MAX, LESSON_TITLE_MAX, LESSON_TOPIC_MAX, lessonAudiences, lessonDraftProblem, lessonOwners, type LessonDraft } from '../lib/learn';
import { Choice } from '../returns/ReturnForms';
import { LESSONS_KEY } from '../work/keys';
import { colors } from '../theme';
import { Button, Card, Field, T } from '../ui';

export function LessonForm({ initial, notesEditable = true, lockedNotes, canManage, editing, submitLabel, busy, error, onSubmit, onCancel }: {
  initial: LessonDraft;
  notesEditable?: boolean;
  /** The saved notes as plain text, shown when they cannot be edited here. */
  lockedNotes?: string;
  /** Who it is for and who owns it are for managers; a named owner edits the words. */
  canManage: boolean;
  editing: boolean;
  submitLabel: string;
  busy: boolean;
  error: unknown;
  onSubmit: (draft: LessonDraft) => void;
  onCancel: () => void;
}) {
  const meta = useQuery({ queryKey: [...LESSONS_KEY, 'meta'], queryFn: () => learnApi.lessonMeta(), staleTime: 60_000 });
  const [d, setD] = useState(initial);
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<LessonDraft>) => setD((now) => ({ ...now, ...patch }));
  const problem = lessonDraftProblem(d);
  const audiences = lessonAudiences(meta.data, initial.audience);
  const owners = [{ value: '', label: editing ? 'Keep the current owner' : 'Me' }, ...lessonOwners(meta.data?.people, d.audience).map((p) => ({ value: p.id, label: p.name }))];
  // "Keep the current owner" is the lesson's own owner while editing.
  const ownerValue = editing && d.ownerId === initial.ownerId ? '' : d.ownerId;

  return (
    <Card style={{ gap: 12 }}>
      <Field label="Title" value={d.title} onChangeText={(title) => set({ title })} maxLength={LESSON_TITLE_MAX} editable={!busy} />
      {canManage ? (
        <>
          <T kind="label">Who can see it</T>
          {meta.isPending ? <T kind="caption">Loading…</T> : <Choice value={d.audience} onChange={(audience) => set({ audience, ownerId: '' })} options={audiences} />}
          {meta.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(meta.error)}</T> : null}
        </>
      ) : null}
      <Field label="Job or topic (optional)" placeholder="For example: GTM lead" value={d.topic} onChangeText={(topic) => set({ topic })} maxLength={LESSON_TOPIC_MAX} editable={!busy} />
      {canManage ? (
        <>
          <T kind="label">Who keeps it up to date</T>
          <Choice value={ownerValue} onChange={(ownerId) => set({ ownerId: ownerId || (editing ? initial.ownerId : '') })} options={owners} />
        </>
      ) : null}

      {notesEditable ? (
        <>
          <Field label="Notes" placeholder="Explain the work, step by step" value={d.notes} onChangeText={(notes) => set({ notes })}
            multiline maxLength={LESSON_NOTES_MAX} editable={!busy} />
          <T kind="caption">One paragraph per line. Start a line with “## ” for a heading, “• ” or “- ” for a bullet, “1. ” for a numbered step. Bold, links and checklists are added on RV web.</T>
        </>
      ) : (
        <>
          <T kind="label">Notes</T>
          <T kind="small" style={{ color: colors.warn }}>
            These notes have formatting the phone cannot keep (bold, links, checklists or the like). To change the notes, edit this one on RV web — they stay exactly as they are when you save here.
          </T>
          {lockedNotes ? <T kind="small" numberOfLines={8}>{lockedNotes}</T> : null}
        </>
      )}
      <T kind="caption">Never write passwords here. Everyone who can see this lesson can read it.</T>

      {tried && problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(error)}</T> : null}
      <Button label={submitLabel} variant="primary" loading={busy} onPress={() => { setTried(true); if (!problem && !busy) onSubmit(d); }} />
      <Button label="Cancel" variant="ghost" disabled={busy} onPress={onCancel} />
    </Card>
  );
}
