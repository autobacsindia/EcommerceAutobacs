/** Taking in batches from the website, and who a visit belongs to. */
import { isFeatureOn } from '../featureFlagService.js';
import { JOURNEY_FLAG_KEY } from '../../config/journey.js';
import journeyVisitRepository from '../../repositories/journeyVisitRepository.js';
import { parseUserAgent } from '../../utils/clientErrorScrub.js';
import * as store from './journeyStore.js';

const FLAG_MS = 10_000;
let flag = { until: 0, value: null };

/** A flipped switch reaches every server within 10 s, without a look-up per batch. */
export function isJourneyOn(now = Date.now()) {
  if (flag.until <= now) {
    const value = isFeatureOn('storefront', JOURNEY_FLAG_KEY);
    flag = { until: now + FLAG_MS, value };
    value.catch(() => { flag = { until: 0, value: null }; });
  }
  return flag.value;
}
/** For tests. */
export const forgetFlag = () => { flag = { until: 0, value: null }; };

export const isKnownVisit = (visit) => store.isOpen(visit);

export const takeBatch = (batch, userAgent) =>
  store.append(batch, { device: parseUserAgent(userAgent).device });

export const linkAccount = (visit, userId) => store.linkAccount(visit, String(userId));

/** "No thanks" after an earlier yes: forget who they are, here and in the saved visits. */
export async function forgetVisitor({ visitor, visit }) {
  await journeyVisitRepository.forgetVisitor(visitor);
  if (visit) await store.unlink(visit);
}
