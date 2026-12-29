/** A row's tick box while choosing several. */
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme';
import { haptic } from './index';
import { Pressable } from './selectable';

export function Tick({ on, onPress, label, disabled }: { on: boolean; onPress: () => void; label: string; disabled?: boolean }) {
  return (
    <Pressable
      onPress={() => { haptic.light(); onPress(); }}
      disabled={disabled}
      hitSlop={10}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled }}
      style={{ minWidth: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}
    >
      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={24} color={on ? colors.green : colors.muted} />
    </Pressable>
  );
}
