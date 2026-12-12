/**
 * A slider that snaps to a few steps (alarm volume). Tap or drag along the
 * track; screen readers get increment / decrement. No native slider needed.
 */
import { useState } from 'react';
import { View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { colors } from '../theme';

export function StepSlider<V extends number>({
  steps,
  value,
  onChange,
  disabled,
  label,
  valueText,
}: {
  steps: readonly V[];
  value: V;
  onChange: (v: V) => void;
  disabled?: boolean;
  label: string;
  valueText: (v: V) => string;
}) {
  const [width, setWidth] = useState(0);
  const index = Math.max(0, steps.indexOf(value));
  const pick = (e: GestureResponderEvent) => {
    if (disabled || width <= 0) return;
    const x = Math.min(Math.max(e.nativeEvent.locationX, 0), width);
    const v = steps[Math.round((x / width) * (steps.length - 1))];
    if (v !== value) onChange(v);
  };
  const pct = steps.length > 1 ? (index / (steps.length - 1)) * 100 : 100;
  const tint = disabled ? colors.line : colors.green;

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: valueText(value) }}
      accessibilityState={{ disabled }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        if (disabled) return;
        const next = index + (e.nativeEvent.actionName === 'increment' ? 1 : -1);
        if (next >= 0 && next < steps.length) onChange(steps[next]);
      }}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={{ height: 36, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}
      onStartShouldSetResponder={() => !disabled}
      onMoveShouldSetResponder={() => !disabled}
      onResponderTerminationRequest={() => false}
      onResponderGrant={pick}
      onResponderMove={pick}
    >
      <View pointerEvents="none" style={{ height: 6, borderRadius: 3, backgroundColor: colors.line }}>
        <View style={{ width: `${pct}%`, height: 6, borderRadius: 3, backgroundColor: tint }} />
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'space-between' }}>
        {steps.map((s, i) => (
          <View key={s} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: i <= index ? tint : colors.muted, opacity: i === index ? 0 : 1 }} />
        ))}
      </View>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute', left: `${pct}%`, marginLeft: -12, width: 24, height: 24, borderRadius: 12,
          backgroundColor: colors.card, borderWidth: 2, borderColor: tint,
        }}
      />
    </View>
  );
}
