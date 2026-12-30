'use client';

import { useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Pencil, Phone, Wrench } from 'lucide-react';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { errorMessage } from '@/components/staff/sales/types';
import { dayText, orderInstallerApi, readablePhone, type OrderInstaller, type StepName } from './api';
import InstallerDetailsForm from './InstallerDetailsForm';
import InstallerMark from './InstallerMark';
import JourneyPanel from './JourneyPanel';
import { stepMessage } from './messages';
import { danger, input, primary, secondary } from './styles';

type Change = () => Promise<{ installer: OrderInstaller }>;
type Open = 'mark' | 'note' | 'remove' | 'details' | null;

/** One text box with Save and Cancel: the note, or why the mark is coming off. */
function WordsForm({ label, start = '', save, tone = primary, busy, onSave, onCancel }: {
  label: string; start?: string; save: string; tone?: string; busy: boolean; onSave: (text: string) => void; onCancel: () => void;
}) {
  const id = useId();
  const [text, setText] = useState(start);
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (!busy) onSave(text.trim()); }}>
      <label htmlFor={id} className="block text-xs font-medium text-gray-700">{label}</label>
      <textarea id={id} className={input} rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={tone}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} {save}</button>
        <button type="button" disabled={busy} className={secondary} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/**
 * "Customer needs an installer" on an order, for everyone who can open it. Anyone
 * marks it; Operations fills in who they found. It is a side note: it never
 * changes the order. With the installer journey on, every step until the vehicle is back
 * with the customer is here too (JourneyPanel).
 */
