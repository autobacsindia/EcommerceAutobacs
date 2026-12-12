'use client';

import { useFestivalWindowTokens } from '@/components/festival/FestivalThemeContext';
import type { RexaLook } from './rexaMoods';

/**
 * Rexa's outfit for this visit: the Santa hat while the store's Christmas theme
 * is inside its admin dates, else her regular jacket. Follows the festival
 * switch on the visitor's clock (FestivalThemeProvider re-checks at the end
 * time), so she changes back by herself when the offer period ends — no deploy.
 * Looks only; never money.
 */
export function useRexaLook(): RexaLook {
  return useFestivalWindowTokens()?.style === 'christmas' ? 'christmas' : 'regular';
}
