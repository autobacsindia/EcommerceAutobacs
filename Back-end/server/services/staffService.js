/**
 * Staff access: invites, team lists, deactivation and invite redemption.
 *
 * Who may manage whose login is decided in services/staffAuthority.js: an admin
 * everyone, HR everyone but admins, an active team head the MEMBERS of their own
 * team. A head can never create a head, act on another team, or remove another
 * head. Members and customers can grant nothing. Pausing, restoring, signing out
 * and making admins live in services/staffLoginAdmin.js.
 *
 * Two ways in:
 *   - an INVITE to the person's own email, granted when they redeem the link
 *     (proves they control the address); the account stays theirs;
 *   - a COMPANY ACCOUNT (username + password set by whoever manages it), which the
 *     company owns: the person cannot change its password, and removing access
 *     blocks its login. See config/staff.js.
 * Removing access revokes every session immediately.
 *
 * Passwords: only the one-way hash is stored (owner, 2 Jan 2027; readable copies
 * were kept before that). Nobody can look a password up; they set a new one.
 */

import bcrypt from 'bcryptjs';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import emailHandler from './emailHandler.js';
import staffInviteRepository from '../repositories/staffInviteRepository.js';
import userRepository from '../repositories/userRepository.js';
import { generateTokenPair, hashToken } from '../utils/tokenUtils.js';
import { revokeAllRefreshTokens } from '../utils/sessionManager.js';
import { staffInviteEmail } from '../utils/emailTemplates.js';
import { changeLoginWithHistory } from './staffLoginHistory.js';
import { recordHrAudit } from './hr/audit.js';
import { withTx } from './hr/attendance/tx.js';
import {
  isAdminUser as isAdmin, isActiveStaffUser as isActiveStaff, isActiveHead, isHrUser, isSelf, managesEveryTeam, mayManageLogin, loginPaused,
} from './staffAuthority.js';
import {
  STAFF_TEAM_LABELS, STAFF_INVITE_TTL_MS, isStaffTeam,
  companyEmailFor, isCompanyEmail, normaliseUsername, isValidStaffUsername, STAFF_USERNAME_HINT,
  STAFF_TEAMS, GTM_SUB_ROLE_VALUES, gtmRoleOf, canSell, staffRoleLabel,
} from '../config/staff.js';

const fail = (message, status) => new AppError(message, status, { expose: true });

const publicInvite = (invite) => ({
  id: String(invite._id),
  name: invite.name,
  email: invite.email,
  phone: invite.phone,
  team: invite.team,
  isHead: invite.isHead,
  expiresAt: invite.expiresAt,
  createdAt: invite.createdAt,
});

export const publicMember = (user) => ({
  id: String(user._id),
  name: user.name,
  // A company account's address is internal (`.invalid`) — show its username instead.
  email: user.companyAccount || isCompanyEmail(user.email) ? '' : user.email,
  username: user.username || null,
  companyAccount: !!user.companyAccount,
  phone: user.phone || '',
  team: user.staff?.team,
  isHead: !!user.staff?.isHead,
  subRole: gtmRoleOf(user) && gtmRoleOf(user) !== 'head' ? gtmRoleOf(user) : null,
  roleLabel: staffRoleLabel(user),
  addedAt: user.staff?.addedAt || user.createdAt,
  paused: !!user.loginPausedAt,
});

/** The staff profile the /team panel renders from. */
export const describeStaff = (user) => (isActiveStaff(user)
  ? {
    team: user.staff.team,
    teamLabel: STAFF_TEAM_LABELS[user.staff.team],
    isHead: !!user.staff.isHead,
    // GTM roles (config/staff.js): what the panel shows and which tools it offers.
    gtmRole: gtmRoleOf(user),
    roleLabel: staffRoleLabel(user),
    canSell: canSell(user),
  }
  : null);

/**
 * Resolve which team an actor is acting on, refusing anything outside their scope.
 * Admins must name a team; HR may name any (their own by default); heads and members are pinned to theirs.
 */
function resolveTeamScope(actor, requestedTeam) {
  if (isAdmin(actor)) {
    if (!isStaffTeam(requestedTeam)) throw fail('Choose a team.', 400);
    return requestedTeam;
  }
  if (isHrUser(actor) && requestedTeam) {
    if (!isStaffTeam(requestedTeam)) throw fail('Choose a team.', 400);
    return requestedTeam;
  }
  if (isActiveStaff(actor)) {
    if (requestedTeam && requestedTeam !== actor.staff.team) {
      throw fail('You can only manage your own team.', 403);
    }
    return actor.staff.team;
  }
  throw fail('Not authorized.', 403);
}

