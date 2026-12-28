/**
 * The app's one way to filter a list, the phone form of the RV web drop-down
 * (components/panel/ListControls ListSelect): a pill that names the filter,
 * turns dark with the choice in it, and opens a sheet of options. Every choice
 * goes to the server; nothing here filters rows already on the phone.
 */
import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, font, radius, spacing } from '../theme';
import { CHROME_FONT_SCALE, haptic, T } from './index';
import { ChipRow, FilterChip, SearchBar } from './premium';
import type { FilterOption } from '../lib/listFilters';
import { Pressable, Text } from './selectable';

export type { FilterOption };

/** With more options than this the sheet gets its own search box (people, sheet tabs). */
const SEARCH_FROM = 12;

export function matchOptions(options: FilterOption[], text: string): FilterOption[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? options.filter((o) => words.every((w) => o.label.toLowerCase().includes(w))) : options;
}

export function FilterSelect({ label, value, onChange, options, allLabel }: {
  /** What it filters, e.g. "Person". The sheet's title. */
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly FilterOption[];
  /** The "no filter" choice, e.g. "Anyone". Leave out when one option must be picked (a sort). */
  allLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const insets = useSafeAreaInsets();
  const all: FilterOption[] = [...(allLabel ? [{ value: '', label: allLabel }] : []), ...options];
  const picked = options.find((o) => o.value === value);
  const on = allLabel ? !!value : false;
  const shown = matchOptions(all, text);
  const close = () => {
    setOpen(false);
    setText('');
  };

  return (
    <>
      <Pressable
        onPress={() => {
          haptic.light();
          setOpen(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${picked?.label ?? (value ? 'chosen' : allLabel ?? '')}. Tap to change`}
        hitSlop={4}
        style={[styles.pill, on && styles.pillOn]}
      >
        <Text style={[styles.pillText, on && { color: colors.onPrimary }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_FONT_SCALE}>
          {picked?.label ?? (value ? label : allLabel ?? label)}
        </Text>
        <Ionicons name="chevron-down" size={13} color={on ? colors.onPrimary : colors.ink2} />
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
        <Pressable style={styles.shade} onPress={close} accessibilityRole="button" accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <T kind="h2">{label}</T>
          {all.length > SEARCH_FROM ? <SearchBar value={text} onChange={setText} placeholder={`Search ${label.toLowerCase()}`} /> : null}
          <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }}>
            {shown.map((o) => {
              const sel = o.value === value;
              return (
                <Pressable
                  key={o.value || 'all'}
                  onPress={() => {
                    haptic.light();
                    onChange(o.value);
                    close();
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: sel }}
                  style={({ pressed }) => [styles.option, pressed && { opacity: 0.6 }]}
                >
                  <T kind={sel ? 'bodyBold' : 'body'} style={{ flex: 1 }}>{o.label}</T>
                  {o.count != null ? <T kind="small">{o.count}</T> : null}
                  {sel ? <Ionicons name="checkmark" size={20} color={colors.green} /> : null}
                </Pressable>
              );
            })}
            {shown.length ? null : <T kind="small" style={{ paddingVertical: spacing.md }}>Nothing matches.</T>}
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

/** A scrolling row of filters, ending in "Clear" when any of them is on. */
export function FilterRow({ children, active, onClear }: { children: React.ReactNode; active?: boolean; onClear?: () => void }) {
  return (
    <ChipRow>
      {active && onClear ? <FilterChip label="Clear" icon="close" on={false} onPress={onClear} /> : null}
      {children}
    </ChipRow>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: 230, minHeight: 36, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card,
  },
  pillOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  pillText: { fontFamily: font.bold, fontSize: 13, color: colors.ink2, flexShrink: 1 },
  shade: { flex: 1, backgroundColor: 'rgba(15,17,17,0.35)' },
  sheet: { maxHeight: '75%', backgroundColor: colors.card, paddingHorizontal: spacing.lg, paddingTop: spacing.lg, gap: spacing.md, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  option: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, borderBottomWidth: 1, borderBottomColor: colors.line },
});
