/**
 * The boxes a task has besides its date, priority and people: notes, start
 * date, tags, estimate, repeat, order, project and team list. Used when a task
 * is made and when it is edited, so both offer the same things. It only edits
 * a draft; the screen that owns the draft saves it.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, tasksApi, taskToolsApi } from '../api';
import type { Repeat } from '../api/tasks';
import { addTag, NOTES_MAX, repeatText, TAG_MAX, TAGS_MAX, type DetailsDraft } from '../lib/taskDetails';
import { colors, radius, spacing } from '../theme';
import { Button, Field, Segmented, T } from '../ui';
import { DateField } from '../ui/DateField';
import { FilterSelect } from '../ui/FilterSelect';
import { Pressable } from '../ui/selectable';
import { jobKey, orderPickKey, PROJECT_PICK_KEY, spaceKey } from './keys';

export function useDebounced<V>(v: V, ms = 300): V {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

/** Type a tag, press Add; tap one to take it off. */
export function TagsBox({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const [text, setText] = useState('');
  const add = () => { onChange(addTag(tags, text)); setText(''); };
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <Field label={`Tags (${tags.length} of ${TAGS_MAX})`} value={text} onChangeText={setText} maxLength={TAG_MAX + 6} autoCapitalize="none" placeholder="e.g. hilux" returnKeyType="done" onSubmitEditing={add} editable={tags.length < TAGS_MAX} />
        </View>
        <Button label="Add" disabled={!text.trim() || tags.length >= TAGS_MAX} onPress={add} />
      </View>
      {tags.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {tags.map((t) => (
            <Pressable key={t} onPress={() => onChange(tags.filter((x) => x !== t))} accessibilityRole="button" accessibilityLabel={`Remove the tag ${t}`} hitSlop={4}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.bg, borderRadius: radius.pill, paddingHorizontal: 10, minHeight: 32 }}>
              <T kind="small">{t}</T><Ionicons name="close" size={13} color={colors.muted} />
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function RepeatBox({ value, onChange }: { value: Repeat | null; onChange: (r: Repeat | null) => void }) {
  const set = (p: Partial<Repeat>) => onChange({ ...(value ?? { unit: 'week', every: 1 }), ...p });
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">{`Repeats: ${value && value.every ? repeatText(value) : 'Never'}`}</T>
      <Segmented value={value?.unit ?? 'never'} onChange={(u) => (u === 'never' ? onChange(null) : set({ unit: u, day: null }))}
        options={[{ value: 'never', label: 'Never' }, { value: 'day', label: 'Days' }, { value: 'week', label: 'Weeks' }, { value: 'month', label: 'Months' }]} />
      {value ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1 }}><Field label={`Every how many ${value.unit}s`} keyboardType="number-pad" maxLength={2} value={value.every ? String(value.every) : ''} onChangeText={(v) => set({ every: Number(v.replace(/\D/g, '')) })} /></View>
          {value.unit === 'month' ? <View style={{ flex: 1 }}><Field label="On day (1 to 31)" keyboardType="number-pad" maxLength={2} value={value.day ? String(value.day) : ''} onChangeText={(v) => { const n = Number(v.replace(/\D/g, '')); set({ day: n ? Math.min(31, n) : null }); }} /></View> : null}
        </View>
      ) : null}
      {value ? <T kind="caption">The next one is made when this one is done. It needs a due date.</T> : null}
    </View>
  );
}

function OrderBox({ value, onChange }: { value: DetailsDraft['order']; onChange: (o: DetailsDraft['order']) => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const found = useQuery({ queryKey: orderPickKey(q), queryFn: () => taskToolsApi.findOrders(q), enabled: q.length >= 2, staleTime: 30_000 });
  if (value) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><T kind="label">Order</T><T>{value.code}</T></View>
        <Button label="Unlink" onPress={() => onChange(null)} />
      </View>
    );
  }
  return (
    <View style={{ gap: 6 }}>
      <Field label="Order (optional)" value={text} onChangeText={setText} autoCapitalize="characters" placeholder="Order number or customer" />
      {q.length >= 2 ? found.data ? found.data.length ? found.data.slice(0, 6).map((o) => (
        <Pressable key={o.id} onPress={() => { onChange({ id: o.id, code: o.code }); setText(''); }} accessibilityRole="button" accessibilityLabel={`Link order ${o.code}`} style={{ minHeight: 44, justifyContent: 'center' }}>
          <T kind="bodyBold">{o.code}</T>{o.customer ? <T kind="caption">{o.customer}</T> : null}
        </Pressable>
      )) : <T kind="small">No order matches.</T> : <T kind="small">{found.error ? errorMessage(found.error) : 'Looking…'}</T> : null}
    </View>
  );
}

