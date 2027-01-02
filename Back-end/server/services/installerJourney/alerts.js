/**
 * Who hears about a change on the installer journey.
 *
 *   work     a step that has just started waiting tells the one who holds it: the order's
 *            seller for GTM, else the team's head → its members (services/followUp/people.js).
 *            Never an admin, never the person who made the change.
 *   notices  a confirmed date and a product problem are told to the teams they matter to
 *   live     every open screen of the three teams refreshes itself (services/liveWork.js)
 *
 * Once per change: every save has its own `rev`, which is in the notification's key, and a
 * form sent twice never gets here. Reminders and late alerts are the hot-soup engine's
 * (services/hotSoup/sources.js). No customer name, number or place: phones show this locked.
 * Best effort: the change is already saved, so nothing here throws.
 */
import { STAFF_TEAMS as T } from '../../config/staff.js';
import { formatDateIST } from '../../utils/datetime.js';
import { holdersOf, loadPeople, resolveOwner } from '../followUp/people.js';
import { publishWork } from '../liveWork.js';
import { sendToUsers } from '../pushService.js';
import { notifyWorkspace } from '../workspacePush/index.js';
import { customerMessagesOn } from './customerMessage.js';
import { journeyOf, openProblem, waiting } from './rules.js';
import { journeyOn } from './switch.js';

const TEAMS = [T.OPERATIONS, T.SALES, T.PROCUREMENT];
const PANEL = '/team/installer-requests';
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const dayText = (ymd) => formatDateIST(new Date(`${ymd}T12:00:00+05:30`));

/** Pure: what `after` tells people that `before` did not: [{ key, team, text }]. */
export function newsOf(before, after, { emailed = false } = {}) {
  const [was, is] = [journeyOf(before), journeyOf(after)];
  const had = new Set(before ? waiting(before).map((w) => `${w.key}|${w.text}`) : []);
  const news = waiting(after).filter((w) => !had.has(`${w.key}|${w.text}`)).map(({ key, team, text }) => ({ key, team, text }));
  if (is.agreed && String(is.agreed.at) !== String(was.agreed?.at)) {
    news.push({ key: 'date', team: T.SALES, text: `Installation date confirmed for ${dayText(is.agreed.date)}.${emailed ? ' We are emailing the customer' : ' Tell the customer where to bring the vehicle'}` });
  }
  if (openProblem(is) && !openProblem(was)) {
    for (const team of [T.OPERATIONS, T.SALES]) news.push({ key: 'held', team, text: 'Product problem reported. The installation is on hold' });
  }
  if (openProblem(was) && !openProblem(is)) {
    news.push({ key: 'settled', team: T.SALES, text: is.problem ? 'The product problem is settled' : 'The product is being replaced. The date may change' });
  }
  if (after.lifeCycle && is.arrived && !was.arrived) news.push({ key: 'sent', team: T.SALES, text: 'The product has reached the garage' });
  if (is.handover && !was.handover) news.push({ key: 'returned', team: T.SALES, text: 'The vehicle is back with the customer' });
  return news;
}

/** `live`: the teams have the order now (paid, not cancelled). Until then nothing waits on anyone. */
export async function tellTeams({ actor, order, before, after, live }) {
  try {
    if (!live || !await journeyOn(after)) return;
    const people = await loadPeople();
    const watching = [...people.admins, ...TEAMS.flatMap((team) => people.membersOf(team))];
    publishWork(watching, 'installer');

    const title = `Installer · order ${order.orderNumber || idOf(order).slice(-6).toUpperCase()}`;
    const rows = newsOf(before, after, { emailed: await customerMessagesOn() }).flatMap(({ key, team, text }) => {
      const owner = resolveOwner({
        team, acceptTeams: [team], ownerSource: 'holder', candidate: team === T.SALES && order.salesUser ? { user: idOf(order.salesUser) } : null,
      }, people);
      return holdersOf(owner, people).filter((u) => idOf(u) !== idOf(actor)).map((u) => ({
        user: u._id, key: `installer:${idOf(order)}:${after.rev}:${key}`, kind: 'installer_step', order: idOf(order), title, text,
      }));
    });
    if (!rows.length) return;
    await notifyWorkspace(rows);
    // One browser pop-up a person, however many lines the change gave them.
    const texts = new Map();
    for (const r of rows) texts.set(idOf(r.user), [...(texts.get(idOf(r.user)) || []), r.text]);
    await Promise.all([...texts].map(([userId, list]) => sendToUsers([{ userId, url: PANEL }], {
      title, body: `${list.join('. ')}.`, tag: `installer:${idOf(order)}`,
    })));
  } catch (err) {
    console.error('[InstallerJourney] alert failed (ignored):', err?.message);
  }
}
