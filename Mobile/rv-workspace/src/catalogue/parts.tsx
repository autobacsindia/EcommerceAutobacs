/**
 * Pieces the catalogue and content forms share: a switch row, the SEO box
 * (RV web SeoPanel's fields), a searchable pick-list, one picture, the
 * product gallery, and the "this part is on RV web" note.
 */
import { useMemo, useState } from 'react';
import { Image, Switch, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { choosePhotos, PICK_FAILED } from '../files/pick';
import type { PickedFile } from '../lib/attachments';
import { SEO_CAPS, type GalleryItem, type SeoDraft } from '../lib/catalogueForms';
import { colors, radius, spacing } from '../theme';
import { Button, Card, Chip, Field, T } from '../ui';
import { Section } from '../ui/kit';
import { Pressable } from '../ui/selectable';

export function Toggle({ label, hint, value, onChange, disabled }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
      <View style={{ flex: 1 }}>
        <T kind="body">{label}</T>
        {hint ? <T kind="caption">{hint}</T> : null}
      </View>
      <Switch value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: colors.green }} accessibilityLabel={label} />
    </View>
  );
}

/** "Open on RV web" — what stays on the website, and why. */
export function WebOnly({ title = 'On RV web', children }: { title?: string; children: string }) {
  return (
    <Card style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Ionicons name="desktop-outline" size={16} color={colors.info} />
        <T kind="bodyBold">{title}</T>
      </View>
      <T kind="small">{children}</T>
    </Card>
  );
}

/**
 * RV web's SEO panel: title, description, focus keyword, canonical, share
 * picture, and "hide from Google". Starts closed; when nothing here is changed
 * the saved SEO is not sent at all and stays exactly as it is.
 */
