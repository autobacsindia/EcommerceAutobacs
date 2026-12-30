import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The installation, in the plain words the SERVER chose (Back-end
 * services/installerJourney/customerStages.js). It sends nothing when no installer was
 * asked for or the feature is off, and then this shows nothing.
 */
export type InstallationStep = { key: string; label: string; state: 'done' | 'now' | 'later' };

const WORD = { done: 'Done', now: 'In progress', later: 'To come' } as const;

export default function InstallationSteps({ steps, className }: { steps?: InstallationStep[] | null; className?: string }) {
  if (!steps?.length) return null;
  return (
    <section aria-label="Your installation" className={className} data-testid="installation-steps">
      <h2 className="mb-3 font-display text-[15px] font-semibold text-ink">Your installation</h2>
      <ol className="space-y-3">
        {steps.map(({ key, label, state }) => (
          <li key={key} data-state={state} className="flex items-center gap-3 font-display text-sm">
            <span aria-hidden="true" className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2',
              (state === 'done' && 'border-ink bg-ink text-white') || (state === 'now' ? 'border-gold' : 'border-hairline'))}>
              {state === 'done' && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
              {state === 'now' && <span className="h-2 w-2 rounded-full bg-gold" />}
            </span>
            <span className={cn('min-w-0 flex-1', state === 'later' ? 'text-ink-muted' : 'font-semibold text-ink')}>{label}</span>
            <span className={cn('shrink-0 text-xs', state === 'now' ? 'font-semibold text-gold' : 'text-ink-muted')}>{WORD[state]}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
