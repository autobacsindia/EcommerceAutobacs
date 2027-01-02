'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Hand, PhoneCall } from 'lucide-react';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { useFeature } from '@/lib/features/useFeature';
import { errorMessage } from '@/components/staff/sales/types';
import { dayText } from '@/components/installerRequests/api';
import { primary, secondary } from '@/components/installerRequests/styles';
import { lifeCycleApi } from './api';
import CallForm from './CallForm';
import FeedbackForm from './FeedbackForm';
import ReleaseForm from './ReleaseForm';

type Change = () => ReturnType<typeof lifeCycleApi.get>;

/**
 * The customer call and the handover date on an order, for everyone who can open it.
 * Shows nothing while the life cycle is switched off, or on an order from before it.
 */
export default function LifeCycleCard({ orderId }: { orderId: string }) {
  const on = useFeature('team-panel', 'life-cycle', false);
  return on ? <Card orderId={orderId} /> : null;
}

function Card({ orderId }: { orderId: string }) {
  const queryClient = useQueryClient();
  const key = staffKeys.lifeCycle(orderId);
  const [open, setOpen] = useState<'call' | 'release' | 'feedback' | null>(null);
  const [error, setError] = useState('');
  const q = useQuery({ queryKey: key, queryFn: () => lifeCycleApi.get(orderId), retry: 1, refetchInterval: 60_000 });

  const sending = useRef(false);
  const change = useMutation({
    mutationFn: (run: Change) => run(),
    onSuccess: (res) => {
      setOpen(null);
      setError('');
      queryClient.setQueryData(key, res);
      queryClient.invalidateQueries({ queryKey: staffKeys.customerCalls() });
      queryClient.invalidateQueries({ queryKey: staffKeys.orderInstaller(orderId) }); // "fitting: yes" marks it
      queryClient.invalidateQueries({ queryKey: staffKeys.installerRequests() });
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

  if (q.isPending) return <p className="text-xs text-gray-500">Loading the customer call…</p>;
  if (q.isError && !q.data) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-red-700">
        Could not load the customer call.
        <button type="button" className={secondary} onClick={() => q.refetch()}>Try again</button>
      </p>
    );
  }
  const data = q.data?.lifeCycle;
  if (!data) return null;

  const { call } = data;
  const close = () => { setOpen(null); setError(''); };
  const toCall = data.waiting.find((w) => w.key === 'call');
  return (
    <section aria-label="Customer call" className={`space-y-3 rounded-lg border p-3 text-sm ${call ? 'border-gray-200 bg-gray-50' : 'border-amber-200 bg-amber-50/60'}`}>
      {call ? (
        <>
          <p className="flex items-center gap-2 font-semibold text-gray-900"><CalendarCheck className="h-4 w-4 shrink-0 text-green-700" aria-hidden /> Handover on {dayText(call.handoverDate)}</p>
          <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-x-4 gap-y-2">
            <div><dt className="text-xs text-gray-500">What the customer needs</dt><dd className="whitespace-pre-wrap break-words text-gray-900">{call.needs}</dd></div>
            <div><dt className="text-xs text-gray-500">Fitting</dt><dd className="text-gray-900">{call.fitting ? 'Yes, we arrange it' : 'Not needed'}</dd></div>
          </dl>
          <p className="text-xs text-gray-500">Called by {call.by} · {formatDateTimeIST(call.at)}</p>
        </>
      ) : (
        <p className="flex items-center gap-2 font-semibold text-gray-900"><PhoneCall className="h-4 w-4 shrink-0 text-amber-700" aria-hidden /> {toCall || data.can.call ? 'The customer has not been called yet' : 'No customer call was recorded'}</p>
      )}
      {!call && toCall && !data.can.call && <p className="text-xs text-gray-700">GTM is calling the customer. The handover date will show here.</p>}
      {data.held && (
        <p className="flex items-start gap-2 rounded-lg border border-red-200 bg-white p-2 text-sm text-red-800"><Hand className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Do not dispatch yet. {data.held}</p>
      )}
      {data.release && <p className="break-words text-xs text-gray-700"><span className="font-medium">Dispatch allowed before the call</span> by {data.release.by} · {formatDateTimeIST(data.release.at)}: {data.release.reason}</p>}
      {data.feedback && (
        <p className={`break-words text-sm ${data.feedback.result === 'good' ? 'text-green-800' : 'text-red-800'}`}>
          <span className="font-medium">{data.feedback.result === 'good' ? 'The customer is happy' : 'The customer reported a problem'}</span>{data.feedback.note && `: ${data.feedback.note}`}
          <span className="block text-xs text-gray-500">{data.feedback.by} · {formatDateTimeIST(data.feedback.at)}</span>
        </p>
      )}
      {open === 'feedback' && data.can.feedback
        ? <FeedbackForm busy={change.isPending} onSave={(requestId, answer) => send(() => lifeCycleApi.feedback(orderId, data.rev, requestId, answer))} onCancel={close} />
        : open === null && data.can.feedback && <button type="button" className={`${primary} mr-2`} onClick={() => setOpen('feedback')}>Record how it went</button>}
      {open === 'call' && data.can.call
        ? <CallForm call={call} busy={change.isPending} onSave={(requestId, answers) => send(() => lifeCycleApi.call(orderId, data.rev, requestId, answers))} onCancel={close} />
        : open === null && data.can.call && <button type="button" className={call ? secondary : primary} onClick={() => setOpen('call')}>{call ? 'Change' : 'Record the call'}</button>}
      {open === 'release' && data.can.release
        ? <ReleaseForm busy={change.isPending} onSave={(requestId, reason) => send(() => lifeCycleApi.release(orderId, data.rev, requestId, reason))} onCancel={close} />
        : open === null && data.can.release && <button type="button" className={`${secondary} ${data.can.call ? 'ml-2' : ''}`} onClick={() => setOpen('release')}>Allow dispatch without the call</button>}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {data.history.length > 1 && (
        <details className="text-xs text-gray-600">
          <summary className="cursor-pointer select-none py-1 font-medium text-gray-700">History ({data.history.length})</summary>
          <ul className="mt-1 space-y-1.5 border-l-2 border-gray-200 pl-3">
            {data.history.map((h, i) => (
              <li key={`${h.at}-${i}`}>
                <span className="font-medium text-gray-900">{h.action}</span> · {h.by} · {formatDateTimeIST(h.at)}
                {h.note && <span className="block whitespace-pre-wrap break-words">{h.note}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
