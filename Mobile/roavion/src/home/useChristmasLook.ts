/**
 * True while the store's Christmas theme is live (admin festival switch,
 * inside its dates) — the same check Rexa uses for her Santa hat, so the hero's
 * Christmas banner and her outfit always agree.
 */
import { useRexaLook } from '../rexa/useRexa';

export function useChristmasLook(): boolean {
  return useRexaLook() === 'christmas';
}
