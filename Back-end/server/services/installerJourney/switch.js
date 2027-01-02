import featureFlagRepository from '../../repositories/featureFlagRepository.js';
import { isFeatureOn } from '../featureFlagService.js';

/**
 * Is the installer journey on for this record? The staff switch starts it; a journey that
 * has begun carries on whatever the switch says, so turning it off (or a switch outage)
 * can never leave an order half way with its rules gone. An order in the life cycle needs
 * the journey, so its record has it from the start.
 */
export async function journeyOn(record = null) {
  if (record?.journey || record?.lifeCycle) return true;
  return isFeatureOn('team-panel', 'installer-journey');
}

/**
 * When the switch was turned on, or null while it is off. Orders marked before that start
 * their time limits here, so turning it on never makes a pile of old orders late at once.
 */
export async function journeySince() {
  if (!await journeyOn()) return null;
  const row = await featureFlagRepository.findOne({ app: 'team-panel', key: 'installer-journey' }, { updatedAt: 1 }).lean();
  return row?.updatedAt || new Date(0);
}
