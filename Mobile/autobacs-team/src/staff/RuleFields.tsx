/** The two kinds of setting HR changes: a number with its meaning under it, and an on/off switch. */
import { View } from 'react-native';
import { Pick } from '../calendar/ui';
import { Field, T } from '../ui';

export function NumberRule({ label, value, onChange, hint, decimal }: { label: string; value: string; onChange: (v: string) => void; hint?: string; decimal?: boolean }) {
  return (
    <View style={{ gap: 4 }}>
      <Field label={label} value={value} onChangeText={onChange} keyboardType={decimal ? 'decimal-pad' : 'number-pad'} maxLength={6} accessibilityLabel={label} />
      {hint ? <T kind="caption">{hint}</T> : null}
    </View>
  );
}

export function SwitchRule({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <View style={{ gap: 4, alignItems: 'flex-start' }}>
      <Pick box label={label} on={on} onPress={() => onChange(!on)} />
      <T kind="caption">{hint}</T>
    </View>
  );
}