function PlaceBox({ d, onChange, team }: { d: DetailsDraft; onChange: (d: DetailsDraft) => void; team: string | null }) {
  const projects = useQuery({ queryKey: PROJECT_PICK_KEY, queryFn: () => taskToolsApi.projectPick(), staleTime: 60_000 });
  const project = useQuery({ queryKey: jobKey(d.projectId ?? ''), queryFn: () => tasksApi.job(d.projectId!), enabled: !!d.projectId, staleTime: 60_000, retry: 0 });
  const space = useQuery({ queryKey: spaceKey(team ?? ''), queryFn: () => taskToolsApi.space(team!), enabled: !!team, staleTime: 60_000, retry: 0 });
  const lists = space.data ? [...space.data.folders.flatMap((f) => f.lists.map((l) => ({ value: l.id, label: `${f.name}: ${l.name}` }))), ...space.data.lists.map((l) => ({ value: l.id, label: l.name }))] : [];
  const pLists = project.data?.lists ?? [];
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">Where it belongs</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <FilterSelect label="Project" allLabel="No project" value={d.projectId ?? ''} options={(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))} onChange={(v) => onChange({ ...d, projectId: v || null, projectListId: null })} />
        {d.projectId && pLists.length ? <FilterSelect label="Project list" allLabel="No list in the project" value={d.projectListId ?? ''} options={pLists.map((l) => ({ value: l.id, label: l.name }))} onChange={(v) => onChange({ ...d, projectListId: v || null })} /> : null}
        {lists.length ? <FilterSelect label="Team list" allLabel="No team list" value={d.listId ?? ''} options={lists} onChange={(v) => onChange({ ...d, listId: v || null })} /> : null}
      </View>
      {projects.error && !projects.data ? <T kind="small">{errorMessage(projects.error)}</T> : null}
    </View>
  );
}

export function DetailsFields({ d, onChange, dueOn, personal, canRepeat, listTeam, withTitle }: {
  d: DetailsDraft;
  onChange: (d: DetailsDraft) => void;
  dueOn: string | null;
  /** A private task stays out of projects and team lists. */
  personal: boolean;
  /** Never on a sub-task. */
  canRepeat: boolean;
  /** Offer this team's lists; null = none. */
  listTeam: string | null;
  withTitle?: boolean;
}) {
  const set = (p: Partial<DetailsDraft>) => onChange({ ...d, ...p });
  return (
    <View style={{ gap: spacing.md }}>
      {withTitle ? <Field label="Title" value={d.title} onChangeText={(title) => set({ title })} maxLength={200} multiline /> : null}
      {d.notes === null ? (
        <T kind="small">These notes have formatting the phone would lose. Edit them on RV web.</T>
      ) : (
        <Field label="Notes" value={d.notes} onChangeText={(notes) => set({ notes })} maxLength={NOTES_MAX} multiline placeholder="What needs doing, links, sizes" />
      )}
      <DateField label="Start date (optional)" value={d.startOn} onChange={(startOn) => set({ startOn })} max={dueOn ?? undefined} />
      {d.startOn ? <Button label="No start date" variant="ghost" onPress={() => set({ startOn: '' })} /> : null}
      <Field label="Time estimate (optional)" value={d.estimate} onChangeText={(estimate) => set({ estimate })} placeholder="e.g. 45, 2h or 1h 30m" autoCapitalize="none" maxLength={12} />
      <TagsBox tags={d.tags} onChange={(tags) => set({ tags })} />
      {canRepeat ? <RepeatBox value={d.repeat} onChange={(repeat) => set({ repeat })} /> : null}
      <OrderBox value={d.order} onChange={(order) => set({ order })} />
      {personal ? null : <PlaceBox d={d} onChange={onChange} team={listTeam} />}
    </View>
  );
}
