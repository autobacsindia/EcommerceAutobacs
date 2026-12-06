/**
 * A button that asks before it acts — for steps that message a customer, book a
 * pickup or record money. The first press only opens the question; the second
 * ("Yes…") runs it. Works the same on the phone and in the web preview (Alert
 * has no buttons there).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { colors, spacing } from '../theme';
import { Button, T, type IconName } from './index';

export function ConfirmButton({
  label, question, confirmLabel, onConfirm, loading, disabled, variant = 'primary', icon,
}: {
  label: string;
  /** What will happen, in plain words ("The customer is emailed…"). */
  question: string;
  confirmLabel: string;
  onConfirm: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: 'primary' | 'outline' | 'danger';
  icon?: IconName;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking || disabled) {
    return <Button label={label} variant={variant} icon={icon} disabled={disabled} loading={loading} onPress={() => setAsking(true)} />;
  }
  return (
    <View style={{ gap: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: spacing.md }}>
      <T kind="small">{question}</T>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Back" onPress={() => setAsking(false)} disabled={loading} style={{ flex: 1 }} />
        <Button
          label={confirmLabel}
          variant={variant === 'outline' ? 'primary' : variant}
          loading={loading}
          onPress={() => { setAsking(false); onConfirm(); }}
          style={{ flex: 1 }}
        />
      </View>
    </View>
  );
}
