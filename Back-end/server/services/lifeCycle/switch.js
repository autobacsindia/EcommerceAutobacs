import featureFlagRepository from '../../repositories/featureFlagRepository.js';
import { isFeatureOn } from '../featureFlagService.js';

/**
 * When the order life cycle started, or null while it is switched off. Only orders placed
 * from that moment on are in it: orders already open when the owner turns it on are never
 * asked for anything, and never stopped. Off (or a switch outage) = exactly as before.
 */
export async function lifeCycleSince() {
  if (!await isFeatureOn('team-panel', 'life-cycle')) return null;
  const row = await featureFlagRepository.findOne({ app: 'team-panel', key: 'life-cycle' }, { updatedAt: 1 }).lean();
  return row?.updatedAt || null;
}
