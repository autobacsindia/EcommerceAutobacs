'use client';

import { useState, type FormEvent } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Paperclip, Pin, PinOff, Trash2, Users } from 'lucide-react';
import {
  announcementApi, newClientRequestId, readLabel, type Announcement, type AnnouncementInput,
} from '@/lib/hr/announcements';
import { describeHrError } from '@/lib/hr/errors';
import { hrKeys } from '@/lib/hr/keys';
import { STAFF_TEAM_OPTIONS, type StaffTeam } from '@/lib/staffTeams';
import {
  HrEmpty, HrErrorState, HrLoadMore, HrLoading, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrInput,
} from './HrStates';

const MAX_MB = 10;
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
});

/** Compose box. Nothing shows in the list until the server confirms the post. */
function Compose({ onPosted }: { onPosted: () => void }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<'all' | 'teams'>('all');
  const [teams, setTeams] = useState<StaffTeam[]>([]);
  const [pinned, setPinned] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  // One id per notice being written: a retry after a failure re-sends the SAME
  // id, so a request that actually got through is never posted twice.
  const [requestId, setRequestId] = useState(newClientRequestId);

  const post = useMutation({
    mutationFn: (input: AnnouncementInput) => announcementApi.create(input),
    onSuccess: () => {
      setTitle(''); setBody(''); setAudience('all'); setTeams([]); setPinned(false); setFile(null); setError(null);
      setRequestId(newClientRequestId());
      onPosted();
    },
    onError: (err) => setError(describeHrError(err).message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) { setError('Add a title and the notice text.'); return; }
    if (audience === 'teams' && !teams.length) { setError('Pick at least one team, or send it to everyone.'); return; }
    if (file && file.size > MAX_MB * 1024 * 1024) { setError(`The attachment can be up to ${MAX_MB} MB.`); return; }
    setError(null);
    post.mutate({ clientRequestId: requestId, title, body, audience, teams, pinned, file });
  };
  const toggleTeam = (t: StaffTeam) => setTeams((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));

  return (
    <form onSubmit={submit} className={`${hrCard} space-y-3 p-4`} noValidate aria-label="New notice">
      <h3 className="text-sm font-bold text-gray-900">New notice</h3>
      <label className="block text-sm">
        <span className="mb-1 block font-medium text-gray-700">Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className={hrInput} />
      </label>
      <label className="block text-sm">
        <span className="mb-1 block font-medium text-gray-700">Notice text</span>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} rows={4} className={hrInput} />
      </label>
      <fieldset className="text-sm">
        <legend className="mb-1 font-medium text-gray-700">Who sees it</legend>
        <div className="flex flex-wrap gap-4">
          <label className="inline-flex items-center gap-2"><input type="radio" name="audience" checked={audience === 'all'} onChange={() => setAudience('all')} /> Everyone</label>
          <label className="inline-flex items-center gap-2"><input type="radio" name="audience" checked={audience === 'teams'} onChange={() => setAudience('teams')} /> Chosen teams</label>
        </div>
        {audience === 'teams' && (
          <div className="mt-2 flex flex-wrap gap-3">
            {STAFF_TEAM_OPTIONS.map((t) => (
              <label key={t.value} className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={teams.includes(t.value)} onChange={() => toggleTeam(t.value)} /> {t.label}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="inline-flex items-center gap-2"><input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pin to the top</label>
        <label className="inline-flex items-center gap-2">
          <span className="font-medium text-gray-700">Attachment (PDF or photo)</span>
          <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-xs" />
        </label>
      </div>
      <p className="text-xs text-gray-500">Everyone in the audience gets one phone notification when you post.</p>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button type="submit" className={hrBtnPrimary} disabled={post.isPending}>{post.isPending ? 'Posting…' : 'Post notice'}</button>
    </form>
  );
}

function Reads({ id }: { id: string }) {
  const q = useQuery({ queryKey: hrKeys.announcementReads(id), queryFn: () => announcementApi.reads(id) });
  if (q.isPending) return <HrLoading label="Loading who has read it…" />;
  if (q.isError) return <HrErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { notRead, read } = q.data;
  return (
    <div className="grid gap-3 border-t border-gray-100 p-3 text-sm sm:grid-cols-2">
      <div>
        <p className="mb-1 font-semibold text-gray-800">Not read yet ({notRead.length})</p>
        {notRead.length ? (
          <ul className="space-y-0.5 text-gray-700">{notRead.map((p) => <li key={p.id}>{p.name}{p.teamLabel ? ` · ${p.teamLabel}` : ''}</li>)}</ul>
        ) : <p className="text-gray-500">Everyone has read it.</p>}
      </div>
      <div>
        <p className="mb-1 font-semibold text-gray-800">Read ({read.length})</p>
        <ul className="space-y-0.5 text-gray-700">{read.map((p) => <li key={p.id}>{p.name} · {when(p.readAt)}</li>)}</ul>
      </div>
    </div>
  );
}

function Row({ a, onChanged }: { a: Announcement; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pin = useMutation({
    mutationFn: () => announcementApi.setPinned(a.id, !a.pinned),
    onSuccess: onChanged,
    onError: (err) => setError(describeHrError(err).message),
  });
  const del = useMutation({
    mutationFn: () => announcementApi.remove(a.id),
    onSuccess: onChanged,
    onError: (err) => setError(describeHrError(err).message),
  });
  const openFile = async () => {
    try {
      const { url } = await announcementApi.attachment(a.id);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) { setError(describeHrError(err).message); }
  };
  return (
    <li className={hrCard}>
      <div className="flex flex-wrap items-start justify-between gap-3 p-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-gray-900">
            {a.pinned && <Pin className="mr-1 inline h-3.5 w-3.5 text-emerald-700" aria-label="Pinned" />}
            {a.title}
          </p>
          <p className="mt-0.5 whitespace-pre-line text-sm text-gray-700">{a.body}</p>
          <p className="mt-1 text-xs text-gray-500">{when(a.publishedAt)} · {a.audience.label}{a.createdByName ? ` · by ${a.createdByName}` : ''}</p>
          {a.attachment && (
            <button type="button" onClick={openFile} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline">
              <Paperclip className="h-3.5 w-3.5" aria-hidden="true" /> {a.attachment.fileName}
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={hrBtnGhost} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            <Users className="h-4 w-4" aria-hidden="true" /> {readLabel(a)}
          </button>
          <button type="button" className={hrBtnGhost} onClick={() => pin.mutate()} disabled={pin.isPending}>
            {a.pinned ? <><PinOff className="h-4 w-4" aria-hidden="true" /> Unpin</> : <><Pin className="h-4 w-4" aria-hidden="true" /> Pin</>}
          </button>
          <button
            type="button"
            className={hrBtnDanger}
            disabled={del.isPending}
            onClick={() => { if (window.confirm(`Delete "${a.title}"? Staff will no longer see it.`)) del.mutate(); }}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete
          </button>
        </div>
      </div>
      {error && <p role="alert" className="mx-3 mb-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {open && <Reads id={a.id} />}
    </li>
  );
}

/** HR panel → Notices: post to staff, see read X / Y and who hasn't read. */
export default function Announcements() {
  const qc = useQueryClient();
  const list = useInfiniteQuery({
    queryKey: hrKeys.announcementList(),
    queryFn: ({ pageParam }) => announcementApi.list(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: hrKeys.announcements() }); };
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <Compose onPosted={refresh} />
      {list.isPending && <HrLoading />}
      {list.isError && <HrErrorState error={list.error} onRetry={() => list.refetch()} />}
      {list.isSuccess && !items.length && <HrEmpty title="No notices yet">Post the first one above.</HrEmpty>}
      {!!items.length && (
        <ul className="space-y-3">{items.map((a) => <Row key={a.id} a={a} onChanged={refresh} />)}</ul>
      )}
      <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
    </div>
  );
}
