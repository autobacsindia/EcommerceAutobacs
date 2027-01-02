/** What an admin does: add an account, connect and disconnect it, and say who may use it. */
import crypto from 'crypto';
import mongoose from 'mongoose';
import repo from '../../repositories/googleConnectionRepository.js';
import userRepository from '../../repositories/userRepository.js';
import { CONNECTIONS_MAX, CONNECT_TTL_MS, GOOGLE_SERVICES, GOOGLE_SERVICE_KEYS, PEOPLE_MAX, googleClient, workspaceDomain } from '../../config/googleConnections.js';
import { STAFF_TEAM_VALUES } from '../../config/staff.js';
import { decryptField, encryptField, encryptionAvailable } from '../../utils/fieldEncryption.js';
import { isFeatureOn } from '../featureFlagService.js';
import { fail, idOf } from '../salesCalendar/access.js';
import { usableBy } from './access.js';
import { exchangeCode, revoke, signInUrl, signedInAccount } from './oauthClient.js';

const GONE = () => fail('This Google account is not on the list any more.', 404);
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const people = (list) => list.map((p) => ({ id: idOf(p.user), name: p.name || 'Someone' }));

/** Named field by field, so nothing secret can slip out when the record grows. */
const shape = (c) => ({
  id: c._id, account: c.account, service: c.service, serviceLabel: GOOGLE_SERVICES[c.service].label,
  status: c.status, connectedAt: c.connectedAt, connectedByName: c.connectedByName, lastOkAt: c.lastOkAt, brokenAt: c.brokenAt,
  teams: c.teams, allow: people(c.allow), deny: people(c.deny), rev: c.rev,
});

export const isSetUp = () => !!googleClient() && encryptionAvailable();

export async function overview() {
  const [list, staff, staffOn] = await Promise.all([repo.list(), userRepository.findActiveStaff(), isFeatureOn('team-panel', 'google-services')]);
  return {
    ready: isSetUp(), staffOn, domain: workspaceDomain(), connections: list.map(shape),
    services: GOOGLE_SERVICE_KEYS.map((key) => ({ key, label: GOOGLE_SERVICES[key].label })),
    staff: staff.map((u) => ({ id: idOf(u._id), name: u.name || 'Someone', team: u.staff.team })),
  };
}

/** What this person may use. Nothing about who else may. */
export const mine = async (user) => (await usableBy(await repo.list(), user))
  .map((c) => ({ id: c._id, account: c.account, service: c.service, serviceLabel: GOOGLE_SERVICES[c.service].label, connected: c.status === 'connected' }));

const readTeams = (raw) => {
  if (!Array.isArray(raw) || !raw.every((t) => STAFF_TEAM_VALUES.includes(t))) throw fail('Pick teams from the list.');
  return [...new Set(raw)];
};

/** People already on the list stay, even if they have left since; anyone new must be active staff. */
async function readPeople(raw, current) {
  if (!Array.isArray(raw) || !raw.every((x) => typeof x === 'string' && mongoose.isValidObjectId(x))) throw fail('Pick people from the list.');
  const ids = [...new Set(raw)];
  if (ids.length > PEOPLE_MAX) throw fail(`Pick at most ${PEOPLE_MAX} people.`);
  const kept = new Map(current.map((p) => [idOf(p.user), p]));
  const added = new Map((await userRepository.findChatUsersByIds(ids.filter((id) => !kept.has(id)))).filter((u) => u.role === 'staff').map((u) => [idOf(u._id), u]));
  return ids.map((id) => {
    if (kept.has(id)) return kept.get(id);
    const u = added.get(id);
    if (!u) throw fail('Someone you picked is no longer on the staff list.');
    return { user: u._id, name: u.name || 'Someone' };
  });
}

export async function addConnection(body = {}) {
  const account = typeof body.account === 'string' ? body.account.trim().toLowerCase() : '';
  const domain = workspaceDomain();
  const [local, host, ...rest] = account.split('@');
  if (rest.length || host !== domain || !/^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/.test(local)) throw fail(`Enter a company address that ends in @${domain}.`);
  if (!GOOGLE_SERVICE_KEYS.includes(body.service)) throw fail('Pick what to connect.');
  const teams = readTeams(body.teams ?? []);
  if ((await repo.count()) >= CONNECTIONS_MAX) throw fail('There are too many accounts on the list.');
  try {
    return shape(await repo.create({ _id: `${body.service}:${account}`, account, service: body.service, teams }));
  } catch (err) {
    if (err?.code === 11000) throw fail('This account is already on the list.', 409);
    throw err;
  }
}

