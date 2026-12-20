'use client';

import { useState, type FormEvent } from 'react';
import { Archive, Eye, FileText, Megaphone, Paperclip, Pencil, Pin, RotateCcw, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { STAFF_TEAMS, STAFF_TEAM_LABELS } from '@/lib/staffTeams';
import type { Announcement, AnnouncementAudienceMode, AnnouncementInput, AnnouncementPerson } from '@/lib/hr/types';
import { useHrList } from './useHrList';
import {
  HrEmpty, HrErrorState, HrLoadMore, HrLoading, HrPageHeader, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrInput,
} from './HrStates';

const MAX_FILE_MB = 10;
const FILE_TYPES = 'application/pdf,image/jpeg,image/png,image/webp';
const errorText = (err: unknown) => (err instanceof Error && err.message ? err.message : describeHrError(err).message);

export const whenLabel = (iso: string) => new Date(iso).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
});

/** "Everyone", "GTM, Accounts", "3 people: Asha, Bina, Chitra". */
export function audienceLabel(a: Announcement['audience']): string {
  if (a.mode === 'all') return 'Everyone';
  if (a.mode === 'teams') return a.teams.map((t) => STAFF_TEAM_LABELS[t as keyof typeof STAFF_TEAM_LABELS] || t).join(', ');
  const names = a.people.map((p) => p.name);
  return `${names.length} ${names.length === 1 ? 'person' : 'people'}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}`;
}

type Draft = { title: string; body: string; pinned: boolean; mode: AnnouncementAudienceMode; teams: string[]; people: AnnouncementPerson[] };
const emptyDraft: Draft = { title: '', body: '', pinned: false, mode: 'all', teams: [], people: [] };
const draftOf = (a: Announcement): Draft => ({
  title: a.title, body: a.body, pinned: a.pinned, mode: a.audience.mode, teams: a.audience.teams, people: a.audience.people,
});

/** Checks the form before it is sent; the server checks again. Returns an error or null. */
export function checkDraft(d: Draft, file: File | null): string | null {
  if (!d.title.trim()) return 'Add a title.';
  if (d.title.trim().length > 120) return 'The title can be up to 120 characters.';
  if (!d.body.trim()) return 'Write the announcement text.';
  if (d.mode === 'teams' && !d.teams.length) return 'Pick at least one team.';
  if (d.mode === 'people' && !d.people.length) return 'Pick at least one person.';
  if (file && file.size > MAX_FILE_MB * 1024 * 1024) return `The file can be up to ${MAX_FILE_MB} MB.`;
  return null;
}

function PeoplePicker({ value, onChange, disabled }: { value: AnnouncementPerson[]; onChange: (p: AnnouncementPerson[]) => void; disabled: boolean }) {
  const [q, setQ] = useState('');
  const term = q.trim();
  const found = useQuery({
    queryKey: [...hrKeys.employees(), 'announcePick', term],
    queryFn: () => hrApi.listEmployees({ status: 'current', q: term }),
    enabled: term.length >= 2,
    retry: false,
  });
  const chosen = new Set(value.map((p) => p.id));
  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {value.map((p) => (
          <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
            {p.name}
            <button type="button" aria-label={`Remove ${p.name}`} disabled={disabled} onClick={() => onChange(value.filter((x) => x.id !== p.id))}>
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </span>
        ))}
      </div>
      <label className="sr-only" htmlFor="announce-people">Find a person</label>
      <input id="announce-people" className={hrInput} placeholder="Type a name to add someone" value={q} onChange={(e) => setQ(e.target.value)} disabled={disabled} />
      {term.length >= 2 && (
        <ul className="max-h-48 overflow-y-auto rounded-lg border border-gray-200 text-sm">
          {found.isPending ? <li className="px-3 py-2 text-gray-500">Searching…</li>
            : found.isError ? <li className="px-3 py-2 text-red-700">{errorText(found.error)}</li>
              : !found.data.items.length ? <li className="px-3 py-2 text-gray-500">No one found</li>
                : found.data.items.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      disabled={disabled || chosen.has(e.id)}
                      className="w-full px-3 py-2 text-left hover:bg-gray-50 disabled:text-gray-400"
                      onClick={() => { onChange([...value, { id: e.id, name: e.name, team: e.team }]); setQ(''); }}
                    >
                      {e.name} <span className="text-xs text-gray-500">{e.employeeCode} · {STAFF_TEAM_LABELS[e.team as keyof typeof STAFF_TEAM_LABELS] || e.team || '—'}</span>
                    </button>
                  </li>
                ))}
        </ul>
      )}
    </div>
  );
}