/** Active members and open invites for one team. Any active member may view their own team. */
export async function listTeam(actor, requestedTeam) {
  const team = resolveTeamScope(actor, requestedTeam);
  const [members, invites, left] = await Promise.all([
    // Past their last day but access not yet removed: still listed, so it can be removed here.
    userRepository.findActiveStaff(team, { includeLeft: true }),
    staffInviteRepository.findPendingByTeam(team),
    userRepository.findLeftStaff(),
  ]);
  const now = Date.now();
  const lastDays = new Map(left.map((d) => [String(d.user), d.lastDay]));
  return {
    team,
    teamLabel: STAFF_TEAM_LABELS[team],
    canManage: managesEveryTeam(actor) || isActiveHead(actor),
    members: members.map((m) => ({
      ...publicMember(m),
      canViewPassword: false, // no readable copy exists; older screens and apps still read this
      // Their last day, once it has passed: they are only listed so access can be removed.
      leftOn: lastDays.get(String(m._id)) || null,
    })),
    invites: invites.map((i) => ({ ...publicInvite(i), expired: new Date(i.expiresAt).getTime() <= now })),
  };
}

/**
 * Invite someone to a team. Returns the invite and whether the email went out —
 * an invite that saved but failed to send is still revocable and re-sendable.
 */
export async function inviteMember(actor, input, req) {
  const email = String(input.email || '').trim().toLowerCase();
  const name = String(input.name || '').trim();
  const phone = String(input.phone || '').trim();
  const wantsHead = input.isHead === true;

  let team;
  if (managesEveryTeam(actor)) {
    team = resolveTeamScope(actor, input.team);
  } else if (isActiveHead(actor)) {
    team = resolveTeamScope(actor, input.team);
    if (wantsHead) throw fail('Only HR or an administrator can add a team head.', 403);
  } else {
    throw fail('Only a team head, HR or an administrator can add people.', 403);
  }

  if (email === String(actor.email || '').toLowerCase()) {
    throw fail('You cannot invite yourself.', 400);
  }

  const existing = await userRepository.findByEmail(email);
  if (existing?.role === 'admin') {
    throw fail('This email belongs to an administrator account and cannot be added to a team.', 409);
  }
  if (isActiveStaff(existing)) {
    throw fail(`This person is already on the ${STAFF_TEAM_LABELS[existing.staff.team]} team.`, 409);
  }

  // A newer invite supersedes any older open one for the same address.
  await staffInviteRepository.revokeOpenForEmail(email, actor._id);

  const { token, hashedToken } = generateTokenPair();
  const invite = await staffInviteRepository.create({
    email,
    name,
    phone,
    team,
    isHead: managesEveryTeam(actor) ? wantsHead : false,
    invitedBy: actor._id,
    tokenHash: hashedToken,
    expiresAt: new Date(Date.now() + STAFF_INVITE_TTL_MS),
  });

  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
  const template = staffInviteEmail({
    name,
    teamLabel: STAFF_TEAM_LABELS[team],
    isHead: invite.isHead,
    inviterName: actor.name || 'Your team',
    acceptUrl: `${frontendUrl}/staff-invite?token=${token}`,
    expiresInHours: Math.round(STAFF_INVITE_TTL_MS / 3600000),
  });

  let emailSent = false;
  try {
    const result = await emailHandler.sendEmail({ to: email, ...template });
    emailSent = !!result?.success;
    if (!emailSent) console.error(`[Staff] Invite email NOT sent to ${email}: ${result?.error || 'email service unavailable'}`);
  } catch (err) {
    console.error(`[Staff] Invite email failed for ${email}: ${err?.message || 'unknown error'}`);
  }
  // Local development usually has no email service. Print the link so the flow can
  // still be exercised; never in production, where the link is a live credential.
  if (!emailSent && process.env.NODE_ENV === 'development') {
    console.log(`[Staff] DEV ONLY — invite link for ${email}: ${frontendUrl}/staff-invite?token=${token}`);
  }

  auditLogger.logAction(req, 'CREATE', 'StaffInvite', invite._id, {
    email, team, isHead: invite.isHead, existingAccount: !!existing, emailSent,
  });

  return { invite: publicInvite(invite), emailSent, existingAccount: !!existing };
}

