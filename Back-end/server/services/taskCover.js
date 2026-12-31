/**
 * Tasks whose people have left.
 *
 * The hot soup hands such a task to somebody who still works here (followUp/people.js
 * fallbackOwner: the head of its team, else the team's members). This says who that
 * is on the Tasks side too, so whoever it is waiting on can finish it or pass it on.
 * Before, a member was shown the task as theirs and could only comment on it.
 *
 * Written onto the loaded rows (never saved):
 *   gone       ids on the task of people who no longer work here
 *   orphaned   nobody on it works here any more
 *   coverTeam  orphaned and its team has no head: that team's members cover it
 *              (a head may already do everything on their team's tasks)
 */
import userRepository from '../repositories/userRepository.js';

const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : null);
const idsOn = (t) => (t.assignees?.length ? t.assignees.map((p) => p.user) : [t.assignee]).map(idOf).filter(Boolean);
/** The one team the hot soup looks at for a task (hotSoup/sources.js taskSource). */
export const soupTeamOf = (t) => t.team || t.teams?.find(Boolean) || null;

const pendingOn = (t) => [t.dueApproval, t.lateRequest].filter((r) => r?.status === 'pending' && r.approverTeam);

/**
 * Annotate `tasks` in place and return them. At most two small reads, whatever the page
 * size. A pending date request is also re-pointed at its team's heads of today (or the
 * admin, when none is left), so it never says it waits for someone who has gone.
 */
export async function withCover(tasks) {
  const open = tasks.filter((t) => t && t.bucket === 'open' && !t.personal);
  const ids = [...new Set(open.flatMap(idsOn))];
  if (!ids.length) return tasks;
  const here = new Set((await userRepository.findChatUsersByIds(ids)).map((u) => idOf(u._id)));
  const asks = open.flatMap(pendingOn);
  if (here.size === ids.length && !asks.length) return tasks;
  const orphans = [];
  for (const t of open) {
    const on = idsOn(t);
    t.gone = on.filter((x) => !here.has(x));
    t.orphaned = on.length > 0 && t.gone.length === on.length;
    if (t.orphaned && soupTeamOf(t)) orphans.push(t);
  }
  if (orphans.length || asks.length) {
    const heads = await userRepository.findTeamHeads([...new Set([...orphans.map(soupTeamOf), ...asks.map((r) => r.approverTeam)])]);
    const headed = new Set(heads.map((h) => h.staff?.team));
    for (const r of asks) {
      // Never whoever asked: they cannot decide their own date (staffTaskService.routeApproval).
      const names = heads.filter((h) => h.staff?.team === r.approverTeam && idOf(h._id) !== idOf(r.requestedBy)).map((h) => h.name).filter(Boolean);
      r.approverName = names.join(', ');
      if (!names.length) r.approverTeam = null;
    }
    for (const t of orphans) t.coverTeam = headed.has(soupTeamOf(t)) ? null : soupTeamOf(t);
  }
  return tasks;
}
