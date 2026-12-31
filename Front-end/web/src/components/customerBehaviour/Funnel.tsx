import { AlertTriangle, TrendingDown } from 'lucide-react';
import type { FunnelStage, StageKey } from './types';
import { num, share, STAGES } from './words';

/** What we recorded about the people who stopped here. The rest did not say why. */
function Known({ stage }: { stage: FunnelStage }) {
  const { known, left } = stage;
  if (!known || !left) return null;
  const facts = [
    known.fault ? `${num(known.fault)} hit an error on our side` : '',
    known.refused ? `${num(known.refused)} ${stage.key === 'cart' ? 'had a login refused' : stage.key === 'payment' ? 'had a payment declined' : 'were told why they could not go on'}` : '',
    known.closed ? `${num(known.closed)} closed the payment window` : '',
  ].filter(Boolean);
  return (
    <span className="mt-0.5 flex items-start gap-1.5 text-gray-600">
      {known.fault > 0 && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden />}
      <span>{facts.length ? `${facts.join(', ')}.` : 'No error recorded, so the reason is not known.'}</span>
    </span>
  );
}

/** Seven steps, top to bottom: bar length = people, and between steps how many left. */
export default function Funnel({ stages, worst }: { stages: FunnelStage[]; worst: StageKey | null }) {
  const all = stages[0]?.people || 1;
  return (
    <ol className="space-y-1" data-testid="funnel">
      {stages.map((s) => (
        <li key={s.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="font-medium text-gray-900">{STAGES[s.key].name}</span>
            <span className="whitespace-nowrap tabular-nums text-gray-600">
              <strong className="text-base font-semibold text-gray-900">{num(s.people)}</strong> · {share(s.ofAllPct)}
            </span>
          </div>
          <div className="mt-1 h-5 rounded bg-gray-100" aria-hidden>
            <div className="h-full rounded bg-[var(--cb-main)]" style={{ width: `${s.people ? Math.max((s.people / all) * 100, 0.6) : 0}%` }} />
          </div>
          {s.left !== null && s.people > 0 && (
            <div className={`my-2 ml-1 border-l-2 py-0.5 pl-3 text-[13px] ${s.key === worst ? 'border-amber-500' : 'border-gray-200'}`}>
              {s.key === worst && (
                <span className="mb-0.5 flex items-center gap-1.5 font-semibold text-amber-800">
                  <TrendingDown className="h-3.5 w-3.5" aria-hidden /> Biggest drop
                </span>
              )}
              <span className="text-gray-700">
                <strong className="font-semibold tabular-nums">{num(s.continued ?? 0)}</strong> went on ({share(s.continuedPct)}),{' '}
                <strong className="font-semibold tabular-nums">{num(s.left)}</strong> {STAGES[s.key].left} ({share(s.leftPct)})
              </span>
              <Known stage={s} />
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