/** Withdraw an open invite. Heads may only withdraw member invites for their own team. */
export async function revokeInvite(actor, inviteId, req) {
  const invite = await staffInviteRepository.findById(inviteId);
  if (!invite || invite.acceptedAt || invite.revokedAt) throw fail('Invite not found or already closed.', 404);

  if (!managesEveryTeam(actor)) {
    if (!isActiveHead(actor) || invite.team !== actor.staff.team || invite.isHead) {
      throw fail('You cannot withdraw this invite.', 403);
    }
  }

  const revoked = await staffInviteRepository.revokeOpen(inviteId, actor._id);
  if (!revoked) throw fail('Invite not found or already closed.', 404);
  auditLogger.logAction(req, 'DELETE', 'StaffInvite', inviteId, { email: invite.email, team: invite.team });
  return publicInvite(revoked);
}

/**
 * Remove someone's staff access. They become an ordinary customer account and are
 * signed out everywhere at once (access token AND refresh tokens).
 */
export async function deactivateMember(actor, userId, req, { reason = '' } = {}) {
  const target = await userRepository.findById(userId);
  if (!isActiveStaff(target)) throw fail('Staff member not found.', 404);
  if (isSelf(actor, target)) throw fail('You cannot remove your own access.', 400);

  if (!mayManageLogin(actor, target)) {
    throw fail(isActiveHead(actor) && target.staff.team === actor.staff.team
      ? 'Only HR or an administrator can remove a team head.' : 'You can only remove members of your own team.', 403);
  }

  const updated = await changeLoginWithHistory({
    actor, userId: target._id, action: 'login.removed', reason, req, endSessions: true,
    changes: [{ field: 'access', from: 'on', to: 'off' }],
    write: (session) => userRepository.revokeStaff(target._id, actor._id, new Date(), session),
  });
  if (!updated) throw fail('Staff member not found.', 404);

  auditLogger.logAction(req, 'UPDATE', 'User', target._id, {
    change: 'staff_access_removed', team: target.staff.team, wasHead: target.staff.isHead,
  });
  // Their open tasks go to whoever takes over now, not at the next hourly check (which
  // retries anything that fails here). Loaded when needed: the tasks side is large.
  await import('./staffLeaverTasks.js').then((m) => m.releaseLeaverTasks())
    .catch((err) => console.error('[Staff] moving a leaver’s tasks failed (the hourly check retries):', err.message));
  return publicMember(target);
}

/**
 * The same removal, made by the system the day after `lastDay` (services/staffLeaverAccess.js).
 * False when they no longer have staff access. Moving their tasks is left to the hourly check.
 */
export async function removeLeaverAccess(userId, lastDay) {
  const updated = await changeLoginWithHistory({
    actor: null, userId, action: 'login.removed', reason: `Last day was ${lastDay}`, endSessions: true,
    changes: [{ field: 'access', from: 'on', to: 'off' }],
    write: (session) => userRepository.revokeStaff(userId, null, new Date(), session),
  });
  if (!updated) return false;
  auditLogger.logAction(null, 'UPDATE', 'User', userId, {
    change: 'staff_access_removed', team: updated.staff.team, wasHead: updated.staff.isHead, automatic: true, lastDay,
  });
  return true;
}

/**
 * An admin or HR edits a login: name, mobile, username (company logins), team,
 * head, GTM role. Their history stays attached: it is the same account. HR cannot
 * edit an Admin's login, and nobody changes their own team, role or username here.
 *
 * Name / mobile only: nothing else changes. A change to team, head or GTM role
 * changes what they may do, so every session ends and they sign in again under
 * the new permissions. A username change moves the company login (and its
 * internal address) with it.
 */