/** Create or edit. Nothing is shown as posted until the server says so. */
function AnnouncementForm({ editing, onDone }: { editing: Announcement | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [d, setD] = useState<Draft>(editing ? draftOf(editing) : emptyDraft);
  const [file, setFile] = useState<File | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (input: AnnouncementInput) => (editing ? hrApi.updateAnnouncement(editing.id, input) : hrApi.createAnnouncement(input)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: hrKeys.announcements() }); onDone(); },
    onError: (err) => setError(errorText(err)),
  });
  const busy = save.isPending;
  const set = (patch: Partial<Draft>) => setD((prev) => ({ ...prev, ...patch }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = checkDraft(d, file);
    if (problem) { setError(problem); return; }
    setError(null);
    save.mutate({
      title: d.title.trim(),
      body: d.body.trim(),
      pinned: d.pinned,
      audience: d.mode === 'all' ? { mode: 'all' } : d.mode === 'teams' ? { mode: 'teams', teams: d.teams } : { mode: 'people', employees: d.people.map((p) => p.id) },
      file,
      removeAttachment: !file && removeFile,
    });
  };

  return (
    <form noValidate onSubmit={submit} className={`${hrCard} mb-4 space-y-4 p-4`} aria-label={editing ? 'Edit announcement' : 'New announcement'}>
      <div>
        <label htmlFor="announce-title" className="text-sm font-semibold text-gray-800">Title</label>
        <input id="announce-title" className={`${hrInput} mt-1`} maxLength={120} value={d.title} onChange={(e) => set({ title: e.target.value })} disabled={busy} placeholder="e.g. Office closed on 25 December" />
      </div>
      <div>
        <label htmlFor="announce-body" className="text-sm font-semibold text-gray-800">Message</label>
        <textarea id="announce-body" className={`${hrInput} mt-1 min-h-[120px]`} maxLength={5000} value={d.body} onChange={(e) => set({ body: e.target.value })} disabled={busy} />
      </div>

      <fieldset>
        <legend className="text-sm font-semibold text-gray-800">Who should see it</legend>
        <div className="mt-1 flex flex-wrap gap-4 text-sm">
          {([['all', 'Everyone'], ['teams', 'Chosen teams'], ['people', 'Chosen people']] as const).map(([mode, label]) => (
            <label key={mode} className="inline-flex items-center gap-1.5">
              <input type="radio" name="announce-mode" checked={d.mode === mode} onChange={() => set({ mode })} disabled={busy} /> {label}
            </label>
          ))}
        </div>
        {d.mode === 'teams' && (
          <div className="mt-2 flex flex-wrap gap-3 text-sm">
            {STAFF_TEAMS.map((t) => (
              <label key={t} className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={d.teams.includes(t)}
                  disabled={busy}
                  onChange={(e) => set({ teams: e.target.checked ? [...d.teams, t] : d.teams.filter((x) => x !== t) })}
                /> {STAFF_TEAM_LABELS[t]}
              </label>
            ))}
          </div>
        )}
        {d.mode === 'people' && <PeoplePicker value={d.people} onChange={(people) => set({ people })} disabled={busy} />}
      </fieldset>

      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="inline-flex items-center gap-1.5">
          <input type="checkbox" checked={d.pinned} onChange={(e) => set({ pinned: e.target.checked })} disabled={busy} /> Pin to the top
        </label>
        <label className="inline-flex items-center gap-1.5">
          <Paperclip className="h-4 w-4 text-gray-500" aria-hidden="true" />
          <span className="sr-only">Attach a PDF or photo</span>
          <input type="file" accept={FILE_TYPES} disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-label="Attach a PDF or photo" />
        </label>
        {editing?.attachment && !file && (
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={removeFile} onChange={(e) => setRemoveFile(e.target.checked)} disabled={busy} /> Remove {editing.attachment.fileName}
          </label>
        )}
      </div>

      <p className="text-xs text-gray-500">
        {editing
          ? 'Saving changes does not send another phone notification.'
          : 'Posting sends one phone notification to each person it is aimed at.'}
      </p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Post announcement'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function SeenReport({ id }: { id: string }) {
  const q = useQuery({ queryKey: hrKeys.announcementSeen(id), queryFn: () => hrApi.announcementSeen(id), retry: false });
  if (q.isPending) return <HrLoading label="Counting…" />;
  if (q.isError) return <HrErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data;
  return (
    <div className="mt-3 rounded-lg bg-gray-50 p-3 text-sm">
      <p className="font-semibold text-gray-800">Seen by {r.seenCount} of {r.audienceCount}</p>
      {r.notSeenTotal > 0 ? (
        <>
          <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Not seen yet ({r.notSeenTotal})</p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {r.notSeen.map((p) => <li key={p.id} className="rounded-full bg-white px-2.5 py-1 text-xs text-gray-700 ring-1 ring-gray-200">{p.name}</li>)}
          </ul>
          {r.notSeenTotal > r.notSeen.length && <p className="mt-1 text-xs text-gray-500">…and {r.notSeenTotal - r.notSeen.length} more</p>}
        </>
      ) : <p className="mt-1 text-emerald-700">Everyone has seen it.</p>}
    </div>
  );
}

function AnnouncementCard({ a, onEdit }: { a: Announcement; onEdit: () => void }) {
  const qc = useQueryClient();
  const [showSeen, setShowSeen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const archived = a.status === 'archived';
  const toggle = useMutation({
    mutationFn: () => hrApi.archiveAnnouncement(a.id, !archived),
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: hrKeys.announcements() }); },
    onError: (err) => setError(errorText(err)),
  });
  const openFile = useMutation({
    mutationFn: () => hrApi.announcementFileUrl(a.id),
    onSuccess: ({ url }) => { window.open(url, '_blank', 'noopener'); },
    onError: (err) => setError(errorText(err)),
  });
  return (
    <li className={`${hrCard} p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 font-semibold text-gray-900">
            {a.pinned && <Pin className="h-4 w-4 text-amber-600" aria-label="Pinned" />}
            {a.title}
          </h2>
          <p className="mt-0.5 text-xs text-gray-500">
            {whenLabel(a.publishedAt)}{a.editedAt ? ' · edited' : ''} · To: {audienceLabel(a.audience)} · Seen by {a.seenCount ?? 0}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={hrBtnGhost} onClick={() => setShowSeen((s) => !s)}><Eye className="h-4 w-4" aria-hidden="true" /> {showSeen ? 'Hide who saw it' : 'Who saw it'}</button>
          {!archived && <button type="button" className={hrBtnGhost} onClick={onEdit}><Pencil className="h-4 w-4" aria-hidden="true" /> Edit</button>}
          <button type="button" className={archived ? hrBtnGhost : hrBtnDanger} disabled={toggle.isPending} onClick={() => toggle.mutate()}>
            {archived ? <RotateCcw className="h-4 w-4" aria-hidden="true" /> : <Archive className="h-4 w-4" aria-hidden="true" />}
            {toggle.isPending ? 'Saving…' : archived ? 'Bring back' : 'Archive'}
          </button>
        </div>
      </div>
      <p className="mt-2 whitespace-pre-line text-sm text-gray-800">{a.body}</p>
      {a.attachment && (
        <button type="button" className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 hover:underline" disabled={openFile.isPending} onClick={() => openFile.mutate()}>
          <FileText className="h-4 w-4" aria-hidden="true" /> {a.attachment.fileName}
        </button>
      )}
      {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
      {showSeen && <SeenReport id={a.id} />}
    </li>
  );
}

export default function HrAnnouncements() {
  const [tab, setTab] = useState<'published' | 'archived'>('published');
  const [form, setForm] = useState<null | 'new' | Announcement>(null);
  const list = useHrList<Announcement>(hrKeys.announcementList(tab), (cursor) => hrApi.listAnnouncements(tab, cursor));
  return (
    <div className="max-w-4xl">
      <HrPageHeader
        title="Announcements"
        sub="Notices staff see in the RV Team app. Newest first."
        actions={!form && (
          <button type="button" className={hrBtnPrimary} onClick={() => setForm('new')}>
            <Megaphone className="h-4 w-4" aria-hidden="true" /> New announcement
          </button>
        )}
      />
      {form && <AnnouncementForm key={form === 'new' ? 'new' : form.id} editing={form === 'new' ? null : form} onDone={() => setForm(null)} />}
      <div className="mb-3 flex gap-2" role="tablist">
        {(['published', 'archived'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? hrBtnPrimary : hrBtnGhost} onClick={() => setTab(t)}>
            {t === 'published' ? 'Live' : 'Archived'}
          </button>
        ))}
      </div>
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <HrEmpty title={tab === 'published' ? 'No announcements yet' : 'Nothing archived'}>
          {tab === 'published' ? 'Post one and staff see it in the RV Team app.' : 'Archived notices are hidden from staff.'}
        </HrEmpty>
      ) : (
        <>
          <ul className="space-y-3">{list.rows.map((a) => <AnnouncementCard key={a.id} a={a} onEdit={() => { setForm(a); window.scrollTo?.({ top: 0 }); }} />)}</ul>
          <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </>
      )}
    </div>
  );
}
