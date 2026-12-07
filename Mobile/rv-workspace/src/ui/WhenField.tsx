/**
 * A date and a time together, in IST — "Starts", "Ends". Both are the phone's
 * own pickers (DateField). Picking a date first fills the time with
 * `defaultTime`; Clear empties both (= no date).
 */
import { View } from 'react-native';
import type { When } from '../lib/marketingForms';
import { colors, spacing } from '../theme';
import { DateField } from './DateField';
import { Button, T } from './index';

export function WhenField({
  label, value, onChange, defaultTime = '00:00', hint, error,
}: {
  label: string;
  value: When;
  onChange: (w: When) => void;
  defaultTime?: string;
  hint?: string;
  error?: string;
}) {
  return (
    <View style={{ gap: 4 }}>
      <T kind="bodyBold">{label}</T>
      <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          <DateField label="Date" value={value.date} onChange={(date) => onChange({ date, time: value.time || defaultTime })} />
        </View>
        <View style={{ flex: 1 }}>
          <DateField label="Time (IST)" mode="time" value={value.time} onChange={(time) => onChange({ ...value, time })} />
        </View>
        {value.date || value.time ? <Button label="Clear" onPress={() => onChange({ date: '', time: '' })} /> : null}
      </View>
      {hint ? <T kind="caption">{hint}</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </View>
  );
}
