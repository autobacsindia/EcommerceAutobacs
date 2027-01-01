/**
 * Shared calendars with a name (models/CompanyCalendar.js).
 *
 *   admin       makes one for anyone, and runs every one
 *   team head   makes one for their own team; the team's current head runs it
 *   HR          makes one for HR events, for anyone; all of HR runs it
 *   editors     chosen by whoever runs it: add and change its events, not its sharing
 *   the rest    see it when it is shared with them
 *
 * An editor reaches exactly the people the calendar is shared with, nobody else.
 */
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import repo from '../../repositories/companyCalendarRepository.js';
import { CALENDARS_MAX, CALENDAR_NAME_MAX, COMPANY_COLOURS, HEAD_KINDS } from '../../config/companyCalendar.js';
import { STAFF_TEAMS } from '../../config/staff.js';
import { isAdminUser, isHrUser } from '../../middleware/hrAuth.js';
import { oneLine, oneOf } from '../salesCalendar/text.js';
import { assertStaff, audienceLabel, audienceScope, fail, idOf, isHeadUser, kindsFor, sees, same, teamOf } from './access.js';
import { readAudience } from './people.js';

const isHrs = (c) => c.ownerTeam === STAFF_TEAMS.HR;
export const mayMakeCalendar = (u) => kindsFor(u).length > 0;
export const runs = (u, c) => isAdminUser(u) || (!!c.ownerTeam && c.ownerTeam === teamOf(u) && (isHrs(c) ? isHrUser(u) : isHeadUser(u)));
export const mayAddTo = (u, c) => runs(u, c) || c.editors.some((p) => same(p.user, u._id));
const maySee = (u, c) => mayAddTo(u, c) || sees(u, c.audience);
/** What goes in it. HR's calendars hold HR events, so who else is on them stays private. */
export const kindsIn = (c) => (isHrs(c) ? ['hr_event'] : [...HEAD_KINDS]);

const gone = () => fail('This calendar is no longer there.', 404);

const people = (list) => list.map((p) => ({ id: idOf(p.user), name: p.name || 'Someone' }));
export function shapeCalendar(c, viewer) {
  const mine = runs(viewer, c);
  return {
    id: idOf(c._id), name: c.name, colour: c.colour, rev: c.rev, kinds: kindsIn(c), label: audienceLabel(c.audience), can: { add: mayAddTo(viewer, c), run: mine },
    ...(mine && { audience: { mode: c.audience.mode, teams: c.audience.teams, people: people(c.audience.people) }, editors: people(c.editors) }),
  };
}

export async function calendarsOf(actor) {
  const or = [...audienceScope(actor), { 'editors.user': actor._id }];
  if (isHeadUser(actor) || isHrUser(actor)) or.push({ ownerTeam: teamOf(actor) });
  const list = await repo.openOnes(isAdminUser(actor) ? {} : { $or: or }, CALENDARS_MAX);
  return list.filter((c) => maySee(actor, c)).map((c) => shapeCalendar(c, actor));
}

/** The calendar a new event goes in. */
export async function calendarToAddTo(actor, id, kind) {
  const c = mongoose.isValidObjectId(id) ? await repo.findById(id) : null;
  if (!c || c.closedAt || !maySee(actor, c)) throw gone();
  if (!mayAddTo(actor, c)) throw fail('You can look at this calendar but not add to it.', 403);
  if (!kindsIn(c).includes(kind)) throw fail('This kind of event does not go in that calendar.');
  return c;
}

function readName(raw) {
  const name = oneLine(raw, CALENDAR_NAME_MAX, 'The name');
  if (!name) throw fail('Give the calendar a name.');
  return name;
}
const readColour = (raw) => oneOf(raw, COMPANY_COLOURS, 'Pick one of the colours.');
const kindToShare = (ownerTeam) => (ownerTeam === STAFF_TEAMS.HR ? 'hr_event' : 'event');
async function readEditors(actor, kind, raw, current = []) {
  if (!Array.isArray(raw)) throw fail('Pick who else may add to it.');
  return raw.length ? (await readAudience(actor, kind, { mode: 'people', people: raw }, { audience: { people: current } }, { teamOnly: true })).people : [];
}
/** Whoever adds to a calendar for chosen people is one of them. */
const withEditors = (audience, editors) => (audience.mode !== 'people' ? audience
  : { ...audience, people: [...audience.people, ...editors.filter((p) => !audience.people.some((x) => same(x.user, p.user)))] });
