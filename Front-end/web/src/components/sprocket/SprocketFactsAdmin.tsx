'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { sprocketKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import { STAFF_TEAM_LABELS, STAFF_TEAM_OPTIONS } from '@/lib/staffTeams';
import {
  createFact, deleteFact, getFacts, markFactChecked, updateFact,
  type FactTopic, type SprocketFact, type SprocketFactInput,
} from './sprocketApi';

/**
 * Admin → Sprocket facts: the short answers Sprocket reads out to a GTM
 * executive on a customer call (delivery, COD, returns, warranty, fitting,
 * store, payments, GST bill). One question and a one-line answer per row,
 * with the team that owns it and when it was last checked.
 *
 * Sprocket quotes these word for word and says "Not sure – ask <team>" when the
 * sheet has nothing, so a missing fact is safer than a wrong one.
 */

const QUESTION_MAX = 160;
const ANSWER_MAX = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

const EMPTY: SprocketFactInput = { topic: 'delivery', question: '', answer: '', ownerTeam: 'operations' };

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
export const isStale = (iso: string, staleDays: number, now = Date.now()) => now - new Date(iso).getTime() > staleDays * DAY_MS;

function FactForm({
  initial, topics, busy, onSave, onCancel, submitLabel,
}: {
  initial: SprocketFactInput;
  topics: { value: FactTopic; label: string }[];
  busy: boolean;
  onSave: (v: SprocketFactInput) => void;
  onCancel?: () => void;
  submitLabel: string;
}) {
  const [v, setV] = useState<SprocketFactInput>(initial);
  const set = <K extends keyof SprocketFactInput>(k: K, value: SprocketFactInput[K]) => setV((x) => ({ ...x, [k]: value }));
  const valid = v.question.trim() && v.answer.trim();
  const submit = (e: FormEvent) => { e.preventDefault(); if (valid) onSave({ ...v, question: v.question.trim(), answer: v.answer.trim() }); };

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">
        <span className="mb-1 block font-medium text-gray-700">Topic</span>
        <select value={v.topic} onChange={(e) => set('topic', e.target.value as FactTopic)} className="w-full rounded-md border border-gray-300 px-2 py-1.5">
          {topics.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </label>
      <label className="text-sm">
        <span className="mb-1 block font-medium text-gray-700">Owner team</span>
        <select value={v.ownerTeam} onChange={(e) => set('ownerTeam', e.target.value)} className="w-full rounded-md border border-gray-300 px-2 py-1.5">
          {STAFF_TEAM_OPTIONS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </label>
      <label className="text-sm sm:col-span-2">
        <span className="mb-1 block font-medium text-gray-700">Customer&apos;s question</span>
        <input
          value={v.question}
          maxLength={QUESTION_MAX}
          onChange={(e) => set('question', e.target.value)}
          placeholder="e.g. How long does delivery take to Kochi?"
          className="w-full rounded-md border border-gray-300 px-2 py-1.5"
        />
      </label>
      <label className="text-sm sm:col-span-2">
        <span className="mb-1 block font-medium text-gray-700">One-line answer to read out</span>
        <textarea
          value={v.answer}
          maxLength={ANSWER_MAX}
          rows={2}
          onChange={(e) => set('answer', e.target.value)}
          placeholder="e.g. 2–4 working days in Kerala, 4–7 days elsewhere. Free above ₹999."
          className="w-full resize-none rounded-md border border-gray-300 px-2 py-1.5"
        />
        <span className="mt-0.5 block text-right text-xs text-gray-400">{v.answer.length}/{ANSWER_MAX}</span>
      </label>
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" disabled={!valid || busy}
          className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {submitLabel}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="rounded-md px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100">Cancel</button>
        )}
      </div>
    </form>
  );
}

