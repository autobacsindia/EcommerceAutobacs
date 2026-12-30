/** Mark a website error resolved (with what fixed it) or open it again: PATCH /client-errors/:id/status. */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, queuesApi } from '../api';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { SITE_ERRORS_KEY } from '../work/keys';

export function MarkError({ id, status }: { id: string; status: 'open' | 'resolved' }) {
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const fixing = status === 'open';
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => queuesApi.setSiteError(id, fixing ? 'resolved' : 'open', note),
    onSuccess: () => setNote(''),
    // Both the list and this error are read again: the status shown is always the server's.
    onSettled: () => qc.invalidateQueries({ queryKey: SITE_ERRORS_KEY }),
  });
  return (
    <View style={{ gap: spacing.sm }}>
      {fixing ? <Field label="What fixed it (required), e.g. a PR number" value={note} onChangeText={setNote} multiline maxLength={500} editable={!save.isPending} /> : null}
      <Button label={fixing ? 'Mark resolved' : 'Reopen'} variant={fixing ? 'primary' : 'outline'} loading={save.isPending} disabled={fixing && !note.trim()} onPress={() => save.mutate()} />
      {fixing ? <T kind="caption">Mark it resolved only once the fix is live. If it happens again on a newer version of the site it reopens by itself, showing this note.</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
    </View>
  );
}
