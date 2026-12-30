'use client';

import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { staffKeys } from '@/hooks/queries/keys';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { errorMessage } from '@/components/staff/sales/types';
import { orderInstallerApi, type CustomerMessage, type Wording, type Wordings } from './api';
import { input, primary, secondary } from './styles';

const KINDS: { key: keyof Wordings; title: string; hint: string }[] = [
  { key: 'first', title: 'When the date is confirmed', hint: 'Sent once, after the customer and the installer have both agreed.' },
  { key: 'changed', title: 'When something changes', hint: 'Sent if the date, the place or the installer changes after that.' },
];
const label = 'mb-1 block text-xs font-medium text-gray-700';

function Editor({ data }: { data: CustomerMessage }) {
  const id = useId();
  const queryClient = useQueryClient();
  const [wording, setWording] = useState<Wordings>(data.wording);
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => orderInstallerApi.saveMessage(data.rev, wording),
    onSuccess: (res) => {
      setError('');
      queryClient.setQueryData(staffKeys.installerMessage(), res);
      showActionMessage({ id: 'installer-message', title: 'The installation email wording is saved', next: res.message.on ? 'New emails use it from now on.' : 'Nothing is sent until the switch is turned on.' });
    },
    onError: (e) => setError(errorMessage(e, 'That did not save. Please try again.')),
  });
  const set = (k: keyof Wordings, patch: Partial<Wording>) => setWording((w) => ({ ...w, [k]: { ...w[k], ...patch } }));
  // The same filling-in the server does, with made-up details.
  const fill = (text: string) => data.words.reduce((t, w) => t.replaceAll(`{${w.key}}`, w.sample), text);

  return (
    <form className="space-y-5" aria-label="Installation email" onSubmit={(e) => { e.preventDefault(); if (!save.isPending) save.mutate(); }}>
      <p className={`rounded-lg p-3 text-sm ${data.on ? 'bg-green-50 text-green-900' : 'bg-yellow-50 text-yellow-900'}`}>
        {data.on ? 'On: customers are emailed automatically.' : 'Off: nothing is sent to customers. Turn on “Installation date email” in Feature switches when you are happy with the wording.'}
      </p>
      <div>
        <p className={label}>We fill in these words. Keep the brackets.</p>
        <ul className="grid gap-x-4 gap-y-1 text-xs text-gray-700 sm:grid-cols-2">
          {data.words.map((w) => <li key={w.key}><code className="font-semibold text-gray-900">{`{${w.key}}`}</code> {w.label}{w.must && ' (needed)'}</li>)}
        </ul>
      </div>
      {KINDS.map(({ key, title, hint }) => (
        <fieldset key={key} className="space-y-3 border-t border-gray-200 pt-4">
          <legend className="sr-only">{title}</legend>
          <div>
            <p className="text-sm font-semibold text-gray-900">{title}</p>
            <p className="text-xs text-gray-600">{hint}</p>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <div>
                <label className={label} htmlFor={`${id}-${key}-s`}>Subject</label>
                <input id={`${id}-${key}-s`} className={input} maxLength={150} value={wording[key].subject} onChange={(e) => set(key, { subject: e.target.value })} />
              </div>
              <div>
                <label className={label} htmlFor={`${id}-${key}-b`}>Message</label>
                <textarea id={`${id}-${key}-b`} className={input} rows={14} maxLength={2000} value={wording[key].body} onChange={(e) => set(key, { body: e.target.value })} />
              </div>
              <button type="button" className={secondary} onClick={() => set(key, data.standard[key])}>Use the standard wording</button>
            </div>
            <div role="group" aria-label={`Example: ${title}`} className="min-w-0 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-900">
              <p className="text-xs text-gray-600">Example, with made-up details</p>
              <p className="mt-2 break-words font-semibold">{fill(wording[key].subject)}</p>
              <p className="mt-2 whitespace-pre-wrap break-words">{fill(wording[key].body)}</p>
            </div>
          </div>
        </fieldset>
      ))}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={save.isPending} className={primary}>{save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} Save the wording</button>
    </form>
  );
}

/** Admin: the wording of the email a customer gets about their installation date, with an example beside it. */
export default function CustomerMessageEditor() {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: staffKeys.installerMessage(), queryFn: orderInstallerApi.message, enabled: open });
  return (
    <section className="mt-8 rounded-xl border border-gray-200 bg-white p-4">
      <button type="button" aria-expanded={open} className={secondary} onClick={() => setOpen(!open)}>{open ? 'Close the customer email' : 'Customer email: read or change the wording'}</button>
      {open && (
        <div className="mt-4">
          {q.isPending && <p className="text-sm text-gray-500">Loading…</p>}
          {q.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load the wording.')}</p>}
          {q.data && <Editor key={q.data.message.rev} data={q.data.message} />}
        </div>
      )}
    </section>
  );
}
