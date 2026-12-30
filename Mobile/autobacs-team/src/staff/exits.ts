/** The words and checks of someone leaving (pure — tests/exits.test.ts), the same as the website's. */
import type { ExitAsset, ExitCase, ExitInput, ExitType } from '../api/exits';

export const EXIT_TYPE_LABEL: Record<ExitType, string> = {
  resignation: 'Resigned', termination: 'Let go by the company', contract_end: 'Contract ended', absconding: 'Stopped coming (absconding)',
};
export const exitTypeLabel = (t: string) => EXIT_TYPE_LABEL[t as ExitType] ?? 'Left';

/** "Laptop, ID card" → things to hand back; blanks dropped, at most 30. */
export const parseAssets = (text: string): ExitAsset[] =>
  text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 30).map((label) => ({ label: label.slice(0, 80), returned: false }));

export type ExitForm = { type: ExitType; resignedOn: string; lastDay: string; reason: string; assets: string };

export function exitInput(f: ExitForm): { problem: string } | { input: ExitInput } {
  if (!f.lastDay) return { problem: 'Choose their last working day.' };
  if (f.lastDay < f.resignedOn) return { problem: 'The last working day cannot be before the day they told you.' };
  return { input: { type: f.type, resignedOn: f.resignedOn, lastDay: f.lastDay, reason: f.reason.trim(), assets: parseAssets(f.assets) } };
}

export function moveProblem(exit: Pick<ExitCase, 'lastDay' | 'resignedOn'>, lastDay: string, reason: string): string {
  if (lastDay === exit.lastDay) return 'Choose a different day.';
  if (lastDay < exit.resignedOn) return 'The last working day cannot be before the day they told you.';
  return reason.trim().length < 3 ? 'Say why the day changes (it is logged).' : '';
}

/** They can be marked as left on the last day itself, never before it. */
export const canComplete = (exit: Pick<ExitCase, 'lastDay'>, today: string) => exit.lastDay <= today;
export const notReturned = (assets: ExitAsset[]) => assets.filter((a) => !a.returned).map((a) => a.label);
