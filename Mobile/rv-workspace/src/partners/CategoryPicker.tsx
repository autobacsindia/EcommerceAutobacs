/**
 * Pick one website category (GET /categories — the same list RV web's
 * "Category" box shows). Type to narrow; the chosen one is shown on top.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, partnersApi, type WebsiteCategory } from '../api';
import { PARTNERS_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';

const SHOWN = 8;

export function useWebsiteCategories() {
  return useQuery({ queryKey: [...PARTNERS_KEY, 'categories'], queryFn: () => partnersApi.categories(), staleTime: 10 * 60_000 });
}

export function CategoryPicker({ value, onChange, exclude, disabled, label = 'Category' }: {
  value: string; onChange: (id: string) => void;
  /** Categories that cannot be picked here (they already have a rule). */
  exclude?: Set<string | null>;
  disabled?: boolean; label?: string;
}) {
  const cats = useWebsiteCategories();
  const [q, setQ] = useState('');
  const all: WebsiteCategory[] = (cats.data ?? []).filter((c) => !exclude?.has(c.id));
  const chosen = all.find((c) => c.id === value);
  const term = q.trim().toLowerCase();
  const found = all.filter((c) => c.id !== value && (!term || c.name.toLowerCase().includes(term)));
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">{label}</T>
      {chosen ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }}>{chosen.name}</T>
          <Button label="Change" variant="ghost" disabled={disabled} onPress={() => onChange('')} />
        </View>
      ) : (
        <>
          <Field label="Search categories" value={q} onChangeText={setQ} editable={!disabled} autoCorrect={false} />
          {cats.isPending ? <T kind="caption">Loading categories…</T> : null}
          {cats.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(cats.error)}</T> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {found.slice(0, SHOWN).map((c) => <Button key={c.id} label={c.name} disabled={disabled} onPress={() => { onChange(c.id); setQ(''); }} />)}
          </View>
          {found.length > SHOWN ? <T kind="caption">{found.length - SHOWN} more — type to narrow.</T> : null}
          {cats.data && !found.length ? <T kind="caption">No category matches.</T> : null}
        </>
      )}
    </View>
  );
}