export async function updateAccess(id, body = {}) {
  const c = await repo.findById(id);
  if (!c) throw GONE();
  const set = {
    teams: body.teams === undefined ? c.teams : readTeams(body.teams),
    allow: body.allow === undefined ? c.allow : await readPeople(body.allow, c.allow),
    deny: body.deny === undefined ? c.deny : await readPeople(body.deny, c.deny),
  };
  const denied = new Set(set.deny.map((p) => idOf(p.user)));
  if (set.allow.some((p) => denied.has(idOf(p.user)))) throw fail('The same person cannot be both added and blocked.');
  const saved = Number.isInteger(body.rev) ? await repo.updateAccess(id, body.rev, set) : null;
  if (!saved) throw fail('Someone changed this just now. Reload and try again.', 409);
  const ids = (list) => list.map((p) => idOf(p.user));
  const view = (x) => ({ teams: x.teams, allow: ids(x.allow), deny: ids(x.deny) });
  return { connection: shape(saved), change: { from: view(c), to: view(saved) } };
}

/** The address the admin's browser goes to next. */
export async function startConnect(admin, id) {
  if (!isSetUp()) throw fail('Google is not set up on the server yet.', 503);
  const c = await repo.findById(id);
  if (!c) throw GONE();
  const state = `${Buffer.from(c._id).toString('base64url')}.${crypto.randomBytes(32).toString('base64url')}`;
  const verifier = crypto.randomBytes(48).toString('base64url');
  await repo.startConnect(c._id, { stateHash: hash(state), verifier: encryptField(verifier), by: admin._id, until: new Date(Date.now() + CONNECT_TTL_MS) });
  return signInUrl(googleClient(), { scope: GOOGLE_SERVICES[c.service].scope, state, verifier, account: c.account, domain: workspaceDomain() });
}

/** Back from Google. Refuses anything but the account, and the permission, that was asked for. */
export async function finishConnect(admin, { state, code } = {}) {
  const client = googleClient();
  if (!client || !isSetUp()) throw fail('Google is not set up on the server yet.', 503);
  if (typeof state !== 'string' || typeof code !== 'string' || state.length > 600 || code.length > 2000) throw fail('This link is not complete. Start again from Google accounts.');
  const c = await repo.takePending(Buffer.from(state.split('.')[0], 'base64url').toString('utf8'), hash(state), admin._id, new Date());
  if (!c) throw fail('This link was used already or is too old. Start again from Google accounts.', 409);

  let out;
  try {
    out = await exchangeCode(client, code, decryptField(c.pending.verifier));
  } catch (err) {
    console.error(`[google] connect not finished: ${err.googleCode || 'unknown'}`);
    throw fail('Google did not accept the sign-in. Please try again.', 502);
  }

  const who = signedInAccount(out.id_token, client);
  if (!who || who.email !== c.account || who.domain !== workspaceDomain()) {
    // Google cancels every pass of an account together, so one that is in use is left alone.
    if (out.refresh_token && who && !(await repo.isAccountConnected(who.email))) await revoke(out.refresh_token);
    throw fail(`You signed in to a different Google account. Please try again and choose ${c.account}.`, 409);
  }
  if (!String(out.scope || '').split(' ').includes(GOOGLE_SERVICES[c.service].scope)) throw fail('The permission was not ticked. Please try again and allow it.', 409);
  if (!out.refresh_token) throw fail('Google did not give a lasting permission. Please try again.', 502);

  const saved = await repo.connected(c._id, c.gen, { token: encryptField(out.refresh_token), byName: admin.name || 'Admin', now: new Date() });
  if (!saved) throw fail('This account was changed while you were signing in. Please try again.', 409);
  return shape(saved);
}

/** Ours first, then Google's: whatever Google answers, the server cannot use it any more. */
export async function disconnect(id) {
  const before = await repo.disconnect(id);
  if (!before) throw GONE();
  let cancelled = true;
  if (before.token) {
    try {
      cancelled = await revoke(decryptField(before.token));
    } catch {
      cancelled = false;
    }
  }
  return { connection: shape(await repo.findById(id)), cancelledAtGoogle: cancelled };
}

export async function removeConnection(id) {
  if (!(await repo.remove(id)).deletedCount) throw fail('Disconnect this account first.', 409);
}
