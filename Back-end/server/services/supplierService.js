/**
 * The supplier directory — saved once by procurement, picked from a list when a
 * supplier payment is raised (services/paymentRequestService.js).
 *
 * ── WHO DOES WHAT (enforced here; the UI only reflects it) ──────────────────────
 *   add / edit / deactivate    procurement (and admin)
 *   see                        procurement, accounts, admin
 *   pick (payment form)        any active staff member: active suppliers by name
 *                              start only, with what the picker shows — no contact,
 *                              GST, address, notes or supplier credit (owner,
 *                              2026-11-25: everyone raises "Pay a supplier")
 *   save a new one from a      any active staff member, refused when the name or the
 *   payment (createFromPayment)  phone is already saved, so it is picked instead
 *   full account number        procurement and admin (to check and edit it);
 *                              accounts with "Show number" (POST /:id/account-number),
 *                              logged in the audit log each time (owner, 2026-11-19).
 *                              Lists show the last 4 only. Nobody else, ever.
 *
 * Editing where the money goes stamps bankChangedAt, and payments raised soon
 * after carry a warning — see BANK_CHANGE_WARN_DAYS.
 */
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import supplierRepository from '../repositories/supplierRepository.js';
import { decryptField } from '../utils/fieldEncryption.js';
import { cleanPayee, maskAccount } from '../utils/payee.js';
import { STAFF_TEAMS } from '../config/staff.js';
import { and, keysetPage, plainQuery, searchClauses, searchWords } from '../utils/listQuery.js';
import { nameKeyOf } from '../utils/supplierParts.js';
import { canonicalCity } from '../config/shipsFromCities.js';
import { STATES } from './locations/indiaPlaces.js';
import { addPlace, checkLocation, customerCityOfDistrict, locationText, placesOf } from './locations/supplierLocations.js';
import { cleanRichTextWithin } from '../utils/richText.js';
import { ratingsBeside } from './supplierFeedbackService.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
// Notes may be formatted (utils/richText.js); the limit counts the words, not the markup.
const NOTES_MAX = 1000;
function cleanNotes(raw) {
  const { value, tooLong } = cleanRichTextWithin(raw, NOTES_MAX);
  if (tooLong) throw fail(`The notes are too long (${NOTES_MAX} characters at most).`, 400);
  return value;
}
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** A payment raised this soon after a bank-detail change carries a warning. */
export const BANK_CHANGE_WARN_DAYS = 30;
const PAGE_SIZE = 50;

const isAdmin = (u) => u?.role === 'admin';
const onTeam = (u, team) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === team;
export const mayEditSuppliers = (u) => isAdmin(u) || onTeam(u, STAFF_TEAMS.PROCUREMENT);
/**
 * Correct a saved supplier (name, contact, pay details, hide / show): the editors above and
 * Accounts (owner decision 2026-12-15). Accounts gives a reason and procurement is told.
 * The full account number still reaches Accounts only through the audited reveal: an
 * empty account-number box from Accounts keeps the saved number.
 */
const mayCorrect = (u) => mayEditSuppliers(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS);
const FIELD_LABELS = Object.freeze({ name: 'name', contactPerson: 'contact person', phone: 'phone', email: 'email', gstin: 'GSTIN', address: 'address', shipsFromCity: 'ships-from city', notes: 'notes' });
/** Which fields an update changes, in words (never the account number itself). */
function changedFields(before, clean, changedBank) {
  const out = Object.keys(FIELD_LABELS).filter((k) => k in clean && String(clean[k] ?? '') !== String(before[k] ?? '')).map((k) => FIELD_LABELS[k]);
  if ('location' in clean && locationText(clean.location) !== locationText(before.location)) out.push('location');
  if (changedBank) out.push('payment details');
  return out;
}
/** Accounts (not the usual editors) correcting it: the reason, required. */
function accountsReason(actor, input) {
  const why = String(input?.reason || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!mayEditSuppliers(actor) && why.length < 3) throw fail('Say why you are changing it — procurement is told.', 400);
  return why;
}
/**
 * An empty account-number box keeps the saved number, whoever edits: the lists never
 * load the full number, so every editor sees "Saved: …1234 — leave empty to keep it".
 */
