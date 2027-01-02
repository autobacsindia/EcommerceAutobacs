'use client';

import { useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import { formatDateTimeIST } from '@/lib/datetime';
import JourneyStages from './JourneyStages';
import StepForm from './StepForm';
import { teamName } from './messages';
import { danger, primary, secondary } from './styles';
import { dayText, orderInstallerApi, type CheckPhoto, type Journey, type ProductCheck, type ProductProblem, type Signed, type StepInput, type StepName } from './api';

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/** The buttons, in the order the work happens. `strong` when it is the next thing to do. */
const BUTTONS: { step: StepName; text: string; tone?: string }[] = [
  { step: 'customer', text: 'Add the customer’s date' },
  { step: 'agree', text: 'Confirm date with installer' },
  { step: 'ask', text: 'Ask GTM for another date' },
  { step: 'before', text: 'Check before dispatch' },
  { step: 'arrived', text: 'Delivered to the installer' },
  { step: 'after', text: 'Check with the installer' },
  { step: 'resolve', text: 'Close the problem' },
  { step: 'fitted', text: 'Installation completed' },
  { step: 'handover', text: 'Vehicle delivered to customer' },
  { step: 'problem', text: 'Report a product problem', tone: danger },
  { step: 'release', text: 'Allow sending to the garage now', tone: danger },
  { step: 'undo', text: 'Take back the last step' },
];

function Photos({ orderId, photos }: { orderId: string; photos: CheckPhoto[] }) {
  if (!photos.length) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-2">
      {photos.map((p, i) => (
        <a key={p.id} href={orderInstallerApi.photoUrl(orderId, p.id)} target="_blank" rel="noopener noreferrer" className="block h-14 w-14 overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
          {/* Private, streamed after a permission check: next/image cannot fetch it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={orderInstallerApi.photoUrl(orderId, p.id)} alt={`Photo ${i + 1} of the product`} loading="lazy" width={56} height={56} className="h-full w-full object-cover" />
        </a>
      ))}
    </span>
  );
}

function Line({ title, value, signed, children }: { title: string; value: string; signed?: Signed | null; children?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-gray-500">{title}</dt>
      <dd className="break-words text-sm text-gray-900">
        {value}
        {signed?.note && <span className="block whitespace-pre-wrap text-xs text-gray-700">{signed.note}</span>}
        {signed && <span className="block text-xs text-gray-500">{signed.by} · {formatDateTimeIST(signed.at)}</span>}
        {children}
      </dd>
    </div>
  );
}

const messageText = (m: NonNullable<Journey['message']>) => {
  if (m.at && m.upToDate) return `Customer emailed ${formatDateTimeIST(m.at)}`;
  if (m.auto) return m.at ? 'The customer has an older email. The new details go out in a few minutes.' : 'The customer is emailed in a few minutes, if we have their email.';
  return 'The customer is not emailed automatically. GTM tells them.';
};

const checkText = (c: ProductCheck) => {
  if (c.skipped) return 'Not checked';
  const wrong = c.answers.filter((a) => !a.ok);
  return `${wrong.length ? `Problem: ${wrong.map((a) => a.wrong).join(', ')}` : 'Everything good'}${c.late ? ' (written after it had left)' : ''}`;
};
const Check = ({ title, check, orderId }: { title: string; check: ProductCheck | null; orderId: string }) => (check
  ? <Line title={title} value={checkText(check)} signed={check}><Photos orderId={orderId} photos={check.photos} /></Line> : null);

function Problem({ problem, orderId }: { problem: ProductProblem; orderId: string }) {
  const open = !problem.closed;
  return (
    <div role={open ? 'alert' : undefined} className={`rounded-lg border p-3 text-sm ${open ? 'border-red-300 bg-red-50 text-red-900' : 'border-gray-200 bg-white text-gray-900'}`}>
      <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> {open ? 'Product problem: the installation is on hold' : 'Product problem, closed'}</p>
      <p className="mt-1 whitespace-pre-wrap break-words">{problem.note}</p>
      <p className="mt-1">{problem.points}</p>
      <p className="mt-1 text-xs">{problem.by} · {formatDateTimeIST(problem.at)}</p>
      <Photos orderId={orderId} photos={problem.photos} />
      {problem.closed && <p className="mt-2 text-xs">{problem.closed.how === 'replaced' ? 'Replacement agreed' : 'Can be fitted'}: {problem.closed.note} · {problem.closed.by} · {formatDateTimeIST(problem.closed.at)}</p>}
    </div>
  );
}

const WHY: Record<string, string> = { replaced: 'Product replaced', installer_changed: 'Installer changed', marked_again: 'Marked again' };

/** Everything after "who is the installer": the ten stages, what is waiting on whom, the proof, and my own steps. */
export default function JourneyPanel({ orderId, journey: j, open, busy, onOpen, onStep }: {
  orderId: string; journey: Journey; open: StepName | null; busy: boolean;
  onOpen: (s: StepName | null) => void; onStep: (step: StepName, body: StepInput & { requestId: string }, photos: File[]) => void;
}) {
  // One id per filled form: the same answers sent again are the same save, new answers a new one.
  const sent = useRef({ key: '', id: '' });
  const save = (step: StepName, body: StepInput, photos: File[]) => {
    const key = JSON.stringify([step, body, photos.map((p) => [p.name, p.size, p.lastModified])]);
    if (sent.current.key !== key) sent.current = { key, id: newId() };
    onStep(step, { ...body, requestId: sent.current.id }, photos);
  };
  const next = new Set<string>(j.waiting.map((w) => w.key));
  const buttons = BUTTONS.filter((b) => j.can[b.step]);
  const facts = j.customer || j.ask || j.agreed || j.before || j.release || j.arrived || j.after || j.fitted || j.handover;

  return (
    <div className="space-y-3">
      <div className="rounded-lg bg-white p-3"><JourneyStages stages={j.stages} stopped={j.stopped} /></div>
      {j.problem && <Problem problem={j.problem} orderId={orderId} />}
      {j.waiting.length > 0 && (
        <div className="text-xs text-gray-800">
          <p className="font-semibold">Waiting now</p>
          <ul className="mt-1 space-y-1">
            {j.waiting.map((w) => (
              <li key={w.key}><span className="font-medium">{w.mine ? 'Your team' : teamName(w.team)}:</span> {w.text}{w.date && ` on ${dayText(w.date)}`}</li>
            ))}
          </ul>
        </div>
      )}
      {facts && (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-x-4 gap-y-3 rounded-lg bg-white p-3">
          {j.customer?.date && <Line title="Customer can come" value={dayText(j.customer.date)} signed={j.customer} />}
          {j.ask && <Line title="Another date needed" value="Operations asked GTM" signed={j.ask} />}
          {j.agreed?.date && <Line title="Installer agreed to" value={dayText(j.agreed.date)} signed={j.agreed}>{j.message && (j.message.at || !j.fitted) && <span className="block text-xs text-gray-700">{messageText(j.message)}</span>}</Line>}
          <Check title={j.lifeCycle ? 'Product when it reached us' : 'Product before dispatch'} check={j.before} orderId={orderId} />
          {j.release && <Line title="Sending to the garage" value="Allowed without the usual steps" signed={j.release} />}
          {j.arrived?.date && <Line title="Reached the installer" value={dayText(j.arrived.date)} signed={j.arrived} />}
          <Check title="Product at the installer" check={j.after} orderId={orderId} />
          {j.fitted?.date && <Line title="Installation completed" value={dayText(j.fitted.date)} signed={j.fitted} />}
          {j.handover?.date && <Line title="Vehicle back with the customer" value={dayText(j.handover.date)} signed={j.handover} />}
        </dl>
      )}
      {open && j.can[open] ? (
        <StepForm key={open} step={open} journey={j} busy={busy} onSave={(body, photos) => save(open, body, photos)} onCancel={() => onOpen(null)} />
      ) : buttons.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {buttons.map((b) => (
            <button key={b.step} type="button" className={b.tone ?? (next.has(b.step) ? primary : secondary)} onClick={() => onOpen(b.step)}>
              {(b.step === 'customer' && j.customer && 'Change the customer’s date') || (b.step === 'before' && j.lifeCycle && 'Check the product') || b.text}
            </button>
          ))}
        </div>
      )}
      {j.rounds.length > 0 && (
        <details className="text-xs text-gray-700">
          <summary className="cursor-pointer select-none py-1 font-medium">Earlier product checks ({j.rounds.length})</summary>
          {j.rounds.map((r) => (
            <div key={r.at} className="mt-2 space-y-2 rounded-lg border border-gray-200 bg-white p-3">
              <p className="font-semibold">{WHY[r.why] ?? 'Earlier'} · {formatDateTimeIST(r.at)}{r.installerName && ` · ${r.installerName}`}</p>
              <dl className="grid gap-3">
                <Check title={j.lifeCycle ? 'When it reached us' : 'Before dispatch'} check={r.before} orderId={orderId} />
                {r.arrived?.date && <Line title="Reached the installer" value={dayText(r.arrived.date)} signed={r.arrived} />}
                <Check title="At the installer" check={r.after} orderId={orderId} />
              </dl>
              {r.problem && <Problem problem={r.problem} orderId={orderId} />}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
