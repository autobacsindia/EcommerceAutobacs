/** One team's folders and lists (RV web's team space). Who may change them is the server's `canManage`. */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, errorMessage, taskToolsApi } from '../../src/api';
import type { Space, SpaceItem } from '../../src/api/taskTools';
import { FeatureScreen } from '../../src/featureFlags';
import { loaded } from '../../src/lib/queryState';
import { ColourPicker, colourOf } from '../../src/tasks/ColourPicker';
import { SPACE_ROOT, spaceKey, TASKS_ROOT } from '../../src/tasks/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Loading, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { FilterSelect } from '../../src/ui/FilterSelect';
import { Pressable } from '../../src/ui/selectable';
import { showToast } from '../../src/ui/toast';

/** What is open: a new folder / list, or one being changed (its copy from when it was opened). */
type Editing = { kind: 'folder' | 'list'; item?: SpaceItem; folderId: string | null };

function ItemForm({ space, e, onDone }: { space: Space; e: Editing; onDone: () => void }) {
  const qc = useQueryClient();
  const [rev, setRev] = useState(e.item?.rev ?? 0);
  const [name, setName] = useState(e.item?.name ?? '');
  const [colour, setColour] = useState(e.item?.colour ?? space.colours[0] ?? 'gray');
  const [folderId, setFolderId] = useState(e.item ? e.item.folderId : e.folderId);
  const [error, setError] = useState('');
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: SPACE_ROOT }), qc.invalidateQueries({ queryKey: TASKS_ROOT })]);
  const isList = e.kind === 'list';
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), colour, ...(isList ? { folderId } : {}) };
      return e.item ? taskToolsApi.editSpaceItem({ id: e.item.id, rev }, body) : taskToolsApi.addSpaceItem({ team: space.team, kind: e.kind, ...body, folderId: isList ? folderId : null });
    },
    meta: { haptic: true },
    onSuccess: async () => { showToast({ text: 'Saved' }); await refresh(); onDone(); },
    onError: async (x) => {
      setError(errorMessage(x));
      if (!(x instanceof ApiError) || x.status !== 409 || !e.item) return;
      // Keep what is typed; take the newest copy's revision so a second Save is a decision.
      const now = await taskToolsApi.space(space.team).catch(() => null);
      const next = now && [...now.folders, ...now.lists, ...now.folders.flatMap((f) => f.lists)].find((i) => i.id === e.item!.id);
      if (next) { setRev(next.rev); setError('Someone changed this just now. Check it and save again.'); }
    },
  });
  const remove = useMutation({
    mutationFn: () => taskToolsApi.deleteSpaceItem(e.item!.id),
    meta: { haptic: true },
    onSuccess: async (r) => { showToast({ text: r.tasksMoved ? `Deleted. ${r.tasksMoved} moved to Other tasks` : 'Deleted' }); await refresh(); onDone(); },
    onError: (x) => setError(errorMessage(x)),
  });
  const busy = save.isPending || remove.isPending;
  const inside = e.item && !isList ? space.folders.find((f) => f.id === e.item!.id)?.lists.length ?? 0 : 0;
  return (
    <Card style={{ gap: spacing.md, borderColor: colors.green }}>
      <T kind="h2">{`${e.item ? 'Edit' : 'New'} ${e.kind}`}</T>
      <Field label="Name" value={name} onChangeText={setName} maxLength={60} placeholder={isList ? 'e.g. Bosch orders' : 'e.g. Suppliers'} />
      <ColourPicker value={colour} onChange={setColour} names={space.colours} />
      {isList && space.folders.length ? <FilterSelect label="Folder" allLabel="No folder" value={folderId ?? ''} onChange={(v) => setFolderId(v || null)} options={space.folders.map((f) => ({ value: f.id, label: f.name }))} /> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" style={{ flex: 1 }} disabled={busy} onPress={onDone} />
        <Button label="Save" variant="primary" style={{ flex: 1 }} loading={save.isPending} disabled={busy || !name.trim()} onPress={() => save.mutate()} />
      </View>
      {e.item ? (
        <ConfirmButton label={`Delete this ${e.kind}`} variant="danger" disabled={busy} loading={remove.isPending} confirmLabel="Yes, delete it"
          question={`Delete "${e.item.name}"${inside ? ` and its ${inside === 1 ? 'list' : `${inside} lists`}` : ''}? No task is deleted: they move to "Other tasks".`} onConfirm={() => remove.mutate()} />
      ) : null}
    </Card>
  );
}

function ListsContent() {
  const { team } = useLocalSearchParams<{ team: string }>();
  const q = useQuery({ queryKey: spaceKey(team), queryFn: () => taskToolsApi.space(team), enabled: !!team });
  const [editing, setEditing] = useState<Editing | null>(null);
  const v = loaded(q);
  if (v.kind === 'loading') return <Screen><Loading /></Screen>;
  if (v.kind === 'failed') return <Screen><ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /></Screen>;
  const s = v.data;
  const line = (i: SpaceItem, inFolder = false) => (
    <Pressable key={i.id} disabled={!s.canManage} onPress={() => setEditing({ kind: i.kind, item: i, folderId: i.folderId })} accessibilityRole={s.canManage ? 'button' : undefined} accessibilityLabel={`${i.name}, ${i.open} open${s.canManage ? '. Edit' : ''}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingLeft: inFolder ? spacing.xl : 0 }}>
      <Ionicons name={i.kind === 'folder' ? 'folder' : 'list'} size={18} color={colourOf(i.colour)} />
      <T kind={i.kind === 'folder' ? 'bodyBold' : 'body'} style={{ flex: 1 }}>{i.name}</T>
      <T kind="caption">{`${i.open} open`}</T>
      {s.canManage ? <Ionicons name="create-outline" size={16} color={colors.muted} /> : null}
    </Pressable>
  );
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Stack.Screen options={{ title: `${s.teamLabel} lists` }} />
      {s.canManage && !editing ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="New list" icon="add" style={{ flex: 1 }} onPress={() => setEditing({ kind: 'list', folderId: null })} />
          <Button label="New folder" icon="folder-outline" style={{ flex: 1 }} onPress={() => setEditing({ kind: 'folder', folderId: null })} />
        </View>
      ) : null}
      {editing ? <ItemForm key={editing.item?.id ?? editing.kind} space={s} e={editing} onDone={() => setEditing(null)} /> : null}
      <Card style={{ gap: 2 }}>
        {s.folders.map((f) => <View key={f.id}>{line(f)}{f.lists.map((l) => line(l, true))}</View>)}
        {s.lists.map((l) => line(l))}
        <View style={{ flexDirection: 'row', minHeight: 44, alignItems: 'center' }}><T kind="small" style={{ flex: 1 }}>Other tasks</T><T kind="caption">{`${s.other} open`}</T></View>
      </Card>
      <T kind="caption">{`To see a list's tasks, choose it under "My team's tasks" in Tasks.${s.canManage ? '' : ' Your team head makes and changes lists.'}`}</T>
    </Screen>
  );
}

/** Feature switch "Tasks" (Developer head, staff panel → Feature switches). */
export default function Lists() {
  return <FeatureScreen feature="tasks" name="Tasks"><ListsContent /></FeatureScreen>;
}
