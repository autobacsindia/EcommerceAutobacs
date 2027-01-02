'use client';

import { useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { DateField } from '@/components/ui/DateField';
import { danger, input, primary, secondary } from './styles';
import { dayText, type Journey, type StepInput, type StepName } from './api';

type Form = {
  title: string; save: string; words?: string; must?: boolean; tone?: string;
  date?: string; checklist?: boolean; photos?: boolean; how?: boolean;
};

const MAX_PHOTOS = 8;
const MAX_BYTES = 10 * 1024 * 1024;
const PHOTO = /^image\/(jpeg|png|webp)$/;

/** What each step asks for. The server checks every one of these again. */
const FORMS: Record<StepName, Form> = {
  customer: { title: 'When can the customer come?', save: 'Save the date', date: 'Date the customer agreed to', words: 'Note (optional)' },
  ask: { title: 'Ask GTM for another date', save: 'Ask GTM', words: 'Why, and which days suit the installer', must: true },
  agree: { title: 'Confirm the date with the installer', save: 'The installer agreed', words: 'Note (optional)' },
  before: { title: 'Check the product before dispatch', save: 'Save the check', checklist: true, photos: true, words: 'Note' },
  release: { title: 'Allow sending to the garage now', save: 'Allow it', words: 'Why it may go without the usual steps. Everyone on the order can read this', must: true, tone: danger },
  arrived: { title: 'Product delivered to the installer', save: 'Mark as delivered to the installer', date: 'Date it arrived', words: 'Who received it (optional)' },
  after: { title: 'Check the product with the installer', save: 'Save the check', checklist: true, photos: true, words: 'Note' },
  problem: { title: 'Report a problem with the product', save: 'Report the problem', photos: true, words: 'What is wrong', must: true, tone: danger },
  resolve: { title: 'Close the problem', save: 'Close the problem', how: true, words: 'What was decided, and with whom', must: true },
  fitted: { title: 'Installation completed', save: 'Mark as completed', date: 'Date it was completed', words: 'Note (optional)' },
  handover: { title: 'Vehicle delivered to the customer', save: 'Mark as delivered', date: 'Date the customer got it back', words: 'Note (optional)' },
  undo: { title: 'Take back the last step', save: 'Take it back', words: 'Why', must: true, tone: danger },
};

/** Today in India as YYYY-MM-DD, whatever the computer's own time zone. */
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const label = 'mb-1 block text-xs font-medium text-gray-700';

export default function StepForm({ step, journey, busy, onSave, onCancel }: {
  step: StepName; journey: Journey; busy: boolean; onSave: (body: StepInput, photos: File[]) => void; onCancel: () => void;
}) {
  const id = useId();
  const f = FORMS[step];
  const title = step === 'before' && journey.lifeCycle ? 'Check the product now that it has reached us' : f.title;
  // The goods are already there, so the look before dispatch cannot happen any more: only why it did not.
  const onlyReason = step === 'before' && !!journey.arrived;
  const [skipped, setSkipped] = useState(onlyReason);
  const [date, setDate] = useState(step === 'customer' ? journey.customer?.date ?? '' : today());
  const [note, setNote] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [how, setHow] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [error, setError] = useState('');

  const checking = f.checklist && !skipped;
  const bad = checking && Object.values(answers).includes('problem');

  const pick = (list: FileList | null) => {
    const files = [...photos, ...Array.from(list ?? [])];
    const wrong = files.find((x) => !PHOTO.test(x.type) || x.size > MAX_BYTES);
    if (wrong) return setError(`"${wrong.name}" is not a photo (JPG, PNG or WebP) under 10 MB.`);
    if (files.length > MAX_PHOTOS) return setError(`Add up to ${MAX_PHOTOS} photos.`);
    setError('');
    return setPhotos(files);
  };

  const missing = () => {
    if (f.date && !date) return 'Choose a date.';
    if (checking && journey.checklist.some(({ key }) => !answers[key])) return 'Answer every line of the checklist.';
    if (f.how && !how) return 'Choose how the problem was settled.';
    if ((f.must || skipped || bad) && !note.trim()) return bad ? 'Write what is wrong with the product.' : 'Write the reason.';
    if ((bad || step === 'problem') && !photos.length) return 'Add at least one photo of the problem.';
    if (checking && !photos.length && !note.trim()) return 'Add a photo of the product, or write why there is none.';
    return '';
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const why = missing();
    setError(why);
    if (why) return;
    onSave({
      note: note.trim(),
      ...(f.date ? { date } : {}),
      ...(step === 'agree' ? { date: journey.customer?.date ?? '' } : {}),
      ...(checking ? { answers } : {}),
      ...(skipped ? { skipped: 'true' } : {}),
      ...(f.how ? { how } : {}),
      ...(step === 'undo' ? { what: journey.undo ?? '' } : {}),
    }, checking || step === 'problem' ? photos : []);
  };

  return (
    <form noValidate aria-label={title} className="space-y-3 rounded-lg border border-gray-200 bg-white p-3" onSubmit={submit}>
      <p className="text-sm font-semibold text-gray-900">{title}</p>
      {step === 'agree' && journey.customer?.date && (
        <p className="text-sm text-gray-800">The customer can come on <strong>{dayText(journey.customer.date)}</strong>. Call the installer and confirm this day.</p>
      )}
      {step === 'undo' && journey.undo && (
        <p className="text-sm text-gray-800">This takes back: <strong>{FORMS[journey.undo].title}</strong></p>
      )}
      {onlyReason && <p className="text-sm text-gray-800">The product has already reached the installer, so it can no longer be checked before dispatch. Write why it was not checked.</p>}
      {f.date && (
        <div>
          <label className={label} htmlFor={`${id}-date`}>{f.date}</label>
          <DateField id={`${id}-date`} className={input} value={date} onChange={setDate} />
        </div>
      )}
      {checking && (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
          {journey.checklist.map(({ key, label: text }) => (
            <li key={key}>
              <fieldset className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <legend className="float-left mr-auto text-sm text-gray-900">{text}</legend>
                <span className="flex gap-2">
                  {(['ok', 'problem'] as const).map((v) => (
                    <label key={v} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold focus-within:ring-2 focus-within:ring-blue-300 ${answers[key] === v
                      ? (v === 'ok' && 'border-green-600 bg-green-50 text-green-800') || 'border-red-600 bg-red-50 text-red-700'
                      : 'border-gray-300 bg-white text-gray-700'}`}>
                      <input type="radio" className="sr-only" name={`${id}-${key}`} checked={answers[key] === v} onChange={() => setAnswers((a) => ({ ...a, [key]: v }))} />
                      {v === 'ok' ? 'Good' : 'Problem'}
                    </label>
                  ))}
                </span>
              </fieldset>
            </li>
          ))}
        </ul>
      )}
      {f.how && (
        <fieldset className="space-y-2">
          <legend className={label}>How was it settled?</legend>
          {[['fine', 'The product can be fitted as it is, or was repaired'], ['replaced', 'A replacement is coming. The checks start again']].map(([v, text]) => (
            <label key={v} className="flex cursor-pointer items-start gap-2 text-sm text-gray-900">
              <input type="radio" className="mt-1" name={`${id}-how`} checked={how === v} onChange={() => setHow(v)} /> {text}
            </label>
          ))}
        </fieldset>
      )}
      {((checking && f.photos) || step === 'problem') && (
        <div>
          <label className={label} htmlFor={`${id}-photos`}>Photos ({photos.length} of {MAX_PHOTOS})</label>
          <input id={`${id}-photos`} type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={busy}
            className="block w-full text-xs text-gray-700 file:mr-3 file:rounded-lg file:border-0 file:bg-gray-100 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-gray-800"
            onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
          {photos.length > 0 && (
            <ul className="mt-2 space-y-1">
              {photos.map((p, i) => (
                <li key={`${p.name}-${p.size}-${i}`} className="flex items-center justify-between gap-2 text-xs text-gray-800">
                  <span className="min-w-0 truncate">{p.name}</span>
                  <button type="button" disabled={busy} className="shrink-0 font-semibold text-red-700 hover:underline" aria-label={`Remove ${p.name}`} onClick={() => setPhotos(photos.filter((_, x) => x !== i))}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div>
        <label className={label} htmlFor={`${id}-note`}>{skipped ? 'Why was it not checked before dispatch?' : (bad && 'What is wrong') || f.words}</label>
        <textarea id={`${id}-note`} className={input} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {step === 'before' && !onlyReason && !journey.lifeCycle && (
        <label className="flex cursor-pointer items-start gap-2 text-sm text-gray-800">
          <input type="checkbox" className="mt-1" checked={skipped} onChange={(e) => setSkipped(e.target.checked)} />
          It could not be checked before dispatch
        </label>
      )}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={f.tone ?? primary}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} {f.save}</button>
        <button type="button" disabled={busy} className={secondary} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
