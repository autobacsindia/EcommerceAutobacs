/**
 * "268 people viewed this in the last 28 days" on product pages.
 * The figures: models/ProductViewers.js. Held in memory per replica, so a product page
 * costs no database read; a new import shows within REFRESH_MS.
 */
import { readProductViewers } from '../../repositories/productViewersRepository.js';
import { isCurrentFigure, minimumsToShow } from '../../config/livePresence.js';

const REFRESH_MS = 10 * 60 * 1000;
const NONE = { throughDay: null, people: {} };

let loaded = null; // { at, value: Promise }

/** Never rejects: the live count must keep working without these figures. */
const load = () => readProductViewers()
  .then((doc) => doc ?? NONE)
  .catch((err) => { console.warn('[product viewers] not loaded:', err?.message); return NONE; });

/** People who viewed this product in the last 28 days, or null when there is nothing true and worthwhile to show. */
export async function viewersOf(productId, now = Date.now()) {
  if (!productId) return null;
  if (!loaded || now - loaded.at >= REFRESH_MS) loaded = { at: now, value: load() };
  const { throughDay, people } = await loaded.value;
  const count = people?.[productId];
  return count >= minimumsToShow().viewers && isCurrentFigure(throughDay, now) ? count : null;
}

/** For tests. */
export const forgetViewers = () => { loaded = null; };
