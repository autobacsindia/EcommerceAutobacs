/** "Which of your tasks was this for?" Optional; only my open tasks (GET /staff/tasks?view=mine&state=open&q=). */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, tasksApi } from '../api';
import { spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { useDebounced } from '../ui/useDebounced';
import { Problem } from './parts';

export type PickedTask = { id: string; code: string; title: string };
export function TaskPick({ picked, onPick }: { picked: PickedTask | null; onPick: (t: PickedTask | null) => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const found = useQuery({ queryKey: ['tasks', 'pick', q], queryFn: () => tasksApi.myTasks(null, { view: 'mine', state: 'open', q }), enabled: !picked && q.length >= 2, staleTime: 30_000 });
  if (picked) return <Button label={`Task ${picked.code}: ${picked.title}. Tap to remove`} variant="ghost" onPress={() => onPick(null)} />;
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label="Task (optional): search your open tasks" value={text} onChangeText={setText} autoCorrect={false} />
      {found.error ? <Problem text={errorMessage(found.error)} /> : null}
      {q.length >= 2 && found.data && !found.data.tasks.length ? <T kind="caption">None of your open tasks match.</T> : null}
      {q.length >= 2 ? (found.data?.tasks ?? []).slice(0, 6).map((t) => <Button key={t.id} label={`${t.code}: ${t.title}`} variant="ghost" onPress={() => { onPick({ id: t.id, code: t.code, title: t.title }); setText(''); }} />) : null}
    </View>
  );
}