export async function updateMember(actor, userId, input = {}, req) {
  if (!managesEveryTeam(actor)) throw fail('Only HR or an administrator can edit team members.', 403);
  const target = await userRepository.findById(userId);
  if (!isActiveStaff(target) && !isAdmin(target)) throw fail('Staff member not found.', 404);
  if (!mayManageLogin(actor, target)) throw fail('Only an administrator can change an Admin login.', 403);

  const set = {};
  const changed = [];
  if (input.name !== undefined && input.name !== target.name) { set.name = String(input.name).trim(); changed.push('name'); }
  if (input.phone !== undefined && input.phone !== target.phone) { set.phone = String(input.phone).trim(); changed.push('phone'); }

  if (input.username !== undefined) {
    const username = normaliseUsername(input.username);
    if (username !== target.username) {
      if (!target.companyAccount) throw fail('Only a company login has a username — this person signs in with their own email.', 400);
      if (!isValidStaffUsername(username)) throw fail(`Username: ${STAFF_USERNAME_HINT}.`, 400);
      const taken = await userRepository.findByUsername(username);
      if (taken && String(taken._id) !== String(target._id)) throw fail('That username is already taken.', 409);
      set.username = username;
      set.email = companyEmailFor(username);
      changed.push('username');
    }
  }

  if (isAdmin(target)) {
    if (input.team !== undefined || input.isHead !== undefined || input.subRole !== undefined) {
      throw fail('An Admin has no team. Take away Admin access first.', 400);
    }
    return saveMember({ actor, target, set, changed, permissionsChange: false, req });
  }

  const team = input.team !== undefined ? input.team : target.staff.team;
  if (!isStaffTeam(team)) throw fail('Choose a team.', 400);
  const isHead = input.isHead !== undefined ? input.isHead === true : !!target.staff.isHead;
  // GTM only: a head has no sub-role; a member keeps (or gets) one, defaulting to lead.
  let subRole = input.subRole !== undefined ? input.subRole : (target.staff.subRole ?? null);
  if (team !== STAFF_TEAMS.SALES || isHead) subRole = null;
  if (subRole && !GTM_SUB_ROLE_VALUES.includes(subRole)) throw fail('Choose a GTM role.', 400);

  const permissionsChange = team !== target.staff.team || isHead !== !!target.staff.isHead
    || (subRole ?? null) !== (target.staff.subRole ?? null);
  if (permissionsChange) {
    set['staff.team'] = team;
    set['staff.isHead'] = isHead;
    set['staff.subRole'] = subRole ?? undefined;
    changed.push('role');
  }
  return saveMember({ actor, target, set, changed, permissionsChange, req });
}

/** The write behind updateMember: one line in the history, naming what moved. */
async function saveMember({ actor, target, set, changed, permissionsChange, req }) {
  if (changed.length === 0) return publicMember(target);
  const endSessions = permissionsChange || changed.includes('username');
  if (endSessions && isSelf(actor, target)) throw fail('Someone else must change your own team, role or username.', 403);

  const shown = { name: 'name', phone: 'phone', username: 'username', 'staff.team': 'team', 'staff.isHead': 'isHead', 'staff.subRole': 'subRole' };
  const changes = Object.entries(shown).filter(([path]) => path in set)
    .map(([path, field]) => ({ field, from: target.get(path) ?? null, to: set[path] ?? null }))
    .filter((c) => c.from !== c.to);
  const unset = Object.keys(set).filter((k) => set[k] === undefined);
  const put = Object.fromEntries(Object.entries(set).filter(([, v]) => v !== undefined));

  let updated;
  try {
    updated = await changeLoginWithHistory({
      actor, userId: target._id, action: 'login.edited', changes, req, endSessions,
      write: (session) => userRepository.changeLogin(
        target._id,
        // Still what it was when we read it: an edit never lands on someone who was just moved, promoted or removed.
        isAdmin(target) ? { role: 'admin' } : { role: 'staff', 'staff.active': true, 'staff.team': target.staff.team, 'staff.isHead': target.staff.isHead ? true : { $ne: true } },
        { set: put, unset, endSessions }, session,
      ),
    });
  } catch (err) {
    if (err?.code === 11000) throw fail('That username is already taken.', 409);
    throw err;
  }
  if (!updated) throw fail('This login was changed by someone else. Reload and try again.', 409);

  auditLogger.logAction(req, 'UPDATE', 'User', target._id, {
    change: 'staff_member_edited', fields: changed,
    from: Object.fromEntries(changes.map((c) => [c.field, c.from])),
    to: Object.fromEntries(changes.map((c) => [c.field, c.to])),
  });
  return publicMember(updated);
}

/**
 * Is the person who sent this invite still allowed to grant it? An invite from a
 * head who has since lost their role must not keep working.
 */
async function inviterStillAuthorised(invite) {
  const inviter = await userRepository.findById(invite.invitedBy);
  if (!inviter || loginPaused(inviter)) return false;
  if (managesEveryTeam(inviter)) return true;
  return isActiveHead(inviter) && inviter.staff.team === invite.team && !invite.isHead;
}

/** Public: what the invite page shows before the password is set. */
export async function verifyInvite(token) {
  const invite = await staffInviteRepository.findRedeemable(hashToken(String(token || '')));
  if (!invite || !(await inviterStillAuthorised(invite))) {
    throw fail('This invite link is invalid or has expired. Ask your team head to send a new one.', 400);
  }
  const existing = await userRepository.findByEmail(invite.email);
  return {
    name: invite.name,
    email: invite.email,
    team: invite.team,
    teamLabel: STAFF_TEAM_LABELS[invite.team],
    isHead: invite.isHead,
    existingAccount: !!existing,
  };
}

