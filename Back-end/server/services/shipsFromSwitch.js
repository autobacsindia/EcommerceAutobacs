/**
 * "Is this message switched off right now?" — asked by each channel (email, WhatsApp, app
 * alert) at the moment it sends, so turning the ships-from switch off also stops what is
 * already queued. Only the ships-from message has a switch; every other event answers no.
 *
 * Loaded on demand: the WhatsApp service is imported by many modules, and this must not
 * pull the flag store in with it.
 */
import { SHIPS_FROM_EVENT } from '../utils/shipsFrom.js';

export async function switchedOff(event) {
  if (event !== SHIPS_FROM_EVENT) return false;
  const { isFeatureOn } = await import('./featureFlagService.js');
  return !(await isFeatureOn('storefront', 'ships-from'));
}
