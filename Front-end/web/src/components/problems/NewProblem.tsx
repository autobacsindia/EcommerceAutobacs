'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Paperclip } from 'lucide-react';
import { errorMessage } from '@/components/staff/sales/types';
import { FileChip, kindOf, pickFiles } from '@/components/tasks/media';
import { TASK_FILE_ACCEPT } from '@/components/tasks/types';
import { useCreateProblem } from './hooks';
import { newProblemClientId } from './types';

export const TITLE_MAX = 200;
export const TEXT_MAX = 5000;
const FILES_PER_UPLOAD = 10;

export const fieldClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

/** Report a problem: a title, what happened, and photos or files if they help. */
export default function NewProblem({ base }: { base: string }) {
  const router = useRouter();
  const create = useCreateProblem();
  const fileInput = useRef<HTMLInputElement>(null);
  const clientId = useRef(newProblemClientId());
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState('');
  const ready = !!title.trim() && !create.isPending;

  const attach = (incoming: File[]) => {
    const picked = pickFiles(incoming, FILES_PER_UPLOAD - files.length, setError, files.reduce((n, f) => n + f.size, 0));
    if (picked.length) setFiles((all) => [...all, ...picked]);
  };

  const submit = async () => {
    if (!ready) return;
    setError('');
    try {
      const problem = await create.mutateAsync({ title: title.trim(), description: description.trim(), files, clientId: clientId.current });
      router.push(`${base}/${problem.id}`);
    } catch (e) {
      setError(errorMessage(e, 'Could not save the problem. Please try again.'));
    }
  };

  return (
    <div className="max-w-2xl">
      <h1 className="mb-1 text-2xl font-bold text-gray-900">Report a problem</h1>
      <p className="mb-5 text-sm text-gray-600">Only you, your team head and the admin see it until it is solved. Once solved, everyone can learn from it.</p>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-gray-800">Title</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={TITLE_MAX}
            required
            placeholder="e.g. Courier pickup keeps failing for Kochi orders"
            className={fieldClass}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-gray-800">What is happening?</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={TEXT_MAX}
            rows={5}
            placeholder="What went wrong, when, and what it affects."
            className={fieldClass}
          />
        </label>
        <div>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            accept={TASK_FILE_ACCEPT}
            aria-label="Attach photos or files"
            onChange={(e) => { const picked = Array.from(e.target.files ?? []); e.target.value = ''; attach(picked); }}
          />
          {files.length > 0 && (
            <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Files to attach">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="max-w-full">
                  <FileChip file={{ url: '#', name: f.name, mime: f.type, size: f.size, kind: kindOf(f) }} onRemove={() => setFiles((all) => all.filter((_, j) => j !== i))} />
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={files.length >= FILES_PER_UPLOAD}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            <Paperclip aria-hidden className="h-4 w-4" />Add photos or files
          </button>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Link href={base} className="rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">Cancel</Link>
          <button type="submit" disabled={!ready} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-40">
            {create.isPending ? (files.length ? 'Uploading…' : 'Saving…') : 'Report problem'}
          </button>
        </div>
      </form>
    </div>
  );
}
