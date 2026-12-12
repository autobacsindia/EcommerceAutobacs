'use client';

/**
 * A project's Updates: what happened on the job, in words, photos and videos,
 * newest first ("Bumper fitted — see the video"). Anyone who sees the project
 * reads and posts. The poster, or someone who runs the project (its owner, a
 * head of its team, the admin), edits and deletes — the server decides and
 * says so with `canEdit` / `canDelete` (services/staffProjectUpdateService.js).
 *
 * Files go straight from the browser to private storage (media.tsx
 * uploadDirect), and the post carries only their keys: the website's proxy
 * refuses a request body over ~4.5 MB, which two phone clips used to hit.
 *
 * Posting carries a client id, so a double-tap or a retry saves one update.
 * An edit sends the `rev` it started from, so two people editing at once
 * cannot silently overwrite each other.
 */
import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  Copy, History, Megaphone, Paperclip, Pencil, Search, Send, Trash2, X,
} from 'lucide-react';
import apiClient from '@/lib/api-client';
import { usePasteFiles } from '@/hooks/usePasteFiles';
import RichText from '@/components/ui/RichText';
import RichTextBox from '@/components/ui/RichTextBox';
import { isRichTextEmpty, richTextToPlain } from '@/lib/richText';
import { taskKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage } from '@/components/staff/sales/types';
import { Avatar } from './ui';
import {
  DIRECT_VIDEO_MAX_BYTES, FileChip, MediaFiles, kindOf, pickFiles, uploadDirect,
} from './media';
import {
  LONG_TEXT_MAX, NO_UPDATE_FILTERS, PROJECT_UPDATE_FILES_MAX, TASK_FILE_ACCEPT, newClientId,
  type Project, type ProjectUpdate, type ProjectUpdateAuthor, type ProjectUpdateFilters,
  type ProjectUpdatePage, type ProjectUpdateVersion,
} from './types';
import { DateField } from '@/components/ui/DateField';

const updatesPath = (id: string) => `/staff/tasks/projects/${encodeURIComponent(id)}/updates`;
const DIRECT = { videoMax: DIRECT_VIDEO_MAX_BYTES, noTotal: true } as const;

/** The toolbar's choices as a query string (only what is set). */
export function filtersQuery(f: ProjectUpdateFilters, cursor = ''): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set('q', f.q.trim());
  if (f.author) p.set('author', f.author);
  if (f.media) p.set('media', '1');
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  if (f.sort === 'oldest') p.set('sort', 'oldest');
  if (cursor) p.set('cursor', cursor);
  const s = p.toString();
  return s ? `?${s}` : '';
}

const isFiltered = (f: ProjectUpdateFilters) => !!(f.q.trim() || f.author || f.media || f.from || f.to);

/** Files picked for a post or an edit, with the shared checks. */
function useFilePicker(room: number, setError: (m: string) => void) {
  const [files, setFiles] = useState<File[]>([]);
  const attach = (incoming: File[]) => {
    const picked = pickFiles(incoming, room - files.length, setError, 0, DIRECT);
    if (picked.length) setFiles((all) => [...all, ...picked]);
  };
  return { files, setFiles, attach };
}

function PickedFiles({ files, onRemove }: { files: File[]; onRemove: (i: number) => void }) {
  if (!files.length) return null;
  return (
    <ul className="mb-1 flex flex-wrap gap-1.5 px-1" aria-label="Files to post">
      {files.map((f, i) => (
        <li key={`${f.name}-${i}`} className="max-w-full">
          <FileChip file={{ url: '#', name: f.name, mime: f.type, size: f.size, kind: kindOf(f) }} onRemove={() => onRemove(i)} />
        </li>
      ))}
    </ul>
  );
}

function AttachButton({ onPick, disabled, label }: { onPick: (f: File[]) => void; disabled: boolean; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={TASK_FILE_ACCEPT}
        aria-label={label}
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          onPick(picked);
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={disabled}
        className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-gray-600 hover:bg-gray-100 hover:text-gray-800 disabled:opacity-50"
      >
        <Paperclip className="h-4 w-4" aria-hidden /> Photo / video
      </button>
    </>
  );
}

const sendingLabel = (pct: number | null, hasFiles: boolean, idle: string) => {
  if (pct === null) return idle;
  return hasFiles && pct < 100 ? `Uploading ${pct}%…` : 'Saving…';
};

