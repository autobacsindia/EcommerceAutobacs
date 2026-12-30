import { AlertTriangle, Check, Clock } from 'lucide-react';
import { formatDateTimeIST } from '@/lib/datetime';
import type { Stage, StageState } from './api';

/** Green done, yellow waiting, red problem — and the word beside it, so colour is never the only sign. */
const LOOK: Record<StageState, { word: string; dot: string; text: string; icon: typeof Check | null }> = {
  done: { word: 'Done', dot: 'border-green-600 bg-green-600 text-white', text: 'text-green-800', icon: Check },
  now: { word: 'Waiting', dot: 'border-yellow-500 bg-yellow-100 text-yellow-900', text: 'text-yellow-800', icon: Clock },
  problem: { word: 'Problem', dot: 'border-red-600 bg-red-600 text-white', text: 'text-red-700', icon: AlertTriangle },
  later: { word: 'Not yet', dot: 'border-dashed border-gray-300 bg-white text-gray-400', text: 'text-gray-500', icon: null },
};

/** The ten stages after "an installer is needed". Two can be waiting at once: two teams work side by side. */
export default function JourneyStages({ stages, stopped }: { stages: Stage[]; stopped: boolean }) {
  return (
    <div>
      {stopped && <p className="mb-2 text-xs text-gray-700">The order was cancelled or returned, so the installer steps have stopped.</p>}
      <ol aria-label="Installer journey" className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]">
        {stages.map((s, i) => {
          const look = LOOK[s.state];
          const Icon = look.icon;
          return (
            <li key={s.key} data-state={s.state} className="flex items-start gap-2">
              <span aria-hidden className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-bold ${look.dot}`}>
                {Icon ? <Icon className="h-3.5 w-3.5" /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className={`block text-xs font-semibold ${s.state === 'later' ? 'text-gray-500' : 'text-gray-900'}`}>{s.label}</span>
                <span className={`block text-xs ${look.text}`}>{look.word}{s.at && ` · ${formatDateTimeIST(s.at)}`}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
