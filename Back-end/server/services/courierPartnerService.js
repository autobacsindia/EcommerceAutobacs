/**
 * Courier partners — saved once, picked when a courier payment is recorded.
 * Mirrors the supplier directory (services/supplierService.js) but is kept apart
 * on purpose (owner, 2026-12-15): couriers have their own list, their own payments
 * and their own "pay together", and never show among suppliers.
 *
 * ── WHO DOES WHAT (enforced here; the UI only reflects it) ──────────────────────
 *   add / edit / deactivate    procurement, operations (and admin)
 *   see the list               procurement, operations, accounts, admin
 *   full account number        procurement, operations and admin (to check and edit it).
 *                              Accounts sees the last 4 (lists) and the full number on
 *                              each payment it approves, as for suppliers.
 *
 * Editing where the money goes stamps bankChangedAt, and payments recorded soon
 * after carry a warning (BANK_CHANGE_WARN_DAYS, the same window as suppliers).
 */
import crypto from 'node:crypto';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import courierPartnerRepository from '../repositories/courierPartnerRepository.js';
import { decryptField } from '../utils/fieldEncryption.js';
import { cleanPayee, maskAccount } from '../utils/payee.js';
import { STAFF_TEAMS } from '../config/staff.js';
import { and, keysetPage, plainQuery, searchClauses, searchWords } from '../utils/listQuery.js';
import { cleanRichTextWithin } from '../utils/richText.js';
import { BANK_CHANGE_WARN_DAYS, cleanPayment, destination as payDestination, nameKeyOf } from './supplierService.js';
import { checkAttachments } from './storage/attachmentCheck.js';
import { putPrivateAsset, deletePrivateAsset, readPrivateAsset } from './storage/privateUploads.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const GSTIN = /^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NOTES_MAX = 1000;
const PAGE_SIZE = 50;

const isAdmin = (u) => u?.role === 'admin';
const onTeam = (u, team) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === team;
/** The teams that run couriers: they add partners and record what we owe them. */
export const COURIER_TEAMS = Object.freeze([STAFF_TEAMS.PROCUREMENT, STAFF_TEAMS.OPERATIONS]);
export const mayManageCouriers = (u) => isAdmin(u) || COURIER_TEAMS.some((t) => onTeam(u, t));
/**
 * Correct a saved courier partner (name, contact, pay details, hide / show): the editors above and
 * Accounts (owner decision 2026-12-15). Accounts gives a reason and procurement is told.
 * The full account number still reaches Accounts only through the audited reveal: an
 * empty account-number box from Accounts keeps the saved number.
 */
const mayCorrect = (u) => mayManageCouriers(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS);
const FIELD_LABELS = Object.freeze({ name: 'name', contactPerson: 'contact person', phone: 'phone', email: 'email', gstin: 'GSTIN', address: 'address', notes: 'notes' });
/** Which fields an update changes, in words (never the account number itself). */
function changedFields(before, clean, changedBank) {
  const out = Object.keys(FIELD_LABELS).filter((k) => k in clean && String(clean[k] ?? '') !== String(before[k] ?? '')).map((k) => FIELD_LABELS[k]);
  if (changedBank) out.push('payment details');
  return out;
}
/** Accounts (not the usual editors) correcting it: the reason, required. */
function accountsReason(actor, input) {
  const why = String(input?.reason || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!mayManageCouriers(actor) && why.length < 3) throw fail('Say why you are changing it — procurement is told.', 400);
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
    await postSystemMessage('team:procurement', `✏️ ${actor.name || 'Accounts'} (accounts) corrected courier partner ${doc.name}: ${fields.join(', ') || 'no change'}. Reason: “${why.slice(0, 200)}”.`, {
      key: `CourierPartner-${idOf(doc._id)}-edited-${new Date(doc.updatedAt || Date.now()).getTime()}`,
    });
  } catch (err) {
    console.error('[CourierPartner] chat update failed (ignored):', err.message);
  }
}
export const maySeeCouriers = (u) => mayManageCouriers(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS);

function cleanNotes(raw) {
  const { value, tooLong } = cleanRichTextWithin(raw, NOTES_MAX);
  if (tooLong) throw fail(`The notes are too long (${NOTES_MAX} characters at most).`, 400);
  return value;
}

function cleanPartner(input = {}) {
  const name = text(input.name, 120).replace(/\s+/g, ' ');
  if (name.length < 2) throw fail('Enter the courier partner\'s name.', 400);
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
    payment: cleanPartnerPayment(input.payment, name),
  };
}