/** Public: redeem an invite by setting a password. Grants access exactly once. */
export async function acceptInvite(token, password, req) {
  const tokenHash = hashToken(String(token || ''));
  const pending = await staffInviteRepository.findRedeemable(tokenHash);
  if (!pending || !(await inviterStillAuthorised(pending))) {
    throw fail('This invite link is invalid or has expired. Ask your team head to send a new one.', 400);
  }

  // Claim first, atomically: a second submit of the same link finds nothing to claim.
  const invite = await staffInviteRepository.claim(tokenHash);
  if (!invite) {
    throw fail('This invite link is invalid or has expired. Ask your team head to send a new one.', 400);
  }

  try {
    const passwordHash = await bcrypt.hash(password, await bcrypt.genSalt(10));
    const staff = {
      team: invite.team,
      isHead: invite.isHead,
      active: true,
      addedBy: invite.invitedBy,
      addedAt: new Date(),
    };

    let user = await userRepository.findByEmail(invite.email);
    if (user?.role === 'admin') {
      throw fail('This email belongs to an administrator account and cannot be added to a team.', 409);
    }

    if (user) {
      user = await userRepository.grantStaff(user._id, { passwordHash, staff, phone: invite.phone });
      if (!user) throw fail('This account cannot be added to a team.', 409);
      // A password just changed on an existing account: end every old session.
      await revokeAllRefreshTokens(user);
    } else {
      user = await userRepository.create({
        name: invite.name,
        email: invite.email,
        phone: invite.phone,
        passwordHash,
        role: 'staff',
        staff,
        isVerified: true,
      });
    }

    await staffInviteRepository.setAcceptedUser(invite._id, user._id);
    auditLogger.logAction(req, 'UPDATE', 'User', user._id, {
      change: 'staff_access_granted', team: invite.team, isHead: invite.isHead, inviteId: String(invite._id),
    });

    return { email: user.email, team: invite.team, teamLabel: STAFF_TEAM_LABELS[invite.team] };
  } catch (err) {
    // The account write failed: hand the link back so it can be retried.
    await staffInviteRepository.unclaim(invite._id);
    throw err;
  }
}

// ── Company accounts ────────────────────────────────────────────────────────────

const hashPassword = async (password) => bcrypt.hash(String(password), await bcrypt.genSalt(10));

/**
 * Create a company-owned staff login. Same authority as an invite: an admin for
 * any team (heads or members), a head for members of their own team only. The
 * password is the creator's and stays theirs to manage: the person signs in with
 * it as given, and only HR, an admin or their head changes it.
 *
 * `alsoInTx(user, session)` is saved with the account or not at all (linking it to
 * `employee`, services/hr/employeeLogin.js).
 */
export async function createCompanyAccount(actor, input, req, { alsoInTx = null, employee = null } = {}) {
  const name = String(input.name || '').trim();
  const phone = String(input.phone || '').trim();
  const username = normaliseUsername(input.username);
  const wantsHead = input.isHead === true;
  const subRole = input.subRole ? String(input.subRole) : null;

  let team;
  if (managesEveryTeam(actor)) {
    team = resolveTeamScope(actor, input.team);
  } else if (isActiveHead(actor)) {
    team = resolveTeamScope(actor, input.team);
    if (wantsHead) throw fail('Only HR or an administrator can add a team head.', 403);
  } else {
    throw fail('Only a team head, HR or an administrator can add people.', 403);
  }

  if (subRole && (team !== STAFF_TEAMS.SALES || !GTM_SUB_ROLE_VALUES.includes(subRole))) {
    throw fail('A role (GTM lead, GTM executive, Customer support) applies to the GTM team only.', 400);
  }
  if (!isValidStaffUsername(username)) throw fail(`Username: ${STAFF_USERNAME_HINT}.`, 400);
  if (await userRepository.findByUsername(username)) throw fail('That username is already taken.', 409);
  const email = companyEmailFor(username);
  if (await userRepository.findByEmail(email)) throw fail('That username is already taken.', 409);

  const doc = {
    name,
    email,
    username,
    phone,
    passwordHash: await hashPassword(input.password),
    role: 'staff',
    companyAccount: true,
    isVerified: true,
    staff: {
      team,
      isHead: managesEveryTeam(actor) ? wantsHead : false,
      // GTM: a head has no sub-role; a member defaults to lead.
      ...(team === STAFF_TEAMS.SALES && !wantsHead && subRole ? { subRole } : {}),
      active: true,
      addedBy: actor._id,
      addedAt: new Date(),
    },
  };

  let user;
  try {
    user = await withTx(async (session) => {
      const made = await userRepository.createInSession(doc, session);
      await recordHrAudit({
        action: 'login.created', entity: 'User', entityId: made._id, subject: employee?._id ?? null, actor, req, session,
        changes: [{ field: 'username', from: null, to: username }, { field: 'team', from: null, to: team }, { field: 'isHead', from: null, to: doc.staff.isHead }],
      });
      if (alsoInTx) await alsoInTx(made, session);
      return made;
    });
  } catch (err) {
    // Two people creating the same username at once: the unique index decides.
    if (err?.code === 11000 && !err.keyPattern?.user) throw fail('That username is already taken.', 409);
    throw err;
  }

  auditLogger.logAction(req, 'CREATE', 'User', user._id, {
    change: 'staff_company_account_created', team, isHead: !!user.staff?.isHead, subRole: user.staff?.subRole || null, username,
  });
  return publicMember(user);
}

