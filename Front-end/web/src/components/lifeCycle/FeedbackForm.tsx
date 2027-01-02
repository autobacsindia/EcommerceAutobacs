'use client';

import { useId, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { input, primary, secondary } from '@/components/installerRequests/styles';
import { newRequestId, type FeedbackInput } from './api';

/** What the customer said after the handover. The server checks it again. */
export default function FeedbackForm({ busy, onSave, onCancel }: {
  busy: boolean; onSave: (requestId: string, answer: FeedbackInput) => void; onCancel: () => void;
}) {
  const id = useId();
  const [result, setResult] = useState<FeedbackInput['result'] | ''>('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const sent = useRef({ key: '', id: '' });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!result) return setError('Choose how it went.');
    if (result === 'problem' && !note.trim()) return setError('Write what the problem is, so Operations can sort it out.');
    setError('');
    const answer = { result, note: note.trim() };
    const key = JSON.stringify(answer);
    if (sent.current.key !== key) sent.current = { key, id: newRequestId() };
    return onSave(sent.current.id, answer);
  };
  return (
    <form noValidate aria-label="How it went" className="space-y-3 rounded-lg border border-gray-200 bg-white p-3" onSubmit={submit}>
      <fieldset>
        <legend className="mb-1 block text-xs font-medium text-gray-700">What did the customer say?</legend>
        <div className="flex flex-wrap gap-4">
          {([['good', 'All good'], ['problem', 'There is a problem']] as const).map(([v, text]) => (
            <label key={v} className="flex cursor-pointer items-center gap-2 text-sm text-gray-900">
              <input type="radio" name={`${id}-result`} checked={result === v} onChange={() => setResult(v)} /> {text}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor={`${id}-note`} className="mb-1 block text-xs font-medium text-gray-700">{result === 'problem' ? 'What is the problem?' : 'In their words (optional)'}</label>
        <textarea id={`${id}-note`} className={input} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {result === 'good' && <p className="text-xs text-gray-700">Happy customer? Ask for a Google review too, from Reviews in the sales inbox.</p>}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primary}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} Save</button>
        <button type="button" disabled={busy} className={secondary} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