function Composer({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const zone = useRef<HTMLFormElement>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const { files, setFiles, attach } = useFilePicker(PROJECT_UPDATE_FILES_MAX, setError);
  // One id per update being written, so a double-tap posts once.
  const clientId = useRef(newClientId());
  // Files already in storage for this post: a retry after a failed save sends the same keys.
  const uploaded = useRef<{ files: File[]; keys: string[] } | null>(null);

  const send = useMutation({
    mutationFn: async () => {
      setProgress(0);
      const body = isRichTextEmpty(text) ? '' : text.trim();
      let keys: string[] = [];
      if (files.length) {
        const prev = uploaded.current;
        const same = !!prev && prev.files.length === files.length && prev.files.every((f, i) => f === files[i]);
        keys = same && prev ? prev.keys : await uploadDirect(`${updatesPath(project.id)}/uploads`, files, setProgress);
        uploaded.current = { files, keys };
      }
      setProgress(100);
      return apiClient.post<{ update: ProjectUpdate }>(updatesPath(project.id), {
        text: body, clientId: clientId.current, ...(keys.length ? { uploads: keys } : {}),
      });
    },
    onSuccess: () => {
      setText('');
      setFiles([]);
      setError('');
      uploaded.current = null;
      clientId.current = newClientId();
      queryClient.invalidateQueries({ queryKey: taskKeys.projectUpdates(project.id) });
    },
    onError: (e) => setError(errorMessage(e, 'Could not post the update.')),
    onSettled: () => setProgress(null),
  });
  const ready = (!isRichTextEmpty(text) || files.length > 0) && !send.isPending;
  usePasteFiles(zone, { accept: TASK_FILE_ACCEPT, hasRoom: files.length < PROJECT_UPDATE_FILES_MAX, take: attach });

  return (
    <form ref={zone} onSubmit={(e) => { e.preventDefault(); if (ready) send.mutate(); }}>
      <div className="rounded-xl border border-gray-200 bg-white p-2 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
        <RichTextBox
          bare
          compact
          value={text}
          onChange={setText}
          onSubmit={() => { if (ready) send.mutate(); }}
          maxLength={LONG_TEXT_MAX}
          minHeightClass="min-h-[2.75rem]"
          placeholder="Post an update — what was done, what's next. Add photos or a video (up to 25 MB each)."
          ariaLabel="Project update"
        />
        <PickedFiles files={files} onRemove={(i) => setFiles((all) => all.filter((_, j) => j !== i))} />
        <div className="flex items-center justify-between gap-2">
          <AttachButton onPick={attach} disabled={files.length >= PROJECT_UPDATE_FILES_MAX} label="Attach photos, videos or files to the update" />
          <button type="submit" disabled={!ready} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
            <Send className="h-4 w-4" aria-hidden /> {sendingLabel(progress, files.length > 0, 'Post')}
          </button>
        </div>
      </div>
      {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
    </form>
  );
}

function EditForm({ u, projectId, onDone }: { u: ProjectUpdate; projectId: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState(u.text);
  const [keep, setKeep] = useState(u.files);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const { files, setFiles, attach } = useFilePicker(PROJECT_UPDATE_FILES_MAX - keep.length, setError);

  const save = useMutation({
    mutationFn: async () => {
      setProgress(0);
      const keys = await uploadDirect(`${updatesPath(projectId)}/uploads`, files, setProgress);
      setProgress(100);
      return apiClient.patch<{ update: ProjectUpdate }>(`${updatesPath(projectId)}/${encodeURIComponent(u.id)}`, {
        rev: u.rev ?? 0,
        text: isRichTextEmpty(text) ? '' : text.trim(),
        keep: keep.map((f) => f.fileName).filter(Boolean),
        ...(keys.length ? { uploads: keys } : {}),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: taskKeys.projectUpdates(projectId) });
      toast.success('Update saved.');
      onDone();
    },
    onError: (e) => setError(errorMessage(e, 'Could not save the update.')),
    onSettled: () => setProgress(null),
  });
  const ready = (!isRichTextEmpty(text) || keep.length + files.length > 0) && !save.isPending;

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate(); }} className="mt-1">
      <div className="rounded-xl border border-blue-300 bg-white p-2 ring-2 ring-blue-50">
        <RichTextBox bare compact value={text} onChange={setText} maxLength={LONG_TEXT_MAX} minHeightClass="min-h-[2.75rem]" ariaLabel="Edit update" />
        {keep.length > 0 && (
          <ul className="mb-1 flex flex-wrap gap-1.5 px-1" aria-label="Files on this update">
            {keep.map((f) => (
              <li key={f.url} className="max-w-full">
                <FileChip file={f} onRemove={() => setKeep((all) => all.filter((x) => x.url !== f.url))} />
              </li>
            ))}
          </ul>
        )}
        <PickedFiles files={files} onRemove={(i) => setFiles((all) => all.filter((_, j) => j !== i))} />
        <div className="flex items-center justify-between gap-2">
          <AttachButton onPick={attach} disabled={keep.length + files.length >= PROJECT_UPDATE_FILES_MAX} label="Add photos, videos or files to this update" />
          <div className="flex gap-2">
            <button type="button" onClick={onDone} disabled={save.isPending} className="rounded-lg px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100">Cancel</button>
            <button type="submit" disabled={!ready} className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
              {sendingLabel(progress, files.length > 0, 'Save')}
            </button>
          </div>
        </div>
      </div>
      {keep.length < u.files.length && <p className="mt-1 text-xs text-gray-500">Files you take off are removed for good when you save.</p>}
      {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
    </form>
  );
}

function VersionList({ u, projectId }: { u: ProjectUpdate; projectId: string }) {
  const q = useQuery({
    queryKey: [...taskKeys.projectUpdates(projectId), 'history', u.id, u.rev ?? 0],
    queryFn: () => apiClient.get<{ history: ProjectUpdateVersion[] }>(`${updatesPath(projectId)}/${encodeURIComponent(u.id)}/history`),
  });
  if (q.isPending) return <p className="mt-1 text-xs text-gray-400">Loading earlier versions…</p>;
  if (q.isError) return <p role="alert" className="mt-1 text-xs text-red-600">{errorMessage(q.error, 'Could not load earlier versions.')}</p>;
  const list = q.data?.history ?? [];
  return (
    <ol aria-label="Earlier versions" className="mt-2 space-y-2 border-l-2 border-gray-200 pl-3">
      {list.length === 0 && <li className="text-xs text-gray-400">No earlier versions.</li>}
      {list.map((h, i) => (
        <li key={`${h.at}-${i}`} className="text-xs text-gray-600">
          <p className="text-gray-400">Before {h.by ? `${h.by}’s` : 'an'} edit on {formatDateTimeIST(h.at)}</p>
          {h.text ? <RichText value={h.text} className="text-sm text-gray-700" /> : <p className="italic text-gray-400">(no words)</p>}
          {h.files.length > 0 && <p className="text-gray-500">Files: {h.files.join(', ')}</p>}
        </li>
      ))}
    </ol>
  );
}

const actionButton = 'rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-800 disabled:opacity-50';

function UpdateItem({ u, projectId }: { u: ProjectUpdate; projectId: string }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const remove = useMutation({
    mutationFn: () => apiClient.delete(`${updatesPath(projectId)}/${encodeURIComponent(u.id)}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: taskKeys.projectUpdates(projectId) }),
    onError: (e) => toast.error(errorMessage(e, 'Could not delete the update.')),
  });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(richTextToPlain(u.text));
      toast.success('Copied.');
    } catch {
      toast.error('Could not copy — select the text and copy it instead.');
    }
  };
  return (
    <li className="flex gap-2.5" data-testid="project-update">
      <Avatar name={u.by || '?'} id={u.byId} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-gray-500">
          <span className="font-semibold text-gray-900">{u.by || 'Someone'}</span>
          {u.at && <time dateTime={u.at}>{formatDateTimeIST(u.at)}</time>}
          {u.edited && (
            <span title={`Edited${u.editedBy ? ` by ${u.editedBy}` : ''}${u.editedAt ? ` on ${formatDateTimeIST(u.editedAt)}` : ''}`} className="italic text-gray-400">
              (edited)
            </span>
          )}
          {!u.deleted && !editing && (
            <span className="ml-auto flex items-center gap-0.5">
              {u.text && (
                <button type="button" onClick={copy} aria-label="Copy text" title="Copy text" className={actionButton}>
                  <Copy className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
              {u.edited && u.canEdit && (
                <button type="button" onClick={() => setShowHistory((v) => !v)} aria-label="Earlier versions" aria-expanded={showHistory} title="Earlier versions" className={actionButton}>
                  <History className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
              {u.canEdit && (
                <button type="button" onClick={() => setEditing(true)} aria-label="Edit update" title="Edit" className={actionButton}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
              {u.canDelete && (
                <button
                  type="button"
                  onClick={() => { if (window.confirm('Delete this update? Its photos and videos are removed too.')) remove.mutate(); }}
                  disabled={remove.isPending}
                  aria-label="Delete update"
                  title="Delete"
                  className={`${actionButton} hover:text-red-600`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
            </span>
          )}
        </p>
        {u.deleted ? (
          <p className="text-sm italic text-gray-400">This update was deleted.</p>
        ) : editing ? (
          <EditForm u={u} projectId={projectId} onDone={() => setEditing(false)} />
        ) : (
          <>
            {u.text && <RichText value={u.text} className="text-sm leading-relaxed text-gray-800" />}
            <MediaFiles files={u.files} />
            {showHistory && <VersionList u={u} projectId={projectId} />}
          </>
        )}
      </div>
    </li>
  );
}

const field = 'rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800 focus:border-blue-500 focus:outline-none';

function Toolbar({ projectId, value, onChange }: {
  projectId: string; value: ProjectUpdateFilters; onChange: (f: ProjectUpdateFilters) => void;
}) {
  const [q, setQ] = useState(value.q);
  // Search as you type, without a request per key.
  useEffect(() => {
    if (q === value.q) return undefined;
    const t = setTimeout(() => onChange({ ...value, q }), 300);
    return () => clearTimeout(t);
  }, [q, value, onChange]);
  const authors = useQuery({
    queryKey: [...taskKeys.projectUpdates(projectId), 'authors'],
    queryFn: () => apiClient.get<{ authors: ProjectUpdateAuthor[] }>(`${updatesPath(projectId)}/authors`),
  });
  const set = (patch: Partial<ProjectUpdateFilters>) => onChange({ ...value, ...patch });

  return (
    <div role="search" aria-label="Find updates" className="mt-4 flex flex-wrap items-center gap-2">
      <label className="relative min-w-[12rem] flex-1">
        <span className="sr-only">Search updates</span>
        <Search aria-hidden className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <input type="search" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} placeholder="Search updates" className={`${field} w-full pl-7`} />
      </label>
      <label className="sr-only" htmlFor={`upd-author-${projectId}`}>Posted by</label>
      <select id={`upd-author-${projectId}`} value={value.author} onChange={(e) => set({ author: e.target.value })} className={field}>
        <option value="">Anyone</option>
        <option value="me">Me</option>
        {(authors.data?.authors ?? []).filter((a) => !a.me).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      <label className="inline-flex items-center gap-1.5 text-sm text-gray-700">
        <input type="checkbox" checked={value.media} onChange={(e) => set({ media: e.target.checked })} /> Photos / videos only
      </label>
      <label className="inline-flex items-center gap-1 text-sm text-gray-600">
        From <DateField value={value.from} max={value.to || undefined} onChange={(v) => set({ from: v })} aria-label="From date" className={field} />
      </label>
      <label className="inline-flex items-center gap-1 text-sm text-gray-600">
        To <DateField value={value.to} min={value.from || undefined} onChange={(v) => set({ to: v })} aria-label="To date" className={field} />
      </label>
      <label className="sr-only" htmlFor={`upd-sort-${projectId}`}>Order</label>
      <select id={`upd-sort-${projectId}`} value={value.sort} onChange={(e) => set({ sort: e.target.value as ProjectUpdateFilters['sort'] })} className={field}>
        <option value="newest">Newest first</option>
        <option value="oldest">Oldest first</option>
      </select>
      {(isFiltered(value) || value.sort !== 'newest') && (
        <button type="button" onClick={() => { setQ(''); onChange(NO_UPDATE_FILTERS); }} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-gray-600 hover:bg-gray-100">
          <X aria-hidden className="h-3.5 w-3.5" /> Clear
        </button>
      )}
    </div>
  );
}

export default function ProjectUpdates({ project }: { project: Project }) {
  const [filters, setFilters] = useState<ProjectUpdateFilters>(NO_UPDATE_FILTERS);
  const q = useInfiniteQuery({
    queryKey: [...taskKeys.projectUpdates(project.id), 'list', filters],
    queryFn: ({ pageParam }) => apiClient.get<ProjectUpdatePage>(`${updatesPath(project.id)}${filtersQuery(filters, pageParam)}`),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last?.nextCursor || last?.nextBefore || undefined,
  });
  const updates = q.data?.pages.flatMap((p) => p?.updates ?? []) ?? [];
  const filtered = isFiltered(filters);

  return (
    <section aria-labelledby={`updates-${project.id}`} className="mt-4 rounded-xl border border-gray-200 bg-white p-4">
      <h3 id={`updates-${project.id}`} className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-gray-900">
        <Megaphone aria-hidden className="h-4 w-4 text-gray-500" /> Updates
      </h3>
      {!project.archivedAt && <Composer project={project} />}
      <Toolbar projectId={project.id} value={filters} onChange={setFilters} />
      {q.isError && <p role="alert" className="mt-3 text-sm text-red-600">{errorMessage(q.error, 'Could not load the updates.')}</p>}
      {q.isPending ? (
        <p className="mt-3 text-sm text-gray-400">Loading updates…</p>
      ) : updates.length === 0 ? (
        <p className="mt-3 text-sm text-gray-400">{filtered ? 'No updates match. Try other words or clear the filters.' : 'No updates yet.'}</p>
      ) : (
        <ul className="mt-4 space-y-4">
          {updates.map((u) => <UpdateItem key={u.id} u={u} projectId={project.id} />)}
        </ul>
      )}
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage} className="mt-3 text-sm font-medium text-blue-700 hover:underline disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : filters.sort === 'oldest' ? 'Show newer updates' : 'Show older updates'}
        </button>
      )}
    </section>
  );
}
