/**
 * Pieces shared by the stock card and the scan sessions: the godown chooser and
 * the serial-number list a serial-tracked product's moves need.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import type { Godown, SerialUnit } from '../api/types';
import { addSerial, addSerials, MAIN, openGodowns } from './godowns';
import { godownsKey } from './listingCache';
import { SerialScanner } from './SerialScanner';
import { colors, radius, spacing, themed } from '../theme';
import { Chips, Field, T } from '../ui';
import { Pressable } from '../ui/selectable';

export const useGodowns = () => useQuery({ queryKey: godownsKey, queryFn: () => api.listGodowns(), staleTime: 60_000 });

/** True when the supplier has more than the main godown (so the choice matters). */
export const hasGodowns = (all: Godown[] | undefined) => openGodowns(all).length > 1;

/** Chips of open godowns (plus `include` ids, e.g. a closed one still holding stock). Hidden with one godown. */
export function GodownChips({ label, value, onChange, include = [], exclude }: {
  label: string; value: string; onChange: (id: string) => void; include?: string[]; exclude?: string;
}) {
  const godowns = useGodowns();
  const all = godowns.data ?? [];
  if (!hasGodowns(all)) return null;
  const options = all.filter((g) => (g.active || include.includes(g.id)) && g.id !== exclude).map((g) => ({ value: g.id, label: g.name }));
  return (
    <View style={{ gap: 4 }}>
      <T kind="label">{label}</T>
      <Chips scroll options={options} value={value || MAIN} onChange={onChange} />
    </View>
  );
}

/**
 * Build a list of serial numbers: type or scan one and press Enter (a pasted
 * column also works), or tap one from `pick` (what is in stock here).
 */
export function SerialList({ value, onChange, label, hint, pick = [] }: {
  value: string[]; onChange: (next: string[]) => void; label: string; hint?: string; pick?: SerialUnit[];
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const add = (raw: string) => {
    const r = /[\n,;\t]/.test(raw) ? (() => { const m = addSerials(value, raw); return { list: m.list, error: m.errors[0] ?? '' }; })() : addSerial(value, raw);
    onChange(r.list);
    setError(r.error);
    if (!r.error) setText('');
  };
  const chosen = new Set(value.map((v) => v.toUpperCase()));
  const offer = pick.filter((p) => !chosen.has(p.serial.toUpperCase())).slice(0, 30);
  return (
    <View style={{ gap: spacing.xs }}>
      <Field label={label} hint={hint} value={text} onChangeText={setText} autoCapitalize="characters" autoCorrect={false}
        placeholder="Type or scan, then press Enter" returnKeyType="done" blurOnSubmit={false}
        onSubmitEditing={() => add(text)} error={error || undefined} containerStyle={{ marginBottom: 0 }} />
      {text.trim() ? <Pressable onPress={() => add(text)} accessibilityRole="button"><T kind="caption" style={{ color: colors.green }}>Add “{text.trim()}”</T></Pressable> : null}
      <SerialScanner value={value} onChange={onChange} />
      {value.length ? (
        <View style={styles.wrap}>
          {value.map((s) => (
            <Pressable key={s} style={styles.chip} accessibilityRole="button" accessibilityLabel={`Remove ${s}`} onPress={() => onChange(value.filter((x) => x !== s))}>
              <T kind="caption" style={{ color: colors.ink }}>{s}</T>
              <Ionicons name="close" size={14} color={colors.muted} />
            </Pressable>
          ))}
        </View>
      ) : null}
      <T kind="caption">{value.length} serial number{value.length === 1 ? '' : 's'}</T>
      {offer.length ? (
        <View style={{ gap: 4 }}>
          <T kind="caption">In stock here — tap to add</T>
          <View style={styles.wrap}>
            {offer.map((p) => (
              <Pressable key={p.id} style={[styles.chip, styles.offer]} accessibilityRole="button" accessibilityLabel={`Add ${p.serial}`} onPress={() => onChange([...value, p.serial])}>
                <Ionicons name="add" size={14} color={colors.green} />
                <T kind="caption" style={{ color: colors.green }}>{p.serial}</T>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = themed(() => ({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  offer: { borderStyle: 'dashed', borderColor: colors.green },
}));
