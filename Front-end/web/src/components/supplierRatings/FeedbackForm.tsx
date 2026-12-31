'use client';

import { useId, useState } from 'react';
import { Loader2, Star } from 'lucide-react';
import { errorMessage } from '@/components/payments/api';
import type { FeedbackEntry, FeedbackInput, FeedbackOptions } from './api';

const field = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const WORDS = ['', 'Very poor', 'Poor', 'Okay', 'Good', 'Very good'];

/** One thing to rate: five stars, or "Can't say". Real radio buttons, so it works by keyboard. */
function StarRow({ label, value, onChange }: { label: string; value: number | null | undefined; onChange: (v: number | null) => void }) {
  const name = useId();
  return (
    <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <legend className="float-left w-36 text-sm font-medium text-gray-800">{label}</legend>
      <div className="flex">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="cursor-pointer rounded p-1 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500">
            <input type="radio" className="sr-only" name={name} checked={value === n} onChange={() => onChange(n)}
              aria-label={`${label}: ${n} out of 5, ${WORDS[n]}`} />
            <Star aria-hidden className={`h-6 w-6 ${value && n <= value ? 'fill-amber-400 text-amber-500' : 'text-gray-300 hover:text-amber-400'}`} />
          </label>
        ))}
      </div>
      <label className="inline-flex cursor-pointer items-center gap-1.5 text-sm text-gray-600">
        <input type="radio" name={name} checked={value === null} onChange={() => onChange(null)} aria-label={`${label}: can't say`} /> Can&rsquo;t say
      </label>
      <span className="text-xs text-gray-500">{value ? WORDS[value] : ''}</span>
    </fieldset>
  );
}

/** Give feedback, or correct an entry (`entry`), which also asks why. */
export default function FeedbackForm({ supplierName, options, entry, onSave, onCancel }: {
  supplierName: string;
  options: FeedbackOptions;
  entry?: FeedbackEntry;
  onSave: (body: FeedbackInput, reason: string) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const [scores, setScores] = useState<Record<string, number | null>>(() => Object.fromEntries((entry?.scores ?? []).map((s) => [s.key, s.score])));
  const [problems, setProblems] = useState<string[]>(() => (entry?.problems ?? []).map((p) => p.key));
  const [comment, setComment] = useState(entry?.comment ?? '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const low = Object.values(scores).some((v) => v != null && v <= 2);
  const mustExplain = low || problems.length > 0;

  function problem() {
    const open = options.criteria.filter((c) => scores[c.key] === undefined);
    if (open.length) return `Choose stars or “Can’t say” for: ${open.map((c) => c.label).join(', ')}.`;
    if (options.criteria.every((c) => scores[c.key] === null)) return 'Rate at least one thing.';
    if (mustExplain && comment.trim().length < 3) return 'Write what went wrong. A low score or a problem needs a comment.';
    if (entry && reason.trim().length < 3) return 'Say why you are correcting it.';
    return '';
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const wrong = problem();
    setError(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      await onSave({ scores, problems, comment: comment.trim() }, reason.trim());
    } catch (err) {
      setError(errorMessage(err, 'Could not save it. Check your connection and press Save again. It is never saved twice.'));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label={`${entry ? 'Correct feedback' : 'Feedback'} for ${supplierName}`} className="space-y-4 rounded-lg border border-blue-200 bg-blue-50/40 p-4">
      <div className="space-y-2">
        {options.criteria.map((c) => (
          <StarRow key={c.key} label={c.label} value={scores[c.key]} onChange={(v) => setScores((s) => ({ ...s, [c.key]: v }))} />
        ))}
      </div>
      <fieldset>
        <legend className="text-sm font-medium text-gray-800">Any problem? <span className="font-normal text-gray-500">Tick what happened, or leave empty.</span></legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {options.problems.map((p) => (
            <label key={p.key} className="inline-flex items-center gap-1.5 text-sm text-gray-700">
              <input type="checkbox" className="h-4 w-4 rounded border-gray-300" checked={problems.includes(p.key)}
                onChange={() => setProblems((list) => (list.includes(p.key) ? list.filter((x) => x !== p.key) : [...list, p.key]))} />
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block text-sm font-medium text-gray-800">Comment {!mustExplain && <span className="font-normal text-gray-500">(optional)</span>}
        <textarea className={field} rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)}
          placeholder="e.g. Right product, but the box was crushed and one bolt was missing" />
      </label>
      {entry && (
        <label className="block text-sm font-medium text-gray-800">Why are you correcting it?
          <input className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I rated the wrong order" />
          <span className="mt-1 block text-xs font-normal text-gray-500">The earlier version stays in the history.</span>
        </label>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} {entry ? 'Save correction' : 'Save feedback'}
        </button>
        {onCancel && <button type="button" onClick={onCancel} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">Cancel</button>}
      </div>
    </form>
  );
}
