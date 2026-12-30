'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { DateField } from '@/components/ui/DateField';
import { staffKeys } from '@/hooks/queries/keys';
import { orderInstallerApi, readablePhone, type DetailsInput, type InstallerRequest, type InstallerStatus, type ListedInstaller } from './api';
import { input, primary, secondary } from './styles';

const STEPS: { value: InstallerStatus; label: string }[] = [
  { value: 'needed', label: 'Still looking' },
  { value: 'found', label: 'Found' },
  { value: 'done', label: 'Fitting done' },
];
const label = 'mb-1 block text-xs font-medium text-gray-700';

/** Pick one from Operations' own installer list, to save typing. */
function ListedPicker({ onPick }: { onPick: (i: ListedInstaller) => void }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  const found = useQuery({
    queryKey: staffKeys.listedInstallers(q),
    queryFn: () => orderInstallerApi.searchListed(q),
    enabled: q.length >= 2,
  });
  const items = found.data?.items ?? [];
  return (
    <div className="sm:col-span-2">
      <label className={label} htmlFor="listed-installer">Find in our installer list (optional)</label>
      <input id="listed-installer" className={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, city or pincode" autoComplete="off" />
      {q.length >= 2 && (
        <div className="mt-1 rounded-lg border border-gray-200 bg-white" aria-live="polite">
          {found.isPending && <p className="p-2 text-xs text-gray-500">Searching…</p>}
          {found.isError && <p className="p-2 text-xs text-red-700">Could not search the list. You can type the details below.</p>}
          {found.isSuccess && items.length === 0 && <p className="p-2 text-xs text-gray-600">Not on our list. Type the details below.</p>}
          {items.length > 0 && (
            <ul className="max-h-48 divide-y divide-gray-100 overflow-y-auto">
              {items.map((i) => (
                <li key={i._id}>
                  <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-gray-50" onClick={() => { onPick(i); setText(''); setQ(''); }}>
                    <span className="font-medium text-gray-900">{i.name}</span>
                    <span className="block text-xs text-gray-600">{[i.city, i.phone && readablePhone(i.phone)].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** Operations: where the search is up to, and who the installer is. Only the name is needed. */
export default function InstallerDetailsForm({ request, journey = false, busy, onSave, onCancel }: {
  request: InstallerRequest; /** The date and "done" have their own steps then. */ journey?: boolean; busy: boolean; onSave: (d: DetailsInput) => void; onCancel: () => void;
}) {
  const was = request.installer;
  const [form, setForm] = useState<DetailsInput>({
    // They opened this to write an installer down, so start there.
    status: request.status === 'needed' ? 'found' : request.status,
    name: was?.name ?? '', phone: readablePhone(was?.phone ?? ''), place: was?.place ?? '', date: was?.date ?? '',
    note: request.operationsNote, ...(journey ? { workshop: was?.workshop ?? '', address: was?.address ?? '' } : {}), installerId: was?.installerId ?? null,
  });
  const set = (patch: Partial<DetailsInput>) => setForm((f) => ({ ...f, ...patch }));
  const naming = form.status !== 'needed';

  return (
    <form className="space-y-3 rounded-lg border border-gray-200 bg-white p-3" aria-label="Installer details"
      onSubmit={(e) => { e.preventDefault(); if (!busy) onSave(form); }}>
      <fieldset>
        <legend className={label}>Where is it up to?</legend>
        <div className="flex flex-wrap gap-2">
          {STEPS.filter((s) => !journey || s.value !== 'done' || request.status === 'done').map((s) => (
            <label key={s.value} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold focus-within:ring-2 focus-within:ring-blue-300 ${form.status === s.value ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-gray-300 bg-white text-gray-700'}`}>
              <input type="radio" name="installer-status" className="sr-only" checked={form.status === s.value} onChange={() => set({ status: s.value })} />
              {s.label}
            </label>
          ))}
        </div>
      </fieldset>

      {naming ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <ListedPicker onPick={(i) => set({
            installerId: i._id, name: i.name, phone: readablePhone(i.phone ?? ''),
            ...(journey
              ? { workshop: i.name.slice(0, 120), address: [i.address, i.city, i.state].filter(Boolean).join(', ').slice(0, 300) }
              : { place: [i.address, i.city, i.state].filter(Boolean).join(', ').slice(0, 200) }),
          })} />
          <div>
            <label className={label} htmlFor="installer-name">Installer&rsquo;s name</label>
            {/* A name typed over a chosen one is no longer that installer. */}
            <input id="installer-name" className={input} required maxLength={120} value={form.name} onChange={(e) => set({ name: e.target.value, installerId: null })} />
          </div>
          <div>
            <label className={label} htmlFor="installer-phone">Phone (optional)</label>
            <input id="installer-phone" className={input} type="tel" inputMode="tel" maxLength={20} value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
          </div>
          <div>
            <label className={label} htmlFor="installer-place">{journey ? 'Where the customer brings the vehicle' : 'Place (optional)'}</label>
            <input id="installer-place" className={input} maxLength={200} value={form.place} onChange={(e) => set({ place: e.target.value })} />
          </div>
          {journey ? (<>
            <div>
              <label className={label} htmlFor="installer-workshop">Workshop name (optional)</label>
              <input id="installer-workshop" className={input} maxLength={120} value={form.workshop} onChange={(e) => set({ workshop: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="installer-address">Workshop address (this or the place above is needed before the date is confirmed)</label>
              <input id="installer-address" className={input} maxLength={300} value={form.address} onChange={(e) => set({ address: e.target.value })} />
            </div>
          </>) : <div>
            <label className={label} htmlFor="installer-date">Fitting date (optional)</label>
            <DateField id="installer-date" className={input} value={form.date} onChange={(date) => set({ date })} />
          </div>}
        </div>
      ) : was && (
        <p className="text-xs text-amber-900">{was.name} will be cleared from this order. The name stays in the history.</p>
      )}

      <div>
        <label className={label} htmlFor="installer-note">Note (optional)</label>
        <textarea id="installer-note" className={input} rows={2} maxLength={500} value={form.note} onChange={(e) => set({ note: e.target.value })}
          placeholder={naming ? 'Charges agreed, timing, anything the team should know' : 'Who you have called so far'} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primary}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} Save</button>
        <button type="button" disabled={busy} className={secondary} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