export default function SprocketFactsAdmin() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: sprocketKeys.facts(), queryFn: getFacts });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Server-confirmed: the list refreshes from the server after every change.
  const done = () => { setError(null); qc.invalidateQueries({ queryKey: sprocketKeys.facts() }); };
  const fail = (e: unknown) => setError(errorMessage(e, 'Could not save. Please try again.'));
  const create = useMutation({ mutationFn: createFact, onSuccess: () => { setAdding(false); done(); }, onError: fail });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<SprocketFactInput> }) => updateFact(id, body),
    onSuccess: () => { setEditing(null); done(); },
    onError: fail,
  });
  const checked = useMutation({ mutationFn: markFactChecked, onSuccess: done, onError: fail });
  const remove = useMutation({ mutationFn: deleteFact, onSuccess: done, onError: fail });

  const sheet = q.data;
  const topicLabel = (t: FactTopic) => sheet?.topics.find((x) => x.value === t)?.label ?? t;
  const busy = create.isPending || update.isPending || checked.isPending || remove.isPending;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Sprocket facts</h1>
          <p className="max-w-2xl text-sm text-gray-500">
            Short answers Sprocket gives sales executives on a customer call. Sprocket only repeats what is here — if a question
            is not covered, it says &ldquo;Not sure – ask&rdquo; the owner team. Keep each answer to one line.
          </p>
        </div>
        <Link href="/admin/sprocket" className="text-sm text-sky-700 hover:underline">Back to Sprocket</Link>
      </header>

      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {q.isPending ? (
        <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : q.isError || !sheet ? (
        <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load the facts.')}</p>
      ) : (
        <>
          <section className="rounded-xl border border-gray-200 bg-white p-4">
            {adding ? (
              <FactForm initial={EMPTY} topics={sheet.topics} busy={create.isPending} submitLabel="Add fact"
                onSave={(v) => create.mutate(v)} onCancel={() => setAdding(false)} />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-gray-600">{sheet.facts.length} of {sheet.max} facts</p>
                <button type="button" onClick={() => setAdding(true)} disabled={sheet.facts.length >= sheet.max}
                  className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50">
                  <Plus className="h-4 w-4" aria-hidden="true" /> Add a fact
                </button>
              </div>
            )}
          </section>

          {sheet.facts.length === 0 ? (
            <p className="rounded-xl border border-dashed border-gray-300 bg-white p-6 text-center text-sm text-gray-500">
              No facts yet. Start with delivery time, cash on delivery, returns, warranty, fitting and store hours.
            </p>
          ) : (
            <ul className="space-y-2" aria-label="Facts">
              {sheet.facts.map((f: SprocketFact) => {
                const stale = isStale(f.lastCheckedAt, sheet.staleDays);
                return (
                  <li key={f.id} className={`rounded-xl border bg-white p-3 ${f.active ? 'border-gray-200' : 'border-dashed border-gray-300 opacity-70'}`}>
                    {editing === f.id ? (
                      <FactForm initial={f} topics={sheet.topics} busy={update.isPending} submitLabel="Save"
                        onSave={(v) => update.mutate({ id: f.id, body: v })} onCancel={() => setEditing(null)} />
                    ) : (
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                            {topicLabel(f.topic)} · {STAFF_TEAM_LABELS[f.ownerTeam as keyof typeof STAFF_TEAM_LABELS] ?? f.ownerTeam}
                            {!f.active && ' · hidden from Sprocket'}
                          </p>
                          <p className="mt-0.5 text-sm font-medium text-gray-900">{f.question}</p>
                          <p className="text-sm text-gray-700">{f.answer}</p>
                          <p className={`mt-1 text-xs ${stale ? 'font-medium text-amber-700' : 'text-gray-400'}`}>
                            Checked {fmtDate(f.lastCheckedAt)}{stale && ` — over ${sheet.staleDays} days ago, please re-check`}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-1">
                          <button type="button" disabled={busy} onClick={() => checked.mutate(f.id)}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Still true
                          </button>
                          <button type="button" disabled={busy} onClick={() => update.mutate({ id: f.id, body: { active: !f.active } })}
                            className="rounded-md px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 disabled:opacity-50">
                            {f.active ? 'Hide' : 'Show'}
                          </button>
                          <button type="button" disabled={busy} onClick={() => setEditing(f.id)} aria-label={`Edit: ${f.question}`}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-sky-700 hover:bg-sky-50 disabled:opacity-50">
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit
                          </button>
                          <button type="button" disabled={busy} aria-label={`Delete: ${f.question}`}
                            onClick={() => { if (window.confirm('Delete this fact? Sprocket will stop using it at once.')) remove.mutate(f.id); }}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50">
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
