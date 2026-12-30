import { isFeatureOn } from '../featureFlagService.js';

/**
 * Is the installer journey on for this record? The staff switch starts it; a journey that
 * has begun carries on whatever the switch says, so turning it off (or a switch outage)
 * can never leave an order half way with its rules gone.
 */
export async function journeyOn(record = null) {
  if (record?.journey) return true;
  return isFeatureOn('team-panel', 'installer-journey');
}
