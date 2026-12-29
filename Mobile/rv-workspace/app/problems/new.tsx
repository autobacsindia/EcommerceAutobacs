/**
 * Report a problem: a title, what happened, and its photos or files. One client id per screen, so a
 * retried save (bad network, double tap) is stored once — the server keys on it.
 */
import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { clientId, errorMessage, workApi, type Frame } from '../../src/api';
import { PROBLEMS_KEY } from '../../src/work/keys';
import { PROBLEM_FILES_PER_UPLOAD, PROBLEM_TEXT_MAX, PROBLEM_TITLE_MAX } from '../../src/lib/taskFiles';
import { PickedList, PickTaskFiles } from '../../src/tasks/TaskFiles';
import { colors } from '../../src/theme';
import { Button, Card, Field, Screen, T } from '../../src/ui';

export default function NewProblem() {
  const qc = useQueryClient();
  const [id] = useState(clientId);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<Frame[]>([]);
  const [tried, setTried] = useState(false);
  const titleError = tried && title.trim().length < 3 ? 'Give it a short title (at least 3 characters).' : undefined;

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => workApi.createProblem({ title, description, clientId: id, files }),
    onSuccess: async (p) => {
      await qc.invalidateQueries({ queryKey: PROBLEMS_KEY });
      router.replace({ pathname: '/problems/[id]', params: { id: p.id } });
    },
  });

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Report a problem' }} />
      <Card style={{ gap: 12 }}>
        <Field label="What is the problem?" placeholder="e.g. Courier shows delivered but customer has nothing" value={title} onChangeText={setTitle} maxLength={PROBLEM_TITLE_MAX} error={titleError} />
        <Field label="What happened (optional)" placeholder="When, which order, what you saw" value={description} onChangeText={setDescription} multiline maxLength={PROBLEM_TEXT_MAX} />
        <PickedList files={files} onChange={setFiles} disabled={save.isPending} />
        <PickTaskFiles files={files} onChange={setFiles} max={PROBLEM_FILES_PER_UPLOAD} disabled={save.isPending} />
        <T kind="caption">Only you, your team head and the admin see it until it is solved. Once solved, everyone can learn from it.</T>
      </Card>
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      <Button
        label="Save problem"
        variant="primary"
        loading={save.isPending}
        onPress={() => {
          setTried(true);
          if (title.trim().length >= 3) save.mutate();
        }}
      />
    </Screen>
  );
}
