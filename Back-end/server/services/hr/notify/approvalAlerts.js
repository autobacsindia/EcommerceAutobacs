/**
 * "A request is waiting for you" on the approver's phone (RV Team).
 *
 * Goes only to people who can answer the request at its present step, the same
 * rule the approval inboxes use (leave/requests.js deciderStep, leaveInbox):
 *   pending_head                → the team head it waits for
 *   pending_hr                  → HR; an admin when no other HR person is there
 *   pending_hr, needsManagement → admins (only they may approve a team clash)
 * Never the person who asked, nor whoever just moved it to this step.
 *
 * One alert per person per step: the key holds the request, the step and the
 * person, so a double submit or a repeated decision sends nothing new. The text
 * can show on a locked screen, so it carries no reason, place or leave type.
 * Call it after the commit. Never throws.
 */
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import userRepository from '../../../repositories/userRepository.js';
import { STAFF_TEAMS } from '../../../config/staff.js';
import { clock12, dayRange, notifyEmployee } from './index.js';

const ASKED_FOR = { leave: 'leave', on_duty: 'on-duty', work_from_home: 'work from home' };
const TITLE = { leave: 'Leave', on_duty: 'On-duty', work_from_home: 'Work from home', early_leave: 'Leave early' };

async function whoDecides(request, skip) {
  const others = (ids) => ids.map(String).filter((id) => !skip.has(id));
  const admins = async () => others((await userRepository.findAdmins()).map((u) => u._id));
  if (request.status === 'pending_head') return { step: 'head', users: request.approver ? others([request.approver]) : [] };
  if (request.status !== 'pending_hr') return { step: '', users: [] };
  if (request.needsManagement) return { step: 'management', users: await admins() };
  const hr = others((await userRepository.findActiveStaff(STAFF_TEAMS.HR)).map((u) => u._id));
  return { step: 'hr', users: hr.length ? hr : await admins() };
}

/**
 * @param request  the saved leave or on-duty row, at its new step
 * @param employee the profile of the person who asked
 * @param actor    who submitted it or passed it on
 * @param kind     'leave' | 'on_duty' | 'work_from_home' | 'early_leave'
 */
export async function notifyApprovers({ request, employee, actor, kind = 'leave' }) {
  try {
    const skip = new Set([employee?.user, actor?._id].filter(Boolean).map(String));
    const { step, users } = await whoDecides(request, skip);
    if (!users.length) return { queued: 0 };
    const profiles = (await employeeRepository.findByUsers(users)).filter((p) => p.status !== 'exited');
    const asked = kind === 'early_leave'
      ? `to leave at ${clock12(request.leaveAt)}: ${dayRange(request.date, request.date)}`
      : `for ${ASKED_FOR[kind] || ASKED_FOR.leave}: ${dayRange(request.from, request.to)}`;
    const results = await Promise.all(profiles.map((p) => notifyEmployee({
      employeeId: p._id,
      type: 'approval_waiting',
      key: `approval:${['leave', 'early_leave'].includes(kind) ? kind : 'on_duty'}:${request._id}:${step}:${p._id}`,
      title: `${TITLE[kind] || TITLE.leave} waiting for your answer`,
      body: `${employee?.name || 'A team member'} asked ${asked}.${step === 'management' ? ' A teammate is also off then.' : ''}`,
      path: '/approvals',
    })));
    return { queued: results.filter((r) => r.status === 'queued').length };
  } catch (err) {
    console.error(`[hr-push] approver alert failed for ${request?._id}: ${err?.message}`);
    return { queued: 0, error: true };
  }
}

export default notifyApprovers;
