/**
 * Who hears about a life-cycle change. Reminders and late alerts are the hot-soup engine's
 * (services/hotSoup/sources.js); this is only the news that cannot wait for a screen to be
 * opened. No customer name, number or place: phones show it locked. Best effort: the change
 * is already saved, so nothing here throws.
 */
import { STAFF_TEAMS as T } from '../../config/staff.js';
import { formatDateIST } from '../../utils/datetime.js';
import { fallbackOwner, holdersOf, loadPeople } from '../followUp/people.js';
import { publishWork } from '../liveWork.js';
import { notifyWorkspace } from '../workspacePush/index.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** Open screens of every team refresh themselves. */
export async function refreshScreens() {
  try {
    const people = await loadPeople();
    publishWork([...people.admins, ...people.staff], 'life-cycle');
  } catch (err) {
    console.error('[LifeCycle] screens not refreshed (ignored):', err?.message);
  }
}

/** The customer is not happy: Operations hears at once, and the seller when a colleague asked. */
export async function tellProblem({ actor, order, rev }) {
  try {
    const people = await loadPeople();
    const to = new Set(holdersOf(fallbackOwner(T.OPERATIONS, people), people).map(idOf));
    if (order.salesUser) to.add(idOf(order.salesUser));
    to.delete(idOf(actor));
    await notifyWorkspace([...to].map((user) => ({
      user, key: `life-cycle:${idOf(order)}:${rev}:problem`, kind: 'installer_step', order: idOf(order),
      title: `Order ${order.orderNumber || idOf(order).slice(-6).toUpperCase()}`, text: 'The customer reported a problem after the handover',
    })));
  } catch (err) {
    console.error('[LifeCycle] alert failed (ignored):', err?.message);
  }
}

/** The handover date moved: the two teams working towards it are told. */
export async function tellDateMoved({ actor, order, rev, date }) {
  try {
    const people = await loadPeople();
    const to = new Map([T.OPERATIONS, T.PROCUREMENT].flatMap((team) => holdersOf(fallbackOwner(team, people), people)).map((u) => [idOf(u), u]));
    to.delete(idOf(actor));
    await notifyWorkspace([...to.keys()].map((user) => ({
      user, key: `life-cycle:${idOf(order)}:${rev}:date`, kind: 'installer_step', order: idOf(order),
      title: `Order ${order.orderNumber || idOf(order).slice(-6).toUpperCase()}`,
      text: `The handover date changed to ${formatDateIST(new Date(`${date}T12:00:00+05:30`))}`,
    })));
  } catch (err) {
    console.error('[LifeCycle] alert failed (ignored):', err?.message);
  }
}
