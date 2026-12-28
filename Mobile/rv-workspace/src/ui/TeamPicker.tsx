/**
 * The admin's team chooser. The admin belongs to no team, so wherever the server
 * needs one named (team summary, raising an expense on a team's behalf) the
 * admin picks it here. Staff never see it: their team comes from their login.
 */
import { ScrollView } from 'react-native';
import { colors, radius } from '../theme';
import { T } from './index';
import { Pressable } from './selectable';

/** The teams the admin can pick (labels as on RV web). */
export const TEAMS: { value: string; label: string }[] = [
  { value: 'sales', label: 'GTM' },
  { value: 'accounts', label: 'Accounts' },
  { value: 'procurement', label: 'Procurement' },
  { value: 'operations', label: 'Operations' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'hr', label: 'HR' },
  { value: 'developer', label: 'Developer' },
];

export function TeamPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
      {TEAMS.map((t) => {
        const on = t.value === value;
        return (
          <Pressable
            key={t.value}
            onPress={() => onChange(t.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={{
              paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1,
              borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card,
            }}
          >
            <T kind="label" style={{ color: on ? colors.green : colors.ink2 }}>{t.label}</T>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