/**
 * Set a new password on a company account — whenever the admin decides: a
 * routine change, a forgotten password, or someone leaving. Same authority as
 * removing access. Ends every session on the account at once, so the old
 * password stops working everywhere immediately.
 */
export async function resetCompanyPassword(actor, userId, password, req) {
  const target = await userRepository.findById(userId);
  if (!isActiveStaff(target) && !isAdmin(target)) throw fail('Staff member not found.', 404);
  if (isSelf(actor, target)) throw fail('Change your own password from your profile.', 400);
  if (!mayManageLogin(actor, target)) {
    if (isAdmin(target)) throw fail('Only an administrator can change an Admin login.', 403);
    throw fail(isActiveHead(actor) && target.staff.team === actor.staff.team
      ? 'Only HR or an administrator can reset a team head\'s password.' : 'You can only reset passwords for your own team.', 403);
  }
  if (!target.companyAccount) {
    throw fail('This person signs in with their own email — they can reset it from the login page.', 400);
  }

  const passwordHash = await hashPassword(password);
  const updated = await changeLoginWithHistory({
    actor, userId: target._id, action: 'login.password_reset', req, endSessions: true,
    write: (session) => userRepository.setStaffPassword(target._id, passwordHash, session),
  });
  if (!updated) throw fail('Staff member not found.', 404);

  auditLogger.logAction(req, 'UPDATE', 'User', target._id, { change: 'staff_password_reset', team: target.staff?.team ?? null });
  return publicMember(updated);
}

/**
 * A staff member changes their own password. Only for people who sign in with
 * their own email: a company account's password belongs to the company and is
 * changed by the admin (resetCompanyPassword), never by the person. Proves the
 * current one, so a session left open on a shared computer cannot lock the
 * owner out.
 */
export async function changeOwnPassword(actor, { currentPassword, newPassword }, req) {
  if (!isActiveStaff(actor)) throw fail('Not authorized.', 403);
  if (actor.companyAccount) throw fail('Your password is managed by your administrator. Ask them to change it.', 403);
  const user = await userRepository.findById(actor._id);
  if (!user?.passwordHash || !(await bcrypt.compare(String(currentPassword || ''), user.passwordHash))) {
    throw fail('Your current password is not correct.', 400);
  }
  if (String(currentPassword) === String(newPassword)) throw fail('Choose a password different from the current one.', 400);

  const updated = await userRepository.setStaffPassword(user._id, await hashPassword(newPassword));
  if (!updated) throw fail('Not authorized.', 403);
  // Other devices sign out; this one gets fresh cookies from the route.
  await revokeAllRefreshTokens(updated);
  auditLogger.logAction(req, 'UPDATE', 'User', user._id, { change: 'staff_password_changed' });
  return updated;
}

/**
 * Everyone in the panels who has a profile photo, as { userId: url } — one small
 * read the Tasks screens use to put faces on the names their tasks already carry.
 * Panel-only (routes/staff.js sits behind staffOrAdmin); a handful of rows.
 */
export async function listPanelPhotos() {
  const people = await userRepository.findChatUsers();
  const photos = {};
  for (const p of people) if (p.avatar?.url) photos[String(p._id)] = p.avatar.url;
  return photos;
}