export function SeoFields({ value, onChange, edited, error, defaults, defaultOpen = false }: {
  defaultOpen?: boolean;
  value: SeoDraft;
  onChange: (next: SeoDraft) => void;
  edited: boolean;
  error?: string;
  defaults?: { title?: string; description?: string };
}) {
  const [open, setOpen] = useState(defaultOpen);
  const set = (patch: Partial<SeoDraft>) => onChange({ ...value, ...patch });
  const count = (s: string, cap: number) => `${s.trim().length}/${cap}`;
  return (
    <Section title="Search engines (SEO)" right={<Button label={open ? 'Hide' : 'Show'} variant="ghost" onPress={() => setOpen(!open)} />}>
      <T kind="caption">
        {edited ? 'Changed — all of these are saved together.' : 'Leave a box empty to use the page’s own default. Not changed here = left exactly as saved.'}
      </T>
      {open ? (
        <View style={{ gap: spacing.md }}>
          <Field label={`Title (${count(value.metaTitle, SEO_CAPS.metaTitle)})`} placeholder={defaults?.title ?? 'Default: the name'} value={value.metaTitle} onChangeText={(metaTitle) => set({ metaTitle })} />
          <Field label={`Description (${count(value.metaDescription, SEO_CAPS.metaDescription)})`} placeholder={defaults?.description ?? 'Default: the short description'} value={value.metaDescription} onChangeText={(metaDescription) => set({ metaDescription })} multiline />
          <Field label="Focus keyword (internal note, never shown)" value={value.focusKeyword} onChangeText={(focusKeyword) => set({ focusKeyword })} />
          <Field label="Canonical address" placeholder="/products/…" value={value.canonical} onChangeText={(canonical) => set({ canonical })} autoCapitalize="none" autoCorrect={false} />
          <Field label="Share picture address" placeholder="https://…" value={value.ogImage} onChangeText={(ogImage) => set({ ogImage })} autoCapitalize="none" autoCorrect={false} />
          <Toggle label="Hide from Google (noindex)" hint="Also drops the page from the sitemap." value={value.noindex} onChange={(noindex) => set({ noindex })} />
        </View>
      ) : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </Section>
  );
}

export type Option = { id: string; label: string; hint?: string };

/**
 * A searchable list to pick from. `single` picks one (or none, when `allowNone`).
 * Only the first matches are drawn, so long lists stay quick on a phone.
 */
export function PickList({ options, selected, onChange, single, allowNone, placeholder, error, limit = 25, onSearch }: {
  options: Option[];
  /** Told what is typed, for a list that also asks the server (VehiclePicker). */
  onSearch?: (text: string) => void;
  selected: string[];
  onChange: (ids: string[]) => void;
  single?: boolean;
  allowNone?: boolean;
  placeholder: string;
  error?: string;
  limit?: number;
}) {
  const [q, setQ] = useState('');
  const byId = useMemo(() => new Map(options.map((o) => [o.id, o])), [options]);
  const term = q.trim().toLowerCase();
  const matches = useMemo(
    () => options.filter((o) => !term || `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(term)).slice(0, limit),
    [options, term, limit],
  );
  const toggle = (id: string) => {
    if (single) { onChange(selected[0] === id && allowNone ? [] : [id]); return; }
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };
  return (
    <View style={{ gap: spacing.sm }}>
      {selected.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {selected.map((id) => (
            <Pressable key={id} onPress={() => (single && !allowNone ? undefined : toggle(id))} accessibilityRole="button" accessibilityLabel={`Remove ${byId.get(id)?.label ?? id}`}>
              <Chip label={`${byId.get(id)?.label ?? 'Not in the list (kept)'}${single && !allowNone ? '' : ' · remove'}`} tone="ok" />
            </Pressable>
          ))}
        </View>
      ) : <T kind="caption">None picked.</T>}
      <Field label="Find" placeholder={placeholder} value={q} onChangeText={(t) => { setQ(t); onSearch?.(t); }} autoCorrect={false} />
      <View style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm }}>
        {matches.map((o, i) => {
          const on = selected.includes(o.id);
          return (
            <Pressable
              key={o.id}
              onPress={() => toggle(o.id)}
              accessibilityRole={single ? 'radio' : 'checkbox'}
              accessibilityState={{ checked: on }}
              style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }, pressed && { backgroundColor: colors.bg }]}
            >
              <Ionicons name={on ? (single ? 'radio-button-on' : 'checkbox') : (single ? 'radio-button-off' : 'square-outline')} size={20} color={on ? colors.green : colors.muted} />
              <View style={{ flex: 1 }}>
                <T kind="body">{o.label}</T>
                {o.hint ? <T kind="caption">{o.hint}</T> : null}
              </View>
            </Pressable>
          );
        })}
        {!matches.length ? <T kind="small" style={{ padding: spacing.sm }}>Nothing matches “{q.trim()}”.</T> : null}
      </View>
      {options.length > matches.length && !term ? <T kind="caption">Showing {matches.length} of {options.length}. Type to find the rest.</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </View>
  );
}

/** One picture for a brand logo / category / vehicle: the saved one, or the one just chosen (sent with the save). */
export function OnePicture({ savedUrl, picked, onPick, disabled, label }: {
  savedUrl?: string | null;
  picked: PickedFile | null;
  onPick: (f: PickedFile | null) => void;
  disabled?: boolean;
  label: string;
}) {
  const [err, setErr] = useState('');
  const uri = picked?.uri ?? savedUrl ?? '';
  const choose = async () => {
    setErr('');
    try {
      const files = await choosePhotos(1);
      if (files[0]) onPick(files[0]);
    } catch { setErr(PICK_FAILED); }
  };
  return (
    <View style={{ gap: spacing.sm }}>
      {uri ? <Image source={{ uri }} style={{ width: 120, height: 120, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="contain" accessibilityLabel={label} /> : <T kind="caption">No picture yet.</T>}
      {picked ? <T kind="caption">New picture — it is uploaded when you save.</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
        <Button label={uri ? 'Replace picture' : 'Choose picture'} icon="images-outline" disabled={disabled} onPress={() => void choose()} />
        {picked ? <Button label="Undo" disabled={disabled} onPress={() => onPick(null)} /> : null}
      </View>
      {err ? <T kind="small" style={{ color: colors.bad }}>{err}</T> : null}
    </View>
  );
}

/**
 * The product gallery: add, remove, move, and pick the main picture. New
 * pictures go straight to storage when chosen (like RV web's direct upload);
 * only their references are saved with the product. A model's own photo
 * (set on the model itself) can be moved here but not removed.
 */
export function GalleryEditor({ items, primaryKey, onChange, disabled, error }: {
  items: GalleryItem[];
  primaryKey: string | null;
  onChange: (items: GalleryItem[], primaryKey: string | null) => void;
  disabled?: boolean;
  error?: string;
}) {
  const [err, setErr] = useState('');
  const primary = primaryKey && items.some((i) => i.key === primaryKey) ? primaryKey : items[0]?.key ?? null;
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next, primary);
  };
  const remove = (key: string) => {
    const next = items.filter((x) => x.key !== key);
    onChange(next, primary === key ? next[0]?.key ?? null : primary);
  };
  const add = async () => {
    setErr('');
    let files: PickedFile[];
    try { files = await choosePhotos(8); } catch { setErr(PICK_FAILED); return; }
    if (!files.length) return;
    const stamp = Date.now();
    const added: GalleryItem[] = files.map((file, n) => ({ key: `local:${stamp}:${n}`, url: file.uri, isNew: true, variantOwned: false, file }));
    onChange([...items, ...added], primary ?? added[0].key);
  };
  return (
    <View style={{ gap: spacing.sm }}>
      {items.map((it, i) => (
        <View key={it.key} style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
          <Image source={{ uri: it.url }} style={{ width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="cover" accessibilityLabel={`Picture ${i + 1}`} />
          <View style={{ flex: 1, gap: 4 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              {it.key === primary ? <Chip label="Main picture" tone="ok" /> : null}
              {it.isNew ? <Chip label="New" tone="info" /> : null}
              {it.variantOwned ? <Chip label="Model photo" tone="grey" /> : null}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              <IconBtn icon="arrow-up" label="Move up" disabled={disabled || i === 0} onPress={() => move(i, -1)} />
              <IconBtn icon="arrow-down" label="Move down" disabled={disabled || i === items.length - 1} onPress={() => move(i, 1)} />
              {it.key !== primary ? <IconBtn icon="star-outline" label="Make main picture" disabled={disabled} onPress={() => onChange(items, it.key)} /> : null}
              {!it.variantOwned ? <IconBtn icon="trash-outline" label="Remove picture" disabled={disabled} onPress={() => remove(it.key)} /> : null}
            </View>
          </View>
        </View>
      ))}
      {!items.length ? <T kind="caption">No pictures.</T> : null}
      <Button label="Add pictures" icon="images-outline" disabled={disabled} onPress={() => void add()} />
      <T kind="caption">New pictures upload when you save. Removed ones are deleted from storage only after the save goes through.</T>
      {err ? <T kind="small" style={{ color: colors.bad }}>{err}</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </View>
  );
}

function IconBtn({ icon, label, onPress, disabled }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [{ padding: 8, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line }, disabled && { opacity: 0.35 }, pressed && { backgroundColor: colors.bg }]}
    >
      <Ionicons name={icon} size={18} color={colors.ink} />
    </Pressable>
  );
}
