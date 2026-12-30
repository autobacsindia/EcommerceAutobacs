/**
 * Edit a task's title, notes and the rest of its details. The draft lives here
 * from the moment it opens: a refresh behind it never touches what is typed.
 * Only changed fields are sent, against the revision the form was opened at.
 * If someone changed the task first (409) the draft stays, the task is read
 * again, and the person decides to save again.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { ApiError, errorMessage, tasksApi, type Task } from '../api';
import { changesFrom, draftOf, draftProblem } from '../lib/taskDetails';
import { colors, spacing } from '../theme';
import { Button, Card, T } from '../ui';
import { DetailsFields } from './DetailsFields';

export function DetailsEditor({ t, onSaved, onClose, reload }: {
  t: Task; onSaved: (next: Task) => Promise<void>; onClose: () => void;
  /** Reads the task again; its newest revision, or undefined when that failed. */
  reload: () => Promise<Task | undefined>;
}) {
  const [base] = useState(t);
  const [before] = useState(() => draftOf(t));
  const [draft, setDraft] = useState(before);
  const [rev, setRev] = useState(t.rev);
  const [error, setError] = useState('');
  const changes = changesFrom(base, before, draft);
  const nothing = !Object.keys(changes).length;
  const problem = draftProblem(draft, t.dueOn);
  const save = useMutation({
    mutationFn: () => tasksApi.update({ id: t.id, rev }, changes),
    meta: { haptic: true },
    onSuccess: onSaved,
    onError: async (e) => {
      setError(errorMessage(e));
      if (e instanceof ApiError && e.status === 409) {
        const now = await reload();
        if (now) setRev(now.rev);
        setError('Someone changed this task just now. What you typed is still here: check it and save again.');
      }
    },
  });
  return (
    <Card style={{ gap: spacing.md, borderColor: colors.green }}>
      <T kind="h2">Edit details</T>
      <DetailsFields d={draft} onChange={setDraft} dueOn={t.dueOn} personal={!!t.personal} canRepeat={!!t.can.repeat} listTeam={t.can.lists ? t.team ?? null : null} withTitle />
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" disabled={save.isPending} onPress={onClose} style={{ flex: 1 }} />
        <Button label={nothing ? 'No changes yet' : 'Save'} variant="primary" loading={save.isPending} disabled={nothing || !!problem} onPress={() => save.mutate()} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}
