/** Pick one of the server's colour names (lists, projects, statuses). */
import { View } from 'react-native';
import { colors } from '../theme';
import { Pressable } from '../ui/selectable';

const HEX: Record<string, string> = {
  gray: '#6B7280', red: '#DC2626', orange: '#EA580C', amber: '#D97706', green: '#16A34A', teal: '#0D9488', blue: '#2563EB', violet: '#7C3AED', pink: '#DB2777',
};
export const COLOUR_NAMES = Object.keys(HEX);
export const colourOf = (name?: string): string => HEX[name ?? ''] ?? HEX.gray;

export function ColourPicker({ value, onChange, names = COLOUR_NAMES }: { value: string; onChange: (v: string) => void; names?: string[] }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }} accessibilityRole="radiogroup" accessibilityLabel="Colour">
      {names.map((n) => (
        <Pressable key={n} onPress={() => onChange(n)} hitSlop={4} accessibilityRole="radio" accessibilityState={{ checked: value === n }} accessibilityLabel={n}
          style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colourOf(n), borderWidth: 3, borderColor: value === n ? colors.ink : 'transparent' }} />
      ))}
    </View>
  );
}