function keepHiddenAccount(before, input) {
  const p = input?.payment;
  if (!p || p.method !== 'bank' || before.payment?.method !== 'bank') return input;
  if (String(p.accountNumber || '').trim()) return input;
  return { ...input, payment: { ...p, accountNumber: plainAccount(before) } };
}
async function tellEdited(actor, doc, fields, why) {
  try {
    const { postSystemMessage } = await import('./chatService.js');
    await postSystemMessage('team:procurement', `✏️ ${actor.name || 'Accounts'} (accounts) corrected supplier ${doc.name}: ${fields.join(', ') || 'no change'}. Reason: “${why.slice(0, 200)}”.`, {
      key: `Supplier-${idOf(doc._id)}-edited-${new Date(doc.updatedAt || Date.now()).getTime()}`,
    });
  } catch (err) {
    console.error('[Supplier] chat update failed (ignored):', err.message);
  }
}
const maySeeSuppliers = (u) => mayEditSuppliers(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS);
const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;
/** The payment form's picker and "Save as a new supplier" — everyone who raises a supplier payment. */
const mayPickSuppliers = (u) => maySeeSuppliers(u) || isActiveStaff(u);
/** Who may see a supplier's full account number (accounts only by asking — revealAccount). */
export const mayRevealAccount = maySeeSuppliers;

export { nameKeyOf };
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const GSTIN = /^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The city customers may read as "Partner warehouse, <city>": from the fixed list, or empty. */
function cleanShipsFromCity(raw) {
  if (!String(raw ?? '').trim()) return '';
  const city = canonicalCity(raw);
  if (!city) throw fail('Choose the ships-from city from the list, or leave it empty.', 400);
  return city;
}

/**
 * Where they are, and the city customers read for it. Only what this edit changes:
 *   - not sent, or what is already saved (even a city no longer on the list): left alone;
 *   - a location: checked, and the customer's city follows from its district;
 *   - a location cleared (null): both are cleared;
 *   - only a city, and another one (an RV Workspace app from before locations): the saved
 *     location says otherwise, so it goes.
 */
async function cleanWhere(input, before = null) {
  const saved = before?.location || null;
  if (input.location) return (await checkLocation(input.location, saved)) || {};
  if (input.location === null && saved) return { location: null, shipsFromCity: '' };
  if (input.shipsFromCity === undefined) return {};
  if (before && String(input.shipsFromCity ?? '').trim() === (before.shipsFromCity || '')) return {};
  const shipsFromCity = cleanShipsFromCity(input.shipsFromCity);
  return { shipsFromCity, ...(saved && shipsFromCity !== before.shipsFromCity ? { location: null } : {}) };
}

/** States and districts, and whether this person may add a town. */
export function locationList(actor) {
  if (!maySeeSuppliers(actor)) throw fail('Not authorized.', 403);
  return { states: STATES, canAdd: mayEditSuppliers(actor) };
}
/** The towns of one district. */
export async function districtPlaces(actor, districtCode) {
  if (!maySeeSuppliers(actor)) throw fail('Not authorized.', 403);
  return { places: await placesOf(districtCode), customerCity: customerCityOfDistrict(districtCode) };
}
/** A town the list does not have: procurement and the admin. */
export async function addLocationPlace(actor, input, req) {
  if (!mayEditSuppliers(actor)) throw fail('Only procurement (or an admin) adds places.', 403);
  const isSupplierName = async (name) => Boolean(await supplierRepository.findByNameKey(nameKeyOf(name)));
  const out = await addPlace(actor, input, { isSupplierName });
  if (out.created) auditLogger.logAction(req, 'CREATE', 'SupplierPlace', null, { name: out.place.name, districtCode: input.districtCode });
  return out;
}

