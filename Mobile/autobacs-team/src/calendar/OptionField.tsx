/** One choice from a short list: a box that opens a sheet. */
import { useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, spacing } from '../theme';
import { T } from '../ui';
import { Pressable } from '../ui/selectable';

export function OptionField<V extends string | number | null>({ label, value, options, onChange }: { label: string; value: V; options: { value: V; label: string }[]; onChange: (v: V) => void }) {
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const now = options.find((o) => o.value === value)?.label ?? '';
  return (
    <View style={{ gap: 4 }}>
      <T kind="small">{label}</T>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${label}: ${now}. Tap to change`}
        style={{ minHeight: 48, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.card, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T>{now}</T><Ionicons name="chevron-down" size={18} color={colors.green} />
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(15,17,17,0.35)' }} onPress={() => setOpen(false)} accessibilityLabel="Close" />
        <View style={{ backgroundColor: colors.card, maxHeight: '60%', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingBottom: insets.bottom + spacing.sm }}>
          <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
            {options.map((o) => (
              <Pressable key={String(o.value)} onPress={() => { onChange(o.value); setOpen(false); }} accessibilityRole="radio" accessibilityState={{ selected: o.value === value }}
                style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <T kind={o.value === value ? 'bodyBold' : 'body'}>{o.label}</T>
                {o.value === value ? <Ionicons name="checkmark" size={20} color={colors.green} /> : null}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}