/** How we pay them: bank / UPI / add later as for suppliers, or by their saved QR. */
const QR_PAYMENT = Object.freeze({ method: 'qr', upiId: '', accountName: '', accountNumber: '', accountLast4: '', ifsc: '', swift: '', bankName: '' });
const cleanPartnerPayment = (raw, name) => (raw?.method === 'qr' ? { ...QR_PAYMENT } : cleanPayment(raw, name));

/** Where the money goes — for a QR partner, which picture. */
const destination = (p = {}, qr = null) => `${payDestination(p)}|${p.method === 'qr' ? qr?.sha256 || '' : ''}`;

const plainAccount = (s) => (s?.payment?.accountNumber ? decryptField(s.payment.accountNumber) : '');

/** What the panel shows. The full account number only to those who edit it. */
export function shape(s, viewer) {
  const full = mayManageCouriers(viewer);
  return {
    id: idOf(s._id),
    name: s.name,
    contactPerson: s.contactPerson || '',
    phone: s.phone || '',
    email: s.email || '',
    gstin: s.gstin || '',
    address: s.address || '',
    notes: s.notes || '',
    payment: {
      method: s.payment?.method,
      upiId: s.payment?.upiId || '',
      accountName: s.payment?.accountName || '',
      accountNumber: full ? plainAccount(s) : '',
      accountMasked: s.payment?.accountLast4 ? maskAccount(`XXXXXXXX${s.payment.accountLast4}`) : '',
      ifsc: s.payment?.ifsc || '',
      swift: s.payment?.swift || '',
      bankName: s.payment?.bankName || '',
      // The picture itself: GET /courier-partners/:id/qr.
      hasQr: Boolean(s.qr?.publicId),
      qrUpdatedAt: s.qr?.uploadedAt || null,
    },
    active: s.active !== false,
    bankChangedAt: s.bankChangedAt || null,
    bankChangedBy: s.bankChangedByName || '',
    updatedAt: s.updatedAt,
    can: { edit: mayCorrect(viewer), recordPayment: full && s.active !== false },
  };
}

const DUPLICATE = 'A courier partner with this name is already saved — pick it from the list, or add something to tell them apart (e.g. the city).';

export async function create(actor, input, req) {
  if (!mayManageCouriers(actor)) throw fail('Only procurement, operations or an admin add courier partners.', 403);
  const clean = cleanPartner(input);
  try {
    const doc = await courierPartnerRepository.create({ ...clean, active: true, createdByName: actor.name || '', updatedByName: actor.name || '' });
    auditLogger.logAction(req, 'CREATE', 'CourierPartner', doc._id, { name: doc.name });
    return shape(await courierPartnerRepository.findById(doc._id, { account: true }), actor);
  } catch (err) {
    if (err?.code === 11000) throw fail(DUPLICATE, 409);
    throw err;
  }
}

export async function update(actor, id, input, req) {
  if (!mayCorrect(actor)) throw fail('Only procurement, accounts, operations or an admin edit courier partners.', 403);
  const why = accountsReason(actor, input);
  const before = await load(id, { account: true });
  const clean = cleanPartner(keepHiddenAccount(before, input));
  const set = { ...clean, updatedByName: actor.name || '' };
  if (typeof input.active === 'boolean') set.active = input.active;
  // Adding the first details to a 'none' partner is not a change of destination.
  const changedBank = before.payment?.method !== 'none'
    && destination({ ...before.payment, accountNumber: plainAccount(before) }, before.qr) !== destination(clean.payment, before.qr);
  if (changedBank) Object.assign(set, { bankChangedAt: new Date(), bankChangedByName: actor.name || '' });
  try {
    const doc = await courierPartnerRepository.update(id, set);
    const fields = changedFields(before, clean, changedBank);
    auditLogger.logAction(req, 'UPDATE', 'CourierPartner', id, { bankChanged: changedBank, active: set.active, fields, ...(why ? { reason: why } : {}) });
    if (!mayManageCouriers(actor)) await tellEdited(actor, doc, fields, why);
    return shape(doc, actor);
  } catch (err) {
    if (err?.code === 11000) throw fail(DUPLICATE, 409);
    throw err;
  }
}