/** The supplier's details, checked. Payment details go through the same check as a payment. */
function cleanSupplier(input = {}) {
  const name = text(input.name, 120).replace(/\s+/g, ' ');
  if (name.length < 2) throw fail('Enter the supplier\'s name.', 400);
  const gstin = text(input.gstin, 15).toUpperCase();
  if (gstin && !GSTIN.test(gstin)) throw fail('That GST number does not look right (15 characters, e.g. 32ABCDE1234F1Z5).', 400);
  const email = text(input.email, 160).toLowerCase();
  if (email && !EMAIL.test(email)) throw fail('Enter a valid email address, or leave it empty.', 400);
  return {
    name,
    nameKey: nameKeyOf(name),
    contactPerson: text(input.contactPerson, 120),
    phone: text(input.phone, 20),
    email,
    gstin,
    address: text(input.address, 500),
    notes: cleanNotes(input.notes),
    payment: cleanPayment(input.payment, name),
  };
}

/** How we pay them: bank, UPI, or 'none' (not known yet — e.g. saved from a price enquiry). Shared with courier partners. */
export function cleanPayment(raw, name) {
  if (raw?.method === 'none') {
    return { method: 'none', upiId: '', accountName: '', accountNumber: '', accountLast4: '', ifsc: '', swift: '', bankName: '' };
  }
  const payee = cleanPayee({ ...(raw || {}), name });
  return payee.method === 'upi'
    ? { method: 'upi', upiId: payee.upiId, accountName: '', accountNumber: '', accountLast4: '', ifsc: '', swift: '', bankName: '' }
    : {
      method: 'bank', upiId: '', accountName: payee.accountName, accountNumber: payee.accountNumber,
      accountLast4: payee.accountNumber.slice(-4), ifsc: payee.ifsc, swift: payee.swift, bankName: payee.bankName,
    };
}

/** Where the money goes — the fields whose change is worth a warning. */
export const destination = (p = {}) => [p.method, p.upiId, p.accountNumber, p.ifsc, p.swift].map((v) => String(v || '')).join('|');

const plainAccount = (s) => (s?.payment?.accountNumber ? decryptField(s.payment.accountNumber) : '');

/** What the panel shows. The full account number only to those who edit it. */
export function shape(s, viewer) {
  const full = mayEditSuppliers(viewer);
  const account = full ? plainAccount(s) : '';
  return {
    id: idOf(s._id),
    name: s.name,
    contactPerson: s.contactPerson || '',
    phone: s.phone || '',
    email: s.email || '',
    gstin: s.gstin || '',
    address: s.address || '',
    shipsFromCity: s.shipsFromCity || '',
    location: s.location || null,
    notes: s.notes || '',
    payment: {
      method: s.payment?.method,
      upiId: s.payment?.upiId || '',
      accountName: s.payment?.accountName || '',
      accountNumber: full ? account : '',
      accountMasked: s.payment?.accountLast4 ? maskAccount(`XXXXXXXX${s.payment.accountLast4}`) : '',
      ifsc: s.payment?.ifsc || '',
      swift: s.payment?.swift || '',
      bankName: s.payment?.bankName || '',
    },
    active: s.active !== false,
    bankChangedAt: s.bankChangedAt || null,
    bankChangedBy: s.bankChangedByName || '',
    updatedAt: s.updatedAt,
    can: { edit: mayCorrect(viewer), revealAccount: !full && mayRevealAccount(viewer) && !!s.payment?.accountLast4 },
  };
}

const duplicate = (err) => err?.code === 11000;
const DUPLICATE = 'A supplier with this name is already saved — pick it from the list, or add something to tell them apart (e.g. the city).';

/** The last ten digits of a phone number ('' when it has fewer than ten). */
export const phoneKeyOf = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
};

/**
 * "Save as a new supplier" on a payment, for whoever raises it. A supplier saved
 * twice splits their payments across two names and breaks the one-transfer batch,
 * so this refuses when one is already saved with the same name (any case or
 * spacing — nameKey) or the same phone (last ten digits), naming it so it is
 * picked from the list instead. Procurement fixes or merges details in Suppliers.
 */
