/** Sign-out: cancel every pending alarm and stop the work-site watch. Never throws. */
import { cancelRings } from './native';
import { syncWorkSiteWatch } from './workSite';

export async function stopAlarms(): Promise<void> {
  await cancelRings().catch(() => {});
  await syncWorkSiteWatch(null, false).catch(() => {});
}