export default function OrderInstallerCard({ orderId }: { orderId: string }) {
  const queryClient = useQueryClient();
  const key = staffKeys.orderInstaller(orderId);
  const [open, setOpen] = useState<Open>(null);
  const [step, setStep] = useState<StepName | null>(null);
  const [error, setError] = useState('');
  const q = useQuery({ queryKey: key, queryFn: () => orderInstallerApi.get(orderId), retry: 1, refetchInterval: 60_000 });

  const sending = useRef(false);
  const change = useMutation({
    mutationFn: (run: Change) => run(),
    onSuccess: (res) => {
      setOpen(null);
      setStep(null);
      setError('');
      queryClient.setQueryData(key, res);
      queryClient.invalidateQueries({ queryKey: staffKeys.installerRequests() });
      // The marker on the order lists. The open order itself has not changed.
      const self = JSON.stringify(staffKeys.workOrder(orderId));
      queryClient.invalidateQueries({ queryKey: staffKeys.orders(), predicate: (x) => JSON.stringify(x.queryKey) !== self });
    },
    onError: (e) => {
      setError(errorMessage(e, 'That did not save. Please try again.'));
      // Somebody may have changed it meanwhile: show the latest, keep what was typed.
      queryClient.invalidateQueries({ queryKey: key });
    },
    onSettled: () => { sending.current = false; },
  });
  // A double click lands twice before the button greys out; only the first is sent.
  const send = (run: Change) => { if (!sending.current) { sending.current = true; change.mutate(run); } };

  if (q.isPending) return <p className="text-xs text-gray-500">Checking whether an installer is needed…</p>;
  const data = q.data?.installer;
  if (!data) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-red-700">
        Could not load the installer details.
        <button type="button" className={secondary} onClick={() => q.refetch()}>Try again</button>
      </p>
    );
  }

  const { request: r, can, rev } = data;
  const busy = change.isPending;
  const j = data.journey ?? null;
  const start = (what: Open) => { setError(''); setStep(null); setOpen(what); };
  const close = () => start(null);
  const problem = error && <p role="alert" className="text-xs text-red-700">{error}</p>;
  const history = data.history.length > 0 && (
    <details className="text-xs text-gray-600">
      <summary className="cursor-pointer select-none py-1 font-medium text-gray-700">Installer history ({data.history.length})</summary>
      <ul className="mt-1 space-y-1.5 border-l-2 border-gray-200 pl-3">
        {data.history.map((h, i) => (
          <li key={`${h.at}-${i}`}>
            <span className="font-medium text-gray-900">{h.action}</span> · {h.by} · {formatDateTimeIST(h.at)}
            {h.note && <span className="block whitespace-pre-wrap break-words">{h.note}</span>}
          </li>
        ))}
      </ul>
    </details>
  );

  if (!r) {
    if (!can.mark && !history) return null;
    return (
      <section aria-label="Installer" className="space-y-2 text-sm">
        {can.mark && (open === 'mark' ? (
          <div className="rounded-lg border border-orange-200 bg-orange-50/60 p-3">
            <WordsForm label="Anything Operations should know? (optional)" save="Mark: needs an installer" busy={busy}
              onSave={(note) => send(() => orderInstallerApi.mark(orderId, note))} onCancel={close} />
          </div>
        ) : (
          <button type="button" className={secondary} onClick={() => start('mark')}>
            <Wrench className="h-3.5 w-3.5" aria-hidden /> Customer needs an installer
          </button>
        ))}
        {problem}
        {history}
      </section>
    );
  }

  const i = r.installer;
  return (
    <section aria-label="Installer" className="space-y-3 rounded-lg border border-orange-200 bg-orange-50/60 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <InstallerMark status={r.status} />
        <span className="text-xs text-gray-600">Marked by {r.neededBy} · {formatDateTimeIST(r.neededAt)}</span>
      </div>
      {data.waitingForPayment && <p className="text-xs text-amber-900">Operations will see this once the order is paid.</p>}
      {open === 'note' ? (
        <WordsForm label="Note" start={r.note} save="Save note" busy={busy}
          onSave={(note) => send(() => orderInstallerApi.editNote(orderId, rev, note))} onCancel={close} />
      ) : r.note && <p className="whitespace-pre-wrap break-words text-gray-900">{r.note}</p>}

      {open === 'details' ? (
        <InstallerDetailsForm request={r} journey={!!j} busy={busy} onSave={(d) => send(() => orderInstallerApi.record(orderId, rev, d))} onCancel={close} />
      ) : (
        <>
          {i && (
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-4 gap-y-2 rounded-lg bg-white p-3">
              <div><dt className="text-xs text-gray-500">Installer</dt><dd className="break-words font-medium text-gray-900">{i.name}</dd></div>
              {i.phone && (
                <div><dt className="text-xs text-gray-500">Phone</dt>
                  <dd><a href={`tel:${i.phone}`} className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-blue-700 hover:underline"><Phone className="h-3.5 w-3.5" aria-hidden />{readablePhone(i.phone)}</a></dd></div>
              )}
              {i.workshop && <div><dt className="text-xs text-gray-500">Workshop</dt><dd className="break-words text-gray-900">{i.workshop}</dd></div>}
              {i.address && <div><dt className="text-xs text-gray-500">Address</dt><dd className="break-words text-gray-900">{i.address}</dd></div>}
              {i.place && <div><dt className="text-xs text-gray-500">{j ? 'Bring the vehicle to' : 'Place'}</dt><dd className="break-words text-gray-900">{i.place}</dd></div>}
              {i.date && <div><dt className="text-xs text-gray-500">Fitting date</dt><dd className="text-gray-900">{dayText(i.date)}</dd></div>}
            </dl>
          )}
          {r.operationsNote && <p className="whitespace-pre-wrap break-words text-gray-800"><span className="font-medium">Operations:</span> {r.operationsNote}</p>}
          {!i && !can.record && !data.waitingForPayment && <p className="text-xs text-gray-600">Operations is finding an installer. The details will show here.</p>}
        </>
      )}

      {open === 'remove' && (
        <WordsForm label="Why is an installer not needed? (optional)" save="Take the mark off" tone={danger} busy={busy}
          onSave={(reason) => send(() => orderInstallerApi.remove(orderId, rev, reason))} onCancel={close} />
      )}
      {j && open === null && (
        <JourneyPanel orderId={orderId} journey={j} open={step} busy={busy} onOpen={(s) => { setError(''); setStep(s); }}
          onStep={(name, body, photos) => send(() => orderInstallerApi.step(orderId, name, body, rev, photos).then((res) => { showActionMessage(stepMessage(name, res.installer)); return res; }))} />
      )}
      {problem}
      {open === null && step === null && (
        <div className="flex flex-wrap gap-2">
          {can.record && <button type="button" className={i && j ? secondary : primary} onClick={() => start('details')}>{i ? 'Change installer details' : 'Add installer details'}</button>}
          {can.editNote && <button type="button" className={secondary} onClick={() => start('note')}><Pencil className="h-3.5 w-3.5" aria-hidden /> {r.note ? 'Edit note' : 'Add a note'}</button>}
          {can.remove && <button type="button" className={secondary} onClick={() => start('remove')}>Not needed</button>}
        </div>
      )}
      {history}
    </section>
  );
}