/** Hide from (or bring back to) the picker. Never a delete: payments point here. */
export async function setActive(actor, id, active, req) {
  if (!mayCorrect(actor)) throw fail('Only procurement, accounts, operations or an admin edit courier partners.', 403);
  await load(id);
  const doc = await courierPartnerRepository.update(id, { active: Boolean(active), updatedByName: actor.name || '' });
  auditLogger.logAction(req, 'UPDATE', 'CourierPartner', id, { active: Boolean(active) });
  return shape(doc, actor);
}

async function load(id, opts) {
  if (!/^[a-f0-9]{24}$/i.test(String(id ?? ''))) throw fail('Courier partner not found.', 404);
  const s = await courierPartnerRepository.findById(id, opts);
  if (!s) throw fail('Courier partner not found.', 404);
  return s;
}

export async function get(actor, id) {
  if (!maySeeCouriers(actor)) throw fail('Not authorized.', 403);
  return shape(await load(id, { account: mayManageCouriers(actor) }), actor);
}

const SORTS = Object.freeze({
  // nameKey is unique (courier_partner_name): no tie-breaker needed.
  name: { field: 'nameKey', dir: 1, type: 'string', unique: true },
  newest: { field: 'createdAt', dir: -1, type: 'date' },
});
const SEARCH = Object.freeze(['nameKey', 'contactPerson', 'phone', 'email', 'gstin', 'payment.upiId', 'payment.accountLast4', 'payment.bankName']);

/** The Mongo query for the list's filters (exported for tests). */
export function partnerQuery(f = {}) {
  const active = f.status === 'all' ? null : f.status !== 'inactive';
  const prefix = nameKeyOf(f.prefix).slice(0, 120);
  return and(
    active == null ? null : { active },
    prefix ? { nameKey: { $gte: prefix, $lt: `${prefix}￿` } } : null,
    searchClauses(searchWords(f.q), SEARCH),
  );
}

/**
 * The list (and the payment form's picker, with `prefix`). `status` active (default)
 * | inactive | all; `q` words in name / contact / phone / bank; `sort` name | newest;
 * `after` the cursor from the last page.
 */
export async function list(actor, params = {}) {
  if (!maySeeCouriers(actor)) throw fail('Not authorized.', 403);
  const f = plainQuery(params);
  const sortName = SORTS[f.sort] ? f.sort : 'name';
  const { items, nextCursor, ...page } = await keysetPage({
    query: partnerQuery(f), sorts: SORTS, sortName, cursor: f.after, pageSize: PAGE_SIZE,
    find: courierPartnerRepository.page,
  });
  return { ...page, partners: items.map((s) => shape(s, actor)), nextAfter: nextCursor };
}

/**
 * For a courier payment: the partner, the payee to COPY onto the request (decrypted),
 * and a bank-change notice when its details changed recently. A partner with no
 * bank / UPI yet gives just its name (accounts fills the details in). Unknown → 400,
 * inactive → 409: the link must point at a real, current partner.
 */
export async function payeeFor(id, now = Date.now()) {
  const missing = 'That courier partner is not in the saved list — pick it again.';
  if (!/^[a-f0-9]{24}$/i.test(String(id ?? ''))) throw fail(missing, 400);
  const s = await courierPartnerRepository.findById(id, { account: true });
  if (!s) throw fail(missing, 400);
  if (s.active === false) throw fail(`${s.name} is marked inactive — reactivate it in Courier partners first.`, 409);
  const p = s.payment || {};
  const recent = s.bankChangedAt && now - new Date(s.bankChangedAt).getTime() < BANK_CHANGE_WARN_DAYS * 86400000;
  const bankNotice = recent ? { at: s.bankChangedAt, byName: s.bankChangedByName || '' } : null;
  if (p.method === 'qr' && s.qr?.publicId) {
    // UPI with no ID, plus the QR (copied onto the payment by the caller). `qrKey` is
    // set here, after cleanPayee, so it can only ever come from the saved picture.
    const payee = { ...cleanPayee({ name: s.name, method: 'upi', upiId: '', phone: s.phone || '' }), qrKey: s.qr.sha256 };
    return { partner: s, payee, qr: s.qr, bankNotice };
  }
  if (p.method !== 'bank' && p.method !== 'upi') {
    return { partner: s, payee: cleanPayee({ name: s.name, method: '', phone: s.phone || '' }, { optional: true }), bankNotice: null };
  }
  const payee = p.method === 'upi'
    ? { name: s.name, method: 'upi', upiId: p.upiId, phone: s.phone || '' }
    : { name: s.name, method: 'bank', accountName: p.accountName, accountNumber: plainAccount(s), ifsc: p.ifsc, swift: p.swift, bankName: p.bankName, phone: s.phone || '' };
  return { partner: s, payee: cleanPayee(payee), bankNotice };
}