export async function createFromPayment(actor, input, req) {
  if (!mayPickSuppliers(actor)) throw fail('Not authorized.', 403);
  const clean = { ...cleanSupplier(input), ...(await cleanWhere(input)) };
  const phoneKey = phoneKeyOf(clean.phone);
  const same = await supplierRepository.findByNameKey(clean.nameKey)
    || (phoneKey ? await supplierRepository.findByPhoneKey(phoneKey) : null);
  if (same) {
    const how = same.nameKey === clean.nameKey ? 'this name' : 'this phone number';
    const off = same.active === false ? ' (marked inactive — ask procurement to reactivate it)' : '';
    throw fail(`“${same.name}” is already saved with ${how}${off} — pick it from the list instead of saving a new supplier.`, 409);
  }
  return insert(actor, clean, req);
}

export async function create(actor, input, req) {
  if (!mayEditSuppliers(actor)) throw fail('Only procurement (or an admin) adds suppliers.', 403);
  return insert(actor, { ...cleanSupplier(input), ...(await cleanWhere(input)) }, req);
}

async function insert(actor, clean, req) {
  try {
    const doc = await supplierRepository.create({ ...clean, active: true, createdByName: actor.name || '', updatedByName: actor.name || '' });
    auditLogger.logAction(req, 'CREATE', 'Supplier', doc._id, { name: doc.name });
    return shape(await supplierRepository.findById(doc._id, { account: true }), actor);
  } catch (err) {
    if (duplicate(err)) throw fail(DUPLICATE, 409);
    throw err;
  }
}

export async function update(actor, id, input, req) {
  if (!mayCorrect(actor)) throw fail('Only procurement, accounts or an admin edit suppliers.', 403);
  const why = accountsReason(actor, input);
  const before = await load(id, { account: true });
  const clean = { ...cleanSupplier(keepHiddenAccount(before, input)), ...(await cleanWhere(input, before)) };
  const set = { ...clean, updatedByName: actor.name || '' };
  if (typeof input.active === 'boolean') set.active = input.active;
  // Adding the first details to a 'none' supplier is not a change of destination (as on create).
  const changedBank = before.payment?.method !== 'none'
    && destination({ ...before.payment, accountNumber: plainAccount(before) }) !== destination(clean.payment);
  if (changedBank) Object.assign(set, { bankChangedAt: new Date(), bankChangedByName: actor.name || '' });
  try {
    const doc = await supplierRepository.update(id, set);
    const fields = changedFields(before, clean, changedBank);
    auditLogger.logAction(req, 'UPDATE', 'Supplier', id, { bankChanged: changedBank, active: set.active, fields, ...(why ? { reason: why } : {}) });
    if (!mayEditSuppliers(actor)) await tellEdited(actor, doc, fields, why);
    return shape(doc, actor);
  } catch (err) {
    if (duplicate(err)) throw fail(DUPLICATE, 409);
    throw err;
  }
}

/** Hide from (or bring back to) the picker. Never a delete: payments point here. */
export async function setActive(actor, id, active, req) {
  if (!mayCorrect(actor)) throw fail('Only procurement, accounts or an admin edit suppliers.', 403);
  await load(id);
  const doc = await supplierRepository.update(id, { active: Boolean(active), updatedByName: actor.name || '' });
  auditLogger.logAction(req, 'UPDATE', 'Supplier', id, { active: Boolean(active) });
  return shape(doc, actor);
}

async function load(id, opts) {
  if (!/^[a-f0-9]{24}$/i.test(String(id))) throw fail('Supplier not found.', 404);
  const s = await supplierRepository.findById(id, opts);
  if (!s) throw fail('Supplier not found.', 404);
  return s;
}

/**
 * The full account number, for accounts (and procurement / admin) who ask to see it.
 * Every reveal is written to the audit log: "<who> viewed the account number of <supplier>".
 */
export async function revealAccount(actor, id, req) {
  if (!mayRevealAccount(actor)) throw fail('Not authorized.', 403);
  const s = await load(id, { account: true });
  const accountNumber = plainAccount(s);
  if (!accountNumber) throw fail(`${s.name} has no bank account saved.`, 404);
  // Logged before it is shown: no record, no number.
  const logged = await auditLogger.logAction(req, 'VIEW_ACCOUNT_NUMBER', 'Supplier', s._id, {
    summary: `${actor.name || 'Someone'} viewed the account number of ${s.name}`, team: actor.staff?.team || actor.role,
  });
  if (!logged) throw fail('Could not record this view — try again in a moment.', 503);
  return { accountNumber };
}

