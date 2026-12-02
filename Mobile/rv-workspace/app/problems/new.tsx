/**
 * Report a problem: a title and what happened. One client id per screen, so a
 * retried save (bad network, double tap) is stored once — the server keys on it.
 */
import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { clientId, errorMessage, workApi } from '../../src/api';
import { PROBLEMS_KEY } from '../../src/work/keys';
import { colors } from '../../src/theme';
import { Button, Card, Field, Screen, T } from '../../src/ui';

export default function NewProblem() {
  const qc = useQueryClient();
  const [id] = useState(clientId);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tried, setTried] = useState(false);
  const titleError = tried && title.trim().length < 3 ? 'Give it a short title (at least 3 characters).' : undefined;

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => workApi.createProblem({ title, description, clientId: id }),
    onSuccess: async (p) => {
      await qc.invalidateQueries({ queryKey: PROBLEMS_KEY });
      router.replace({ pathname: '/problems/[id]', params: { id: p.id } });
    },
  });

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Report a problem' }} />
      <Card style={{ gap: 12 }}>
        <Field label="What is the problem?" placeholder="e.g. Courier shows delivered but customer has nothing" value={title} onChangeText={setTitle} maxLength={160} error={titleError} />
        <Field label="What happened (optional)" placeholder="When, which order, what you saw" value={description} onChangeText={setDescription} multiline maxLength={4000} />
        <T kind="caption">Add photos or files from RV web for now.</T>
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
