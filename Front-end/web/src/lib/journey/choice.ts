/**
 * "Can we remember your visit?" — the answer, and what depends on it.
 *
 * The answer itself is the only thing saved for someone who says no, so that we do not
 * ask again on every page. PostHog follows the same answer (providers/PostHogProvider).
 * While the feature `customer-behaviour` is off nobody is asked, and PostHog runs as it
 * did before the question existed.
 */
import { useSyncExternalStore } from 'react';
import { safeLocal } from '@/lib/safeStorage';

export const CHOICE_KEY = 'ab-visit-choice';
export type VisitChoice = 'yes' | 'no' | null;

const listeners = new Set<() => void>();
/** Storage blocked: the answer lasts until the page is closed. */
let memory: VisitChoice = null;
/** Is the question in use? null = not known yet. */
let asking: boolean | null = null;

const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function visitChoice(): VisitChoice {
  const saved = safeLocal.get(CHOICE_KEY);
  return saved === 'yes' || saved === 'no' ? saved : memory;
}

export function setVisitChoice(choice: 'yes' | 'no'): void {
  memory = choice;
  safeLocal.set(CHOICE_KEY, choice);
  emit();
}

export function setAsking(on: boolean): void {
  if (asking === on) return;
  asking = on;
  emit();
}

/** null = wait; true = go ahead; false = they said no. */
export function mayRemember(): boolean | null {
  if (asking === null) return null;
  if (!asking) return true;
  const choice = visitChoice();
  return choice === null ? null : choice === 'yes';
}

export const onChoiceChange = subscribe;
export const useVisitChoice = (): VisitChoice => useSyncExternalStore(subscribe, visitChoice, () => null);

/** Tests only. */
export function resetChoice(): void { memory = null; asking = null; listeners.clear(); }