/** `rating` for procurement and the admin only; no such field for anyone else (services/supplierFeedbackService.js). */
const ratingOf = (ratings, s) => (ratings ? { rating: ratings.get(String(s._id)) } : {});

export async function get(actor, id) {
  if (!maySeeSuppliers(actor)) throw fail('Not authorized.', 403);
  const s = await load(id, { account: mayEditSuppliers(actor) });
  const { balancesForSuppliers } = await import('./supplierLedgerService.js');
  const [credit, ratings] = await Promise.all([balancesForSuppliers([s._id]), ratingsBeside(actor, [s._id])]);
  return { ...shape(s, actor), credit: credit.get(String(s._id)) || [], ...ratingOf(ratings, s) };
}

export const SUPPLIER_SORTS = Object.freeze({
  // nameKey is unique (index supplier_name), so the name order needs no _id
  // tie-breaker and rides supplier_active_name (measured: 51 rows read, not every
  // active supplier sorted in memory).
  name: { field: 'nameKey', dir: 1, type: 'string', unique: true },
  newest: { field: 'createdAt', dir: -1, type: 'date' },
  updated: { field: 'updatedAt', dir: -1, type: 'date' },
});
// What a typed word is looked for in. The account number itself is encrypted, so
// only its last four digits can be found.
const SUPPLIER_SEARCH = Object.freeze([
  'nameKey', 'contactPerson', 'phone', 'email', 'gstin', 'address', 'notes',
  'payment.upiId', 'payment.accountName', 'payment.accountLast4', 'payment.ifsc', 'payment.swift', 'payment.bankName',
]);
const SUMMARY_CAP = 1000;

/**
 * The Mongo query for the list's filters (exported for tests). Unknown values are ignored.
 * `prefix` (the payment form's picker, on every keystroke): the name starts with it —
 * a range on supplier_active_name, so it reads only the matching rows.
 */
export function supplierQuery(f = {}, now = Date.now()) {
  const active = f.status === 'all' ? null : f.status !== 'inactive';
  const prefix = nameKeyOf(f.prefix).slice(0, 120);
  return and(
    active == null ? null : { active },
    prefix ? { nameKey: { $gte: prefix, $lt: `${prefix}\uffff` } } : null,
    ['bank', 'upi', 'none'].includes(f.method) ? { 'payment.method': f.method } : null,
    f.changed === 'recent' ? { bankChangedAt: { $gte: new Date(now - BANK_CHANGE_WARN_DAYS * 86400000) } } : null,
    searchClauses(searchWords(f.q), SUPPLIER_SEARCH),
  );
}

/**
 * The directory and the payment form's picker. `prefix` (picker): the name starts
 * with it. `q` (directory): every word must be in the
 * name, contact, phone, email, GSTIN, address, notes, UPI ID, account name,
 * last four account digits, IFSC, SWIFT or bank. `status` active (default) | inactive |
 * all; `method` bank | upi; `changed=recent` (bank details changed in the last
 * BANK_CHANGE_WARN_DAYS); `sort` name (default) | newest | updated; `after` the
 * cursor from the last page. The first page says how many match.
 */
export async function list(actor, params = {}) {
  if (!maySeeSuppliers(actor)) return pickerList(actor, params);
  const f = plainQuery(params);
  const sortName = SUPPLIER_SORTS[f.sort] ? f.sort : 'name';
  const { items, nextCursor, ...page } = await keysetPage({
    query: supplierQuery(f), sorts: SUPPLIER_SORTS, sortName, cursor: f.after, pageSize: PAGE_SIZE,
    find: supplierRepository.page, count: (q) => supplierRepository.summary(q, SUMMARY_CAP),
  });
  // What each supplier owes us (supplier credit), and how they did on past orders: one aggregate each for the page.
  const { balancesForSuppliers } = await import('./supplierLedgerService.js');
  const ids = items.map((s) => s._id);
  const [owed, ratings] = await Promise.all([balancesForSuppliers(ids), ratingsBeside(actor, ids)]);
  return { ...page, suppliers: items.map((s) => ({ ...shape(s, actor), credit: owed.get(String(s._id)) || [], ...ratingOf(ratings, s) })), nextAfter: nextCursor };
}

