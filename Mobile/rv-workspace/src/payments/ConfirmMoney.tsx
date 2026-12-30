import { View } from 'react-native';
import { spacing } from '../theme';
import { Button, Card, T } from '../ui';

/** The last question before money is recorded: it names the amount and who is paid. */
export function ConfirmMoney({ question, notes = [], yes, danger, busy, onBack, onYes }: {
  question: string; notes?: (string | false | null | undefined)[]; yes: string; danger?: boolean; busy: boolean; onBack: () => void; onYes: () => void;
}) {
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{question}</T>
      {notes.filter(Boolean).map((n) => <T key={String(n)} kind="small">{n}</T>)}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Back" onPress={onBack} disabled={busy} style={{ flex: 1 }} />
        <Button label={yes} variant={danger ? 'danger' : 'primary'} onPress={onYes} loading={busy} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}
