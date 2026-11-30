'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Paperclip, Pencil, RotateCcw } from 'lucide-react';
import { errorMessage } from '@/components/staff/sales/types';
import { FileChip, MediaFiles, pickFiles } from '@/components/tasks/media';
import { TASK_FILE_ACCEPT } from '@/components/tasks/types';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import {
  useAddAttempt, useAddProblemFiles, useProblem, useRemoveProblemFile, useReopenProblem, useResolveProblem, useUpdateProblem,
} from './hooks';
import { StatusPill } from './ProblemList';
import { TEXT_MAX, TITLE_MAX, fieldClass } from './NewProblem';
import { OUTCOME_STYLE, durationLabel, type Problem, type ProblemOutcome } from './types';

const OUTCOMES: { value: ProblemOutcome; label: string }[] = [
  { value: 'failed', label: 'Did not work' },
  { value: 'partly', label: 'Partly worked' },
  { value: 'worked', label: 'Worked' },
];
const FILES_MAX = 20;
const FILES_PER_UPLOAD = 10;

function EditDetails({ p, onDone }: { p: Problem; onDone: () => void }) {
  const update = useUpdateProblem(p.id);
  const [title, setTitle] = useState(p.title);
  const [description, setDescription] = useState(p.description);
  const [error, setError] = useState('');
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        try { await update.mutateAsync({ title: title.trim(), description: description.trim() }); onDone(); }
        catch (err) { setError(errorMessage(err, 'Could not save.')); }
      }}
    >
      <input aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={TITLE_MAX} required className={fieldClass} />
      <textarea aria-label="Description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={TEXT_MAX} rows={5} className={fieldClass} />
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-lg px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-100">Cancel</button>
        <button type="submit" disabled={!title.trim() || update.isPending} className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
          {update.isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}

/** "What I tried" — the next entry on the timeline. Only the author (or admin), only while not resolved. */
function AddAttempt({ p }: { p: Problem }) {
  const add = useAddAttempt(p.id);
  const [text, setText] = useState('');
  const [outcome, setOutcome] = useState<ProblemOutcome | ''>('');
  const [error, setError] = useState('');
  const ready = !!text.trim() && !!outcome && !add.isPending;
  return (
    <form
      className="space-y-2 rounded-xl border border-gray-200 bg-white p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready || !outcome) return;
        setError('');
        try { await add.mutateAsync({ text: text.trim(), outcome }); setText(''); setOutcome(''); }
        catch (err) { setError(errorMessage(err, 'Could not add the try.')); }
      }}
    >
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-gray-800">What did you try?</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={TEXT_MAX} rows={3} placeholder="e.g. Rebooked the pickup for the next morning" className={fieldClass} />
      </label>
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-gray-800">Did it work?</legend>
        <div className="flex flex-wrap gap-2">
          {OUTCOMES.map((o) => (
            <label key={o.value} className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${outcome === o.value ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-gray-300 text-gray-700'}`}>
              <input type="radio" name="outcome" value={o.value} checked={outcome === o.value} onChange={() => setOutcome(o.value)} className="sr-only" />
              {o.label}
            </label>
          ))}
        </div>
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-end">
        <button type="submit" disabled={!ready} className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
          {add.isPending ? 'Adding…' : 'Add to timeline'}
        </button>
      </div>
    </form>
  );
}

/** Mark it solved, with the lesson. */
function Resolve({ p }: { p: Problem }) {
  const resolve = useResolveProblem(p.id);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(p.resolution);
  const [error, setError] = useState('');
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700">
        <CheckCircle2 aria-hidden className="h-4 w-4" />Mark resolved
      </button>
    );
  }
  return (
    <form
      className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        setError('');
        try { await resolve.mutateAsync(text.trim()); setOpen(false); }
        catch (err) { setError(errorMessage(err, 'Could not mark it resolved.')); }
      }}
    >
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-emerald-900">How did you solve it?</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={TEXT_MAX}
          rows={4}
          required
          placeholder="The fix, and what you'd tell someone who hits this next time."
          className={fieldClass}
        />
      </label>
      <p className="text-xs text-emerald-800">Once resolved, everyone in the team can read this problem and your fix.</p>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-3 py-1.5 text-sm text-gray-700 hover:bg-white">Cancel</button>
        <button type="submit" disabled={!text.trim() || resolve.isPending} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
          {resolve.isPending ? 'Saving…' : 'Mark resolved'}
        </button>
      </div>
    </form>
  );
}