/**
 * The payment form's picker for staff outside procurement / accounts: active
 * suppliers whose name starts with `prefix` (nothing without one), by name, one
 * short page — no search over bank fields, no contact details, no credit.
 */
async function pickerList(actor, params) {
  if (!mayPickSuppliers(actor)) throw fail('Not authorized.', 403);
  const f = plainQuery(params);
  if (!nameKeyOf(f.prefix)) return { suppliers: [], nextAfter: null };
  const items = await supplierRepository.page(supplierQuery({ prefix: f.prefix }), { sort: { nameKey: 1 }, limit: PICKER_SIZE });
  return { suppliers: items.map((s) => pickShape(s)), nextAfter: null };
}
const PICKER_SIZE = 10;

/** What the picker shows to check the payee — the masked account, never the number. */
function pickShape(s) {
  const full = shape(s, null);
  return {
    ...full, contactPerson: '', email: '', gstin: '', address: '', location: null, notes: '', credit: [],
    can: { edit: false, revealAccount: false },
  };
}

/**
 * For a supplier payment: the payee to COPY onto the request (decrypted), and a
 * bank-change notice when the details changed recently. Inactive suppliers refuse.
 */
export async function payeeFor(id, now = Date.now()) {
  const s = await load(id, { account: true });
  if (s.active === false) throw fail('This supplier is marked inactive — reactivate it in Suppliers first.', 409);
  const p = s.payment || {};
  if (p.method !== 'bank' && p.method !== 'upi') {
    throw fail(`Add how we pay ${s.name} (bank or UPI) in Suppliers first.`, 409);
  }
  return payeeOf(s, now);
}

/**
 * For an expense paid to a saved supplier ("Pay to" picked from the list): the
 * supplier, and the payee to copy — its saved bank / UPI, or just its name when
 * none is saved yet (every pay detail is optional on an expense; accounts fills
 * them in). An id that is not a saved supplier is refused (400), as is an
 * inactive one (409): the link must point at a real, current supplier.
 */
export async function expensePayeeFor(id, now = Date.now()) {
  const missing = 'That supplier is not in the saved list — pick it again, or type the name without picking.';
  if (!/^[a-f0-9]{24}$/i.test(String(id ?? ''))) throw fail(missing, 400);
  const s = await supplierRepository.findById(id, { account: true });
  if (!s) throw fail(missing, 400);
  if (s.active === false) throw fail('This supplier is marked inactive — reactivate it in Suppliers first.', 409);
  const p = s.payment || {};
  if (p.method !== 'bank' && p.method !== 'upi') {
    return { supplier: s, payee: cleanPayee({ name: s.name, method: '', phone: s.phone || '' }, { optional: true }), bankNotice: null };
  }
  return payeeOf(s, now);
}

function payeeOf(s, now) {
  const p = s.payment || {};
  const payee = p.method === 'upi'
    ? { name: s.name, method: 'upi', upiId: p.upiId, phone: s.phone || '' }
    : {
      name: s.name, method: 'bank', accountName: p.accountName, accountNumber: plainAccount(s),
      ifsc: p.ifsc, swift: p.swift, bankName: p.bankName, phone: s.phone || '',
    };
  const recent = s.bankChangedAt && now - new Date(s.bankChangedAt).getTime() < BANK_CHANGE_WARN_DAYS * 86400000;
  return {
    supplier: s,
    payee: cleanPayee(payee),
    bankNotice: recent ? { at: s.bankChangedAt, byName: s.bankChangedByName || '' } : null,
  };
}

export default { create, update, setActive, get, list, payeeFor, expensePayeeFor, shape, revealAccount };