const entry = (actor, what) => ({ at: new Date(), by: actor._id, byName: actor.name || '', what });

/** POST /calendars { clientId, name, colour, audience, editors } */
export async function createCalendar(actor, body = {}) {
  assertStaff(actor);
  if (!mayMakeCalendar(actor)) throw fail('Team heads, HR and admins make shared calendars.', 403);
  if (typeof body.clientId !== 'string' || !/^[\w-]{8,64}$/.test(body.clientId)) throw fail('Please reload and try again.');
  const _id = new mongoose.Types.ObjectId(crypto.createHash('sha256').update(`calendar:${idOf(actor._id)}:${body.clientId}`).digest('hex').slice(0, 24));
  const first = await repo.findById(_id);
  if (first) return shapeCalendar(first, actor);
  const ownerTeam = isAdminUser(actor) ? '' : isHrUser(actor) ? STAFF_TEAMS.HR : teamOf(actor);
  const kind = kindToShare(ownerTeam);
  const [name, colour] = [readName(body.name), readColour(body.colour)];
  const editors = await readEditors(actor, kind, body.editors ?? []);
  const audience = withEditors(await readAudience(actor, kind, body.audience, null, { teamOnly: true }), editors);
  if (await repo.countOpen() >= CALENDARS_MAX) throw fail(`There are already ${CALENDARS_MAX} shared calendars. Close one first.`);
  try {
    return shapeCalendar(await repo.create({ _id, name, colour, audience, editors, ownerTeam, createdBy: actor._id, createdByName: actor.name || '', log: [entry(actor, 'made')] }), actor);
  } catch (err) {
    const winner = err?.code === 11000 ? await repo.findById(_id) : null;
    if (!winner) throw err;
    return shapeCalendar(winner, actor);
  }
}

async function change(actor, id, rev, read) {
  assertStaff(actor);
  const c = mongoose.isValidObjectId(id) ? await repo.findById(id) : null;
  if (!c || !maySee(actor, c)) throw gone();
  if (!runs(actor, c)) throw fail('Only whoever runs this calendar can change it.', 403);
  const { set, what } = await read(c);
  const saved = rev === c.rev ? await repo.update(c._id, rev, set, entry(actor, what)) : null;
  if (!saved) throw fail('Someone changed this calendar just now. Reload and try again.', 409);
  return shapeCalendar(saved, actor);
}

/** PATCH /calendars/:id { rev, name, colour, audience, editors } */
export const updateCalendar = (actor, id, body = {}) => change(actor, id, body.rev, async (c) => {
  if (c.closedAt) throw gone();
  const kind = kindToShare(c.ownerTeam);
  const editors = body.editors === undefined ? c.editors : await readEditors(actor, kind, body.editors, c.editors);
  const audience = withEditors(body.audience === undefined ? c.audience : await readAudience(actor, kind, body.audience, c, { teamOnly: true }), editors);
  const set = { name: body.name === undefined ? c.name : readName(body.name), colour: body.colour === undefined ? c.colour : readColour(body.colour), audience, editors };
  return { set, what: `${set.name}: ${audienceLabel(audience)}; ${editors.map((p) => p.name).join(', ') || 'nobody else'} may add`.slice(0, 500) };
});
/** POST /calendars/:id/close and /reopen { rev }: its events go and come back with it. */
export const closeCalendar = (actor, id, { rev } = {}) => change(actor, id, rev, async () => ({ set: { closedAt: new Date() }, what: 'closed' }));
export const reopenCalendar = (actor, id, { rev } = {}) => change(actor, id, rev, async () => ({ set: { closedAt: null }, what: 'opened again' }));