// The payment files' private folder (PAYMENT_FILES_FOLDER in paymentRequestService.js,
// which imports this file — so not imported back).
const PAYMENT_FILES_FOLDER = 'payment-requests';
const resourceTypeOf = (contentType) => (contentType === 'application/pdf' ? 'raw' : 'image');
const fetchUrl = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`QR fetch failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
};

/** The saved QR's bytes, shaped as an upload (for the copy each payment keeps). */
export async function qrUpload(partner) {
  const qr = partner?.qr;
  try {
    const buffer = await readPrivateAsset(qr, fetchUrl);
    return { buffer, originalname: qr.name || `${partner.name} QR`, mimetype: qr.contentType, size: buffer.length };
  } catch (err) {
    console.error('[CourierPartner] saved QR unreadable:', err.message);
    throw fail(`Could not read ${partner.name}'s saved QR just now — try again, or upload their QR again in Courier partners.`, 503);
  }
}

/**
 * Save (or replace) the partner's payment QR — one photo — and make QR the way we
 * pay them. A different picture from before counts as a change of where the money
 * goes (bankChangedAt), exactly like new bank details.
 */
export async function setQr(actor, id, file, input, req) {
  if (!mayCorrect(actor)) throw fail('Only procurement, accounts, operations or an admin edit courier partners.', 403);
  const why = accountsReason(actor, input);
  if (!file?.buffer?.length) throw fail('Choose the QR code picture.', 400);
  const [checked] = checkAttachments([file], { allowPdf: false, max: 1, noun: 'QR code' });
  const before = await load(id, { account: true });
  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const ref = await putPrivateAsset({
    buffer: file.buffer,
    folder: PAYMENT_FILES_FOLDER,
    basename: `courier-qr-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${checked.ext}`,
    contentType: checked.contentType,
    cloudinaryPrivate: true,
  });
  const qr = {
    publicId: ref.publicId, provider: ref.provider, url: ref.url || '', contentType: checked.contentType,
    bytes: ref.bytes ?? file.buffer.length, name: checked.name, sha256, uploadedAt: new Date(), uploadedByName: actor.name || '',
  };
  const changedBank = before.payment?.method !== 'none'
    && destination({ ...before.payment, accountNumber: plainAccount(before) }, before.qr) !== destination(QR_PAYMENT, qr);
  const set = { qr, payment: { ...QR_PAYMENT }, updatedByName: actor.name || '' };
  if (changedBank) Object.assign(set, { bankChangedAt: new Date(), bankChangedByName: actor.name || '' });
  let doc;
  try {
    doc = await courierPartnerRepository.update(id, set);
  } catch (err) {
    await deletePrivateAsset({ publicId: qr.publicId, provider: qr.provider, resourceType: 'image' }).catch(() => {});
    throw err;
  }
  // The old picture: every payment that used it holds its own copy.
  if (before.qr?.publicId && before.qr.publicId !== qr.publicId) {
    await deletePrivateAsset({ publicId: before.qr.publicId, provider: before.qr.provider, resourceType: resourceTypeOf(before.qr.contentType) }).catch(() => {});
  }
  const fields = changedBank ? ['payment QR'] : [];
  auditLogger.logAction(req, 'UPDATE', 'CourierPartner', id, { bankChanged: changedBank, qr: true, ...(why ? { reason: why } : {}) });
  if (!mayManageCouriers(actor)) await tellEdited(actor, doc, fields.length ? fields : ['payment QR'], why);
  return shape(doc, actor);
}

/** The saved QR picture, streamed through us (never a public link). */
export async function getQr(actor, id) {
  if (!maySeeCouriers(actor)) throw fail('Not authorized.', 403);
  const s = await load(id);
  if (!s.qr?.publicId) throw fail('No QR saved for this courier partner.', 404);
  const buffer = await readPrivateAsset(s.qr, fetchUrl);
  return { buffer, contentType: s.qr.contentType, name: s.qr.name || `${s.name}-qr` };
}

/** Names of several partners (the admin's to-pay rows). */
export const namesOf = (ids) => courierPartnerRepository.findNames(ids.filter((id) => /^[a-f0-9]{24}$/i.test(String(id))));

export default { create, update, setActive, get, list, payeeFor, shape, setQr, getQr, qrUpload };
