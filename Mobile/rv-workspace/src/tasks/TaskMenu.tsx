/** The task's other actions: share its link, copy it, move it to Trash or bring it back. */
import { useState } from 'react';
import { Share, View } from 'react-native';
import type { Task } from '../api';
import { useMe } from '../auth/session';
import { spacing } from '../theme';
import { Button, Card } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { useTaskBin } from './useTaskBin';

const SITE = 'https://autobacsindia.com';
export const taskLink = (id: string, admin: boolean) => `${SITE}/${admin ? 'admin' : 'team'}/tasks/${encodeURIComponent(id)}`;

export function TaskMenu({ t, onDone }: { t: Task; onDone: () => void }) {
  const me = useMe();
  const { trash, restore, duplicate } = useTaskBin();
  const [busy, setBusy] = useState(false);
  const off = trash.isPending || restore.isPending || duplicate.isPending;
  const subs = t.subtasks?.total ?? 0;
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Share link" icon="share-outline" loading={busy} disabled={off} style={{ flex: 1 }}
          onPress={() => { setBusy(true); Share.share({ message: `${t.code} ${t.title}\n${taskLink(t.id, me.role === 'admin')}` }).catch(() => undefined).finally(() => setBusy(false)); }} />
        {t.bucket !== 'archived' ? <Button label="Duplicate" icon="copy-outline" loading={duplicate.isPending} disabled={off} onPress={() => duplicate.mutate(t, { onSuccess: onDone })} style={{ flex: 1 }} /> : null}
      </View>
      {t.can.archive && t.bucket !== 'archived' ? subs ? (
        <ConfirmButton label="Move to Trash" variant="danger" icon="trash-outline" loading={trash.isPending} disabled={off} confirmLabel="Yes, move them"
          question={`Move ${t.code} and its ${subs === 1 ? 'sub-task' : `${subs} sub-tasks`} to Trash? They can be restored together.`} onConfirm={() => trash.mutate(t, { onSuccess: onDone })} />
      ) : <Button label="Move to Trash" variant="danger" icon="trash-outline" loading={trash.isPending} disabled={off} onPress={() => trash.mutate(t, { onSuccess: onDone })} /> : null}
      {t.can.restore ? <Button label="Restore from Trash" variant="primary" icon="arrow-undo" loading={restore.isPending} disabled={off} onPress={() => restore.mutate(t, { onSuccess: onDone })} /> : null}
    </Card>
  );
}
