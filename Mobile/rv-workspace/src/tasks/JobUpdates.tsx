/**
 * A job's updates: words, photos, videos and files. Post words on their own or
 * with files; edit or delete your own (the server's `canEdit` / `canDelete`),
 * see earlier versions, and show one person's only.
 */
import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage, tasksApi, type Frame } from '../api';
import type { JobUpdate } from '../api/tasks';
import { formatWhen } from '../lib/dates';
import { newClientId } from '../lib/device';
import { loaded } from '../lib/queryState';
import { notesForEditing, richTextToPlain, textForSaving } from '../lib/richText';
import { COMMENT_FILES_MAX, storedName } from '../lib/taskFiles';
import { photoNote, type PhotoStage } from '../lib/tasks';
import { colors, font, spacing } from '../theme';
import { Button, Card, ErrorState, Li, Loading, Segmented, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { FilterRow, FilterSelect } from '../ui/FilterSelect';
import { SearchBar } from '../ui/premium';
import { useDebounced } from './DetailsFields';
import { jobUpdatesKey, updateAuthorsKey } from './keys';
import { FileList, PickedList, PickTaskFiles } from './TaskFiles';

const input = { minHeight: 48, fontFamily: font.regular, fontSize: 15, color: colors.ink, paddingVertical: 6, textAlignVertical: 'top' } as const;

function Composer({ jobId }: { jobId: string }) {
  const qc = useQueryClient();
  const [stage, setStage] = useState<PhotoStage>('note');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<Frame[]>([]);
  const [error, setError] = useState('');
  // One id per update being written: a retry after a lost reply is the same update.
  const clientId = useRef(newClientId());
  const send = useMutation({
    mutationFn: () => tasksApi.addJobUpdate(jobId, { text: photoNote(stage, note), clientId: clientId.current, files }),
    meta: { haptic: true },
    onSuccess: async () => {
      setFiles([]); setNote(''); setError('');
      clientId.current = newClientId();
      await Promise.all([qc.invalidateQueries({ queryKey: jobUpdatesKey(jobId) }), qc.invalidateQueries({ queryKey: updateAuthorsKey(jobId) })]);
    },
    onError: (e) => setError(errorMessage(e)),
  });
  // Before / During / After label a photo, so they need one.
  const ready = stage === 'note' ? !!note.trim() || files.length > 0 : files.length > 0;
  return (
    <Card style={{ gap: spacing.sm }}>
      <Segmented value={stage} onChange={setStage} options={[{ value: 'note', label: 'Update' }, { value: 'before', label: 'Before' }, { value: 'progress', label: 'During' }, { value: 'after', label: 'After' }]} />
      <TextInput value={note} onChangeText={setNote} editable={!send.isPending} multiline maxLength={20000} placeholder={stage === 'note' ? 'What was done, what is next' : 'Note for the photo (optional)'} placeholderTextColor={colors.muted} style={input} accessibilityLabel="Job update" />
      <PickedList files={files} onChange={setFiles} disabled={send.isPending} />
      <PickTaskFiles files={files} onChange={setFiles} max={COMMENT_FILES_MAX} disabled={send.isPending} />
      {!ready && stage !== 'note' ? <T kind="caption">Add the photo to post it.</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <Button label="Post" variant="primary" disabled={!ready} loading={send.isPending} onPress={() => send.mutate()} />
    </Card>
  );
}

function EditUpdate({ jobId, u, onDone }: { jobId: string; u: JobUpdate; onDone: () => void }) {
  const qc = useQueryClient();
  const [saved] = useState(u);
  const start = notesForEditing(saved.text);
  const [text, setText] = useState(start.text);
  const [keep, setKeep] = useState(saved.files);
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => tasksApi.editJobUpdate(jobId, saved, { text: start.editable ? textForSaving(saved.text, text) : saved.text, keep: keep.map((f) => storedName(f.url)) }),
    meta: { haptic: true },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: jobUpdatesKey(jobId) }); onDone(); },
    onError: (e) => {
      setError(e instanceof ApiError && e.status === 409 ? 'Someone changed this update just now. Copy your words, close this and edit it again.' : errorMessage(e));
      if (e instanceof ApiError && e.status === 409) void qc.invalidateQueries({ queryKey: jobUpdatesKey(jobId) });
    },
  });
  const same = text === start.text && keep.length === saved.files.length;
  const empty = !(start.editable ? text.trim() : saved.text) && !keep.length;
  return (
    <View style={{ gap: spacing.sm }}>
      {start.editable ? <TextInput value={text} onChangeText={setText} multiline maxLength={20000} style={input} accessibilityLabel="Edit the update" /> : <T kind="small">These words have formatting the phone would lose. Edit them on RV web.</T>}
      <FileList files={keep} onRemove={(f) => () => setKeep(keep.filter((x) => x.url !== f.url))} busy={save.isPending} />
      {keep.length < saved.files.length ? <T kind="caption">Files you take off are removed for good when you save.</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" disabled={save.isPending} onPress={onDone} style={{ flex: 1 }} />
        <Button label="Save" variant="primary" loading={save.isPending} disabled={same || empty} onPress={() => save.mutate()} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

function Versions({ jobId, u }: { jobId: string; u: JobUpdate }) {
  const q = useQuery({ queryKey: [...jobUpdatesKey(jobId), 'history', u.id, u.rev ?? 0], queryFn: () => tasksApi.jobUpdateHistory(jobId, u.id) });
  const v = loaded(q);
  if (v.kind !== 'ready') return <T kind="small">{v.kind === 'failed' ? errorMessage(v.error) : 'Loading earlier versions…'}</T>;
  if (!v.data.length) return <T kind="small">No earlier versions.</T>;
  return (
    <View style={{ gap: 8, borderLeftWidth: 2, borderLeftColor: colors.line, paddingLeft: 10 }}>
      {v.data.map((h, i) => (
        <View key={`${h.at}-${i}`}>
          <T kind="caption">{`Before ${h.by ? `${h.by}'s` : 'an'} edit on ${formatWhen(h.at)}`}</T>
          <T kind="small">{richTextToPlain(h.text) || '(no words)'}</T>
          {h.files.length ? <T kind="caption">{`Files: ${h.files.join(', ')}`}</T> : null}
        </View>
      ))}
    </View>
  );
}

function OneUpdate({ jobId, u, live, last }: { jobId: string; u: JobUpdate; live: boolean; last: boolean }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<'' | 'edit' | 'versions'>('');
  const remove = useMutation({
    mutationFn: () => tasksApi.deleteJobUpdate(jobId, u.id),
    meta: { haptic: true },
    onSuccess: () => qc.invalidateQueries({ queryKey: jobUpdatesKey(jobId) }),
  });
  return (
    <Li last={last}>
      <View style={{ flex: 1, gap: 6 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <T kind="label" style={{ flexShrink: 1 }}>{u.by || 'Someone'}</T>
          <T kind="caption">{`${u.at ? formatWhen(u.at) : ''}${u.edited ? ' · edited' : ''}`}</T>
        </View>
        {mode === 'edit' ? <EditUpdate jobId={jobId} u={u} onDone={() => setMode('')} /> : (
          <>
            {u.text ? <T>{richTextToPlain(u.text)}</T> : null}
            <FileList files={u.files} />
          </>
        )}
        {mode === 'versions' ? <Versions jobId={jobId} u={u} /> : null}
        {mode !== 'edit' && (u.canEdit || u.canDelete) ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {live && u.canEdit ? <Button label="Edit" onPress={() => setMode('edit')} disabled={remove.isPending} /> : null}
            {u.canEdit && u.edited ? <Button label={mode === 'versions' ? 'Hide versions' : 'Earlier versions'} variant="ghost" onPress={() => setMode(mode === 'versions' ? '' : 'versions')} /> : null}
            {live && u.canDelete ? <ConfirmButton label="Delete" variant="danger" question="Delete this update? Its photos and files are removed for good." confirmLabel="Yes, delete" loading={remove.isPending} onConfirm={() => remove.mutate()} /> : null}
          </View>
        ) : null}
        {remove.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(remove.error)}</T> : null}
      </View>
    </Li>
  );
}

export function JobUpdates({ jobId, live }: { jobId: string; live: boolean }) {
  const [author, setAuthor] = useState('');
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const filter = { ...(author ? { author } : {}), ...(term ? { q: term } : {}) };
  const authors = useQuery({ queryKey: updateAuthorsKey(jobId), queryFn: () => tasksApi.jobUpdateAuthors(jobId), staleTime: 60_000, retry: 0 });
  const q = useInfiniteQuery({
    queryKey: [...jobUpdatesKey(jobId), filter],
    queryFn: ({ pageParam }) => tasksApi.jobUpdates(jobId, pageParam, filter),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  const v = loaded(q);
  const rows = v.kind === 'ready' ? v.data.pages.flatMap((p) => p.updates).filter((u) => !u.deleted) : [];
  const filtered = !!author || !!term;
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="h2">Photos and updates</T>
      {live ? <Composer jobId={jobId} /> : null}
      <SearchBar value={search} onChange={setSearch} placeholder="Search the updates" />
      {(authors.data?.length ?? 0) > 1 ? (
        <FilterRow active={!!author} onClear={() => setAuthor('')}>
          <FilterSelect label="Posted by" allLabel="Anyone" value={author} onChange={setAuthor} options={(authors.data ?? []).flatMap((a) => (a.id ? [{ value: a.id, label: a.name }] : []))} />
        </FilterRow>
      ) : null}
      {v.kind === 'loading' ? <Loading /> : v.kind === 'failed' ? <ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /> : rows.length || q.hasNextPage ? (
        <Card style={{ paddingVertical: 4 }}>
          {rows.map((u, i) => <OneUpdate key={u.id} jobId={jobId} u={u} live={live} last={i === rows.length - 1 && !q.hasNextPage} />)}
          {q.hasNextPage ? <Button label="Older updates" variant="ghost" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} /> : null}
        </Card>
      ) : (
        <T kind="small">{filtered ? 'No updates match.' : 'No updates yet.'}</T>
      )}
    </View>
  );
}
