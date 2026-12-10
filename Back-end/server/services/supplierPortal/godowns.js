/**
 * A supplier's godowns — the places they keep stock (Autobacs Partner app).
 * Suppliers run their own inventory (owner, 2026-12-09); godowns added 2026-12-10.
 *
 * Every supplier has a main godown (id 'main'), which they may rename, plus up
 * to MAX_GODOWNS more. A godown that still holds stock cannot be closed: its
 * stock has to be moved or counted out first. A closed godown can be reopened.
 *
 * Supplier-side only: nothing here changes what the website shows.
 */
import mongoose from 'mongoose';
import accounts from '../../repositories/supplierAccountRepository.js';
import listingRepo from '../../repositories/supplierListingRepository.js';
import { GODOWN_NAME_MAX, MAIN_GODOWN_DEFAULT_NAME, MAX_GODOWNS } from '../../config/supplierPortal.js';
import { fail, notFound } from './errors.js';
import { onlyKeys, str } from './validate.js';
import { MAIN } from './godownStock.js';

const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const keyOf = (name) => name.trim().toLowerCase().replace(/\s+/g, ' ');

const mainName = (a) => a.mainGodownName || MAIN_GODOWN_DEFAULT_NAME;

/** Every godown as the app shows it, main first. `units` from godownUnits() when given. */
export function godownViews(account, units = null) {
  const others = new Map((units?.others || []).map((o) => [String(o._id), o.units]));
  const otherSum = [...others.values()].reduce((n, u) => n + u, 0);
  return [
    { id: MAIN, name: mainName(account), main: true, active: true, ...(units ? { units: Math.max(0, units.total - otherSum) } : {}) },
    ...(account.godowns || []).map((g) => ({
      id: String(g._id), name: g.name, main: false, active: g.active !== false, ...(units ? { units: others.get(String(g._id)) || 0 } : {}),
    })),
  ];
}

async function account(ownerId) {
  const a = await accounts.findById(ownerId);
  if (!a) throw notFound();
  return a;
}

/**
 * The godown an API value names, as stored: null for the main godown, else its
 * ObjectId. `undefined`/null/'main' = main. Unknown → 400; closed → 400 unless allowClosed.
 */
export function resolveGodown(acct, value, { label = 'Godown', allowClosed = false } = {}) {
  if (value === undefined || value === null || value === MAIN) return null;
  const g = isId(value) ? (acct.godowns || []).find((x) => String(x._id) === String(value)) : null;
  if (!g) throw fail(400, 'UNKNOWN_GODOWN', `${label}: that godown was not found. Reload and try again.`, { field: label });
  if (g.active === false && !allowClosed) throw fail(400, 'GODOWN_CLOSED', `"${g.name}" is closed. Reopen it first.`, { field: label });
  return g._id;
}

export const godownName = (acct, id) => (id ? (acct.godowns || []).find((g) => String(g._id) === String(id))?.name || 'Godown' : mainName(acct));

function assertUniqueName(acct, name, exceptId = null) {
  const k = keyOf(name);
  const taken = (exceptId !== MAIN && keyOf(mainName(acct)) === k)
    || (acct.godowns || []).some((g) => String(g._id) !== String(exceptId) && keyOf(g.name) === k);
  if (taken) throw fail(409, 'GODOWN_NAME_TAKEN', `You already have a godown called "${name}".`, { field: 'name' });
}

/** GET /partner/godowns */
export async function list(ownerId) {
  const [acct, units] = await Promise.all([account(ownerId), listingRepo.godownUnits(ownerId)]);
  return { godowns: godownViews(acct, units) };
}

/** POST /partner/godowns { name } */
export async function add(ownerId, body) {
  onlyKeys(body, ['name']);
  const name = str(body.name, 'name', { min: 1, max: GODOWN_NAME_MAX });
  const acct = await account(ownerId);
  if ((acct.godowns || []).length >= MAX_GODOWNS) throw fail(409, 'TOO_MANY_GODOWNS', `Up to ${MAX_GODOWNS} godowns besides the main one. Reopen a closed one instead.`);
  assertUniqueName(acct, name);
  // The length in the filter makes two quick taps add one godown, not two past the cap.
  const saved = await accounts.updateWhere(
    { _id: ownerId, [`godowns.${MAX_GODOWNS - 1}`]: { $exists: false }, 'godowns.name': { $ne: name } },
    { $push: { godowns: { _id: new mongoose.Types.ObjectId(), name, active: true } } },
  );
  if (!saved) throw fail(409, 'GODOWN_NAME_TAKEN', `You already have a godown called "${name}".`, { field: 'name' });
  return list(ownerId);
}

/** PATCH /partner/godowns/:id { name?, active? } — 'main' can only be renamed. */
export async function update(ownerId, id, body) {
  onlyKeys(body, ['name', 'active']);
  const acct = await account(ownerId);
  const name = body.name === undefined ? undefined : str(body.name, 'name', { min: 1, max: GODOWN_NAME_MAX });
  if (body.active !== undefined && typeof body.active !== 'boolean') throw fail(400, 'INVALID_FIELD', 'active must be true or false.', { field: 'active' });

  if (id === MAIN) {
    if (body.active !== undefined) throw fail(400, 'MAIN_GODOWN', 'The main godown cannot be closed.', { field: 'active' });
    if (name !== undefined) {
      assertUniqueName(acct, name, MAIN);
      await accounts.updateWhere({ _id: ownerId }, { $set: { mainGodownName: name } });
    }
    return list(ownerId);
  }
  const g = isId(id) ? (acct.godowns || []).find((x) => String(x._id) === String(id)) : null;
  if (!g) throw notFound();
  const set = {};
  if (name !== undefined) {
    assertUniqueName(acct, name, id);
    set['godowns.$.name'] = name;
  }
  if (body.active === false && g.active !== false) {
    if (await listingRepo.godownHasStock(ownerId, g._id)) {
      throw fail(409, 'GODOWN_HAS_STOCK', `"${g.name}" still has stock. Move it to another godown, or count it to 0, before closing.`);
    }
    set['godowns.$.active'] = false;
  }
  if (body.active === true) set['godowns.$.active'] = true;
  if (Object.keys(set).length) await accounts.updateWhere({ _id: ownerId, 'godowns._id': g._id }, { $set: set });
  return list(ownerId);
}
