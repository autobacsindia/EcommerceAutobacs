/** "Are you sure?" on the page itself: what will happen, whether it can be undone, then yes or no. */
import type { ReactNode } from 'react';
import { errorMessage } from '../api';
import { Note } from '../calendar/ui';
import { spacing } from '../theme';
import { Button, Card, T } from '../ui';

export function Confirm({ title, children, yes, danger, busy, error, onYes, onNo }: {
  title: string; children: ReactNode; yes: string; danger?: boolean; busy: boolean; error?: unknown; onYes: () => void; onNo: () => void;
}) {
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="h2">{title}</T>
      {typeof children === 'string' ? <T>{children}</T> : children}
      {error ? <Note tone="bad">{errorMessage(error)}</Note> : null}
      <Button label={yes} variant={danger ? 'danger' : 'primary'} loading={busy} onPress={onYes} />
      <Button label="No, go back" disabled={busy} onPress={onNo} />
    </Card>
  );
}