function Files({ p }: { p: Problem }) {
  const add = useAddProblemFiles(p.id);
  const remove = useRemoveProblemFile(p.id);
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const room = Math.min(FILES_PER_UPLOAD, FILES_MAX - p.files.length);
  return (
    <section aria-label="Photos and files">
      <MediaFiles files={p.files} />
      {p.canEdit && p.files.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Remove files">
          {p.files.map((f) => (
            <li key={f.url} className="max-w-full">
              <FileChip file={f} onRemove={() => remove.mutate(f.url, { onError: (e) => setError(errorMessage(e, 'Could not remove the file.')) })} />
            </li>
          ))}
        </ul>
      )}
      {p.canEdit && room > 0 && (
        <>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept={TASK_FILE_ACCEPT}
            aria-label="Add photos or files"
            onChange={(e) => {
              const picked = pickFiles(Array.from(e.target.files ?? []), room, setError);
              e.target.value = '';
              if (picked.length) { setError(''); add.mutate(picked, { onError: (err) => setError(errorMessage(err, 'Could not add the files.')) }); }
            }}
          />
          <button type="button" disabled={add.isPending} onClick={() => input.current?.click()} className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-gray-600 hover:bg-gray-100 disabled:opacity-50">
            <Paperclip aria-hidden className="h-4 w-4" />{add.isPending ? 'Uploading…' : 'Add photos or files'}
          </button>
        </>
      )}
      {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
    </section>
  );
}

/** One problem: what happened, every try, and how it was solved. */
export default function ProblemDetail({ id, base }: { id: string; base: string }) {
  const q = useProblem(id);
  const reopen = useReopenProblem(id);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');

  if (q.isLoading) return <p className="text-sm text-gray-500">Loading…</p>;
  if (q.isError || !q.data) {
    return (
      <div className="max-w-3xl">
        <Link href={base} className="mb-3 inline-flex items-center gap-1 text-sm text-blue-700"><ArrowLeft aria-hidden className="h-4 w-4" />Problems</Link>
        <p className="text-sm text-red-700">This problem could not be loaded. It may have been reopened by its author, or you may not have access.</p>
      </div>
    );
  }
  const p = q.data;
  const resolved = p.status === 'resolved';

  return (
    <div className="max-w-3xl space-y-5">
      <Link href={base} className="inline-flex items-center gap-1 text-sm text-blue-700"><ArrowLeft aria-hidden className="h-4 w-4" />Problems</Link>

      <section className="rounded-xl border border-gray-200 bg-white p-4">
        {editing ? <EditDetails p={p} onDone={() => setEditing(false)} /> : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h1 className="min-w-0 break-words text-xl font-bold text-gray-900">{p.title}</h1>
              <div className="flex items-center gap-2">
                <StatusPill status={p.status} label={p.statusLabel} />
                {p.canEdit && (
                  <button type="button" onClick={() => setEditing(true)} aria-label="Edit title and description" className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100">
                    <Pencil aria-hidden className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
            <p className="mt-1 text-sm text-gray-600">Reported by {p.mine ? 'you' : p.by} · {p.teamLabel} · {formatDateTimeIST(p.createdAt)}</p>
            {p.description && <p className="mt-3 whitespace-pre-line break-words text-sm text-gray-800">{p.description}</p>}
          </>
        )}
        <div className="mt-3"><Files p={p} /></div>
      </section>

      {resolved && (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4" aria-label="How it was solved">
          <h2 className="flex items-center gap-1.5 font-semibold text-emerald-900"><CheckCircle2 aria-hidden className="h-5 w-5" />How it was solved</h2>
          <p className="mt-1 text-xs text-emerald-800">
            Resolved {formatDateIST(p.resolvedAt)}{p.timeToResolveMs != null && ` · took ${durationLabel(p.timeToResolveMs)}`}
          </p>
          <p className="mt-2 whitespace-pre-line break-words text-sm text-emerald-950">{p.resolution}</p>
          {p.canEdit && (
            <button
              type="button"
              disabled={reopen.isPending}
              onClick={() => { setError(''); reopen.mutate(undefined, { onError: (e) => setError(errorMessage(e, 'Could not reopen it.')) }); }}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-sm text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            >
              <RotateCcw aria-hidden className="h-4 w-4" />{reopen.isPending ? 'Reopening…' : 'Reopen'}
            </button>
          )}
          {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
        </section>
      )}

      <section aria-label="What was tried">
        <h2 className="mb-2 font-semibold text-gray-900">What was tried {p.attempts.length > 0 && <span className="font-normal text-gray-500">({p.attempts.length})</span>}</h2>
        {!p.attempts.length && <p className="text-sm text-gray-500">Nothing tried yet.</p>}
        <ol className="space-y-2 border-l-2 border-gray-200 pl-4">
          {p.attempts.map((a, i) => (
            <li key={a.id} className="relative rounded-lg bg-white p-3 ring-1 ring-gray-200">
              <span aria-hidden className="absolute -left-[1.35rem] top-4 h-2.5 w-2.5 rounded-full bg-gray-400" />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-gray-500">Try {i + 1} · {a.by} · {formatDateTimeIST(a.at)}</p>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${OUTCOME_STYLE[a.outcome]}`}>{a.outcomeLabel}</span>
              </div>
              <p className="mt-1 whitespace-pre-line break-words text-sm text-gray-800">{a.text}</p>
            </li>
          ))}
        </ol>
      </section>

      {p.canEdit && !resolved && (
        <div className="space-y-3">
          <AddAttempt p={p} />
          <Resolve p={p} />
        </div>
      )}
      {!p.canEdit && !resolved && (
        <p className="text-sm text-gray-500">Only {p.by} or the admin can update this problem.</p>
      )}
    </div>
  );
}
