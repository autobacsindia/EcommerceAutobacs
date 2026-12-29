/** Small pieces the payment screens share. */
import { Ionicons } from '@expo/vector-icons';
import { View } from 'react-native';
import { colors, radius, spacing } from '../theme';
import { T } from '../ui';
import { Pressable } from '../ui/selectable';

export function KV({ k, v }: { k: string; v?: string | null }) {
  if (!v) return null;
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
      <T kind="small" style={{ width: 104, color: colors.muted }}>{k}</T>
      <T kind="small" style={{ flex: 1, color: colors.ink }} selectable>{v}</T>
    </View>
  );
}

export function Tick({ on, onChange, label, hint, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <Pressable onPress={() => onChange(!on)} disabled={disabled} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled }} accessibilityLabel={label}
      style={{ flexDirection: 'row', gap: spacing.sm, backgroundColor: colors.greenSoft, borderRadius: radius.md, padding: 10 }}>
      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={colors.green} />
      <View style={{ flex: 1, gap: 2 }}>
        <T kind="bodyBold">{label}</T>
        {hint ? <T kind="small">{hint}</T> : null}
      </View>
    </Pressable>
  );
}

export function Warn({ children, tone = 'warn' }: { children: string; tone?: 'warn' | 'bad' }) {
  return (
    <View style={{ backgroundColor: tone === 'bad' ? colors.badSoft : colors.warnSoft, borderRadius: radius.md, padding: spacing.md }}>
      <T kind="small" style={{ color: tone === 'bad' ? colors.bad : colors.warn }}>{children}</T>
    </View>
  );
}

export const Problem = ({ text }: { text: string }) => (text ? <T kind="small" style={{ color: colors.bad }}>{text}</T> : null);
