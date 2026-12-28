/**
 * Payments → Courier expenses (owner, 2026-12-28): operations / procurement record what
 * was paid (or is owed) to a courier partner, with whatever they know now.
 *
 * It is the SAME record as every other courier payment — a PaymentRequest, category
 * COURIER_CATEGORY (services/paymentRequestService.js) — never a second kind. Two things
 * are added here:
 *
 *   Details missing   Every field is optional. Without a courier partner or an amount the
 *                     record is kept with status INCOMPLETE: in no total, queue or list but
 *                     its own tab. Completing it sends it to accounts like any other.
 *   Already paid      `paid`: the money has left. It still waits for accounts, but approving
 *                     it closes it as paid (approve → alreadyPaidSet); the admin is never
 *                     asked to pay it a second time. Not paid yet: the ordinary approve → pay.
 *
 * ── CHECKS THAT DO NOT RELAX ────────────────────────────────────────────────────
 *   - One transaction reference or payment screenshot, one payment. An already-paid record
 *     claims both (PaymentProofClaim, unique key) in the transaction that saves it — also
 *     while details are missing — so two people saving one UTR end with one record.
 *     Declining or cancelling it lets them go.
 *   - One click, one record: the browser's clientId (payment_request_client_id).
 *   - Every edit is a compare-and-set on status + rev, so an edit and accounts' approval
 *     at the same moment cannot both land.
 */
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import paymentRequestRepository from '../repositories/paymentRequestRepository.js';
import paymentProofClaimRepository from '../repositories/paymentProofClaimRepository.js';
import * as couriers from './courierPartnerService.js';
import { claimableRef, claimPayProof, releaseClaims, reusedMessage } from './payProofCheckService.js';
import { findReferenceUse, sha256 } from './slipReader/slipReaderService.js';
import { razorpayClash } from './razorpayRefGuard.js';
import { deletePrivateAsset } from './storage/privateUploads.js';
import { BASE_CURRENCY, COURIER_CATEGORY } from '../config/expenseCategories.js';
import { STAFF_TEAM_LABELS } from '../config/staff.js';
import { richTextLength } from '../utils/richText.js';
import {
  INCOMPLETE, MANUAL_METHODS, MOVED, cleanAmount, cleanClientId, cleanDetails, cleanTransactionAt, createExpense, entry,
  expenseOrderLink, loadVisible, mayDecide, mayEditCourierExpense, nextNumber, plainLine, resourceTypeOf, revIs, roleOf,
  shape, storeFiles, tellChat, what,
} from './paymentRequestService.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const filled = (v) => v != null && String(v).trim() !== '';
const inr = (n) => (Number(n) > 0 ? `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '');
const METHOD_LABELS = Object.freeze({ bank: 'Bank transfer', upi: 'UPI', card: 'Card', cash: 'Cash', cheque: 'Cheque', other: 'Other' });
const uploadsOf = (files) => (Array.isArray(files) ? files : []).filter((f) => f?.buffer?.length);
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** The day it was paid, "YYYY-MM-DD" in India: a real day, not in the future, within a year. */
function cleanPaidOn(raw) {
  const ymd = String(raw).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  const utc = m ? new Date(`${ymd}T00:00:00Z`) : null;
  // 31 February rolls over (or is invalid): compare what came back.
  if (!utc || Number.isNaN(utc.getTime()) || utc.toISOString().slice(0, 10) !== ymd) throw fail('Enter a valid payment date.', 400);
  return cleanTransactionAt(`${ymd}T00:00:00+05:30`);
}

function cleanMethod(raw) {
  if (raw === 'razorpay') throw fail('Razorpay payments are recorded by themselves. Choose how the courier was paid.', 400);
  if (!MANUAL_METHODS.includes(raw)) throw fail('Choose how the courier was paid from the list.', 400);
  return raw;
}

async function cleanReference(raw) {
  const ref = String(raw).replace(/\s+/g, ' ').trim();
  if (ref.length > 120) throw fail('Keep the transaction reference under 120 characters.', 400);
  const clash = await razorpayClash(ref);
  if (clash) throw fail(clash, 409);
  return ref;
}

/** "true" / "false" from the form; null when it was not said. */
const saidPaid = (v) => (!filled(v) ? null : v === true || v === 'true' || v === '1');

/** How it was paid, from the form over what is stored. null: not paid yet. */
async function paidDetails(input, current = null) {
  const given = ['paidOn', 'method', 'reference'].some((k) => filled(input[k]));
  const said = saidPaid(input.paid);
  if (said === false) {
    if (given) throw fail('You chose “Not paid yet”, but gave a payment date, method or reference. Choose “Already paid”, or clear them.', 400);
    return null;
  }
  if (said === null && !given && !current) return null;
  const was = current || { method: '', on: null, reference: '' };
  return {
    method: input.method === undefined ? was.method || '' : filled(input.method) ? cleanMethod(input.method) : '',
    on: input.paidOn === undefined ? was.on || null : filled(input.paidOn) ? cleanPaidOn(input.paidOn) : null,
    reference: input.reference === undefined ? was.reference || '' : filled(input.reference) ? await cleanReference(input.reference) : '',
  };
}

const refClaims = (ref) => { const k = claimableRef(ref); return k ? [`utr:${k}`] : []; };
const fileClaims = (files) => [...new Set(files.map((f) => `img:${sha256(f.buffer)}`))];

/** A reference or screenshot already on another payment is refused before anything is saved. */
async function assertUnused(keys, reference, excludeId) {
  const usedOn = reference ? await findReferenceUse(reference, { excludeId }) : '';
  if (usedOn) throw fail(`This transaction reference (${reference}) is already used on ${usedOn}. It cannot be recorded twice.`, 409);
  const earlier = keys.length ? await paymentProofClaimRepository.findAnyKey(keys) : null;
  if (earlier) throw fail(reusedMessage(earlier), 409);
}

/** Paid already: who, and nothing about where to send money. Not paid: the partner's saved details. */
const paidPayee = (partner) => ({ name: partner.name, method: '', phone: partner.phone || '' });

const drop = (files) => Promise.all(files.map((f) => deletePrivateAsset({ publicId: f.publicId, provider: f.provider, resourceType: resourceTypeOf(f) }).catch(() => {})));

const paidText = (p) => [METHOD_LABELS[p.method], p.reference && `ref ${p.reference}`, p.on && day(p.on)].filter(Boolean).join(', ') || 'how and when not given';

function tellAccounts(doc) {
  const from = `${doc.requestedByName} (${STAFF_TEAM_LABELS[doc.team] || doc.team})`;
  return tellChat(doc, 'submitted', doc.paidAlready
    ? `🚚 New ${what(doc)} from ${from}. Already paid (${paidText(doc.paidAlready)}) — accounts: please check and approve (it closes as paid) or decline.`
    : `🧾 New ${what(doc)} from ${from}. Accounts: please approve or decline.`);
}

/** Record a courier payment. Replays of one click return the first record. */
export async function record(actor, input = {}, uploaded = {}, req) {
  if (!couriers.mayManageCouriers(actor)) throw fail('Only operations or procurement record courier payments.', 403);
  const team = actor.role === 'admin' ? String(input.team || '') : actor.staff.team;
  if (!couriers.COURIER_TEAMS.includes(team)) throw fail('Choose the team: operations or procurement.', 400);
  const clientId = cleanClientId(input.clientId);
  const first = async () => (clientId ? paymentRequestRepository.findByClientId(actor._id, clientId) : null);
  const seen = await first();
  if (seen) return shape(seen, actor);

  const bills = uploadsOf(uploaded.bill);
  const proofs = uploadsOf(uploaded.proof);
  const description = cleanDetails(input.description);
  const typed = ['courierPartnerId', 'amount', 'orderId', 'paidOn', 'method', 'reference'].some((k) => filled(input[k]));
  if (!typed && !richTextLength(description) && !bills.length && !proofs.length) {
    throw fail('Enter at least one detail — the courier partner, the amount, or a remark.', 400);
  }
  const amount = filled(input.amount) ? cleanAmount(input.amount) : 0;
  const paid = await paidDetails(input);
  if (!paid && proofs.length) throw fail('A payment screenshot means it is paid. Choose “Already paid”, or attach it as the courier’s bill.', 400);
  const picked = filled(input.courierPartnerId) ? await couriers.payeeFor(String(input.courierPartnerId).trim()) : null;
  const complete = Boolean(picked) && amount > 0;

  // Owed, and everything is known: the ordinary courier payment, unchanged.
  if (complete && !paid) {
    return createExpense(actor, {
      team, courierPartnerId: idOf(picked.partner), amount, orderId: input.orderId, description, clientId, currency: BASE_CURRENCY,
    }, { bill: bills }, req, { noteOptional: true });
  }

  const link = await expenseOrderLink(input.orderId);
  const keys = paid ? [...refClaims(paid.reference), ...fileClaims(proofs)] : [];
  try {
    await assertUnused(keys, paid?.reference);
  } catch (err) {
    // The other half of a double click may have claimed them a moment ago: that is this save.
    const twin = err?.statusCode === 409 ? await first() : null;
    if (twin) return shape(twin, actor);
    throw err;
  }
  const files = [...bills, ...proofs];
  const stored = await storeFiles(files, files.map((_, i) => (i < bills.length ? 'bill' : 'proof')), actor);
  let doc;
  try {
    const number = await nextNumber();
    doc = await paymentRequestRepository.inTransaction(async (session) => {
      const created = await paymentRequestRepository.create({
        number, kind: 'expense', category: COURIER_CATEGORY, team,
        status: complete ? 'submitted' : INCOMPLETE,
        requestedBy: actor._id, requestedByName: actor.name || '',
        amount, currency: BASE_CURRENCY, foreignAmount: null, fxRate: null,
        description, ...link,
        // Not complete: only the name is kept; where to pay is copied when it is completed.
        payee: picked ? paidPayee(picked.partner) : { name: '', method: '' },
        ...(picked ? { courierPartner: picked.partner._id } : {}),
        ...(paid ? { paidAlready: { ...paid, claims: keys } } : {}),
        files: stored,
        ...(clientId ? { clientId } : {}),
        history: [entry(actor, complete ? 'submitted' : 'saved — details missing', paid ? `already paid: ${paidText(paid)}` : '')],
      }, session);
      await claimPayProof(keys, { paymentRequests: [created._id], label: created.number, by: actor._id }, session);
      return created;
    });
  } catch (err) {
    await drop(stored);
    const twin = err?.code === 11000 || err?.statusCode === 409 ? await first() : null;
    if (twin) return shape(twin, actor);
    throw err;
  }
  auditLogger.logAction(req, 'CREATE', 'PaymentRequest', doc._id, {
    kind: 'expense', courier: true, status: doc.status, amount, team, alreadyPaid: Boolean(paid),
    ...(picked ? { courierPartnerId: idOf(picked.partner) } : {}), ...(link.order ? { orderId: idOf(link.order) } : {}),
  });
  if (complete) await tellAccounts(doc);
  return shape(doc, actor);
}

/**
 * Fill in or correct a courier payment (who and when: mayEditCourierExpense). A field left
 * out keeps its value, an empty one is cleared. One with details missing goes to accounts
 * once it has a partner and an amount; one already with accounts needs a reason, kept in
 * `edits`, and a declined one is sent back.
 */
export async function edit(actor, id, input = {}, uploaded = {}, req) {
  const r0 = await loadVisible(actor, id);
  const formKey = filled(input.formKey) ? String(input.formKey).slice(0, 64) : '';
  if (formKey && (r0.edits || []).some((e) => e.formKey === formKey)) return shape(r0, actor);
  if (!mayEditCourierExpense(actor, r0)) {
    if (r0.category !== COURIER_CATEGORY || (r0.status !== INCOMPLETE && !r0.paidAlready)) throw fail('Use Edit on the payment itself to change it.', 409);
    throw ['submitted', 'declined'].includes(r0.status)
      ? fail('Only whoever recorded it or accounts can change it.', 403)
      : fail('Accounts has already dealt with this payment, so it cannot be changed here.', 409);
  }
  if (filled(input.rev) && Number(input.rev) !== (r0.rev || 0)) throw fail(MOVED, 409);
  const draft = r0.status === INCOMPLETE;
  const reason = String(input.reason ?? '').trim().slice(0, 1000);
  if (!draft && reason.length < 3) throw fail('Say why you are changing it — accounts sees this.', 400);

  const amount = input.amount === undefined ? r0.amount : filled(input.amount) ? cleanAmount(input.amount) : 0;
  const description = input.description === undefined ? r0.description || '' : cleanDetails(input.description);
  const link = input.orderId === undefined ? { order: r0.order || null, orderNumber: r0.orderNumber || '' }
    : { order: null, orderNumber: '', ...(await expenseOrderLink(input.orderId)) };
  // Once with accounts it stays "already paid": turning it into money still owed is a new record.
  if (!draft && saidPaid(input.paid) === false) throw fail(`${r0.number} was recorded as already paid. If it was not paid, cancel it and record it again as “Not paid yet”.`, 409);
  const paid = await paidDetails(input, r0.paidAlready || null);

  const wasPartner = idOf(r0.courierPartner);
  const partnerId = input.courierPartnerId === undefined ? wasPartner : String(input.courierPartnerId ?? '').trim();
  const completes = Boolean(partnerId) && amount > 0;
  if (!draft && !completes) throw fail('A payment with accounts needs its courier partner and amount.', 400);
  // The partner is read again when it changes, or when its pay details are about to be copied.
  const owedNow = draft && completes && !paid;
  const picked = partnerId && (partnerId !== wasPartner || owedNow) ? await couriers.payeeFor(partnerId) : null;
  const payee = owedNow ? picked.payee : picked ? paidPayee(picked.partner) : partnerId ? r0.payee : { name: '', method: '' };

  const bills = uploadsOf(uploaded.bill);
  const proofs = uploadsOf(uploaded.proof);
  const keptProofs = (r0.files || []).filter((f) => f.kind === 'proof').length;
  if (!paid && (proofs.length || keptProofs)) throw fail('A payment screenshot means it is paid. Choose “Already paid”, or cancel this one and record it again.', 400);

  // References and screenshots: what it held (nothing while declined), what it holds now.
  const before = r0.paidAlready?.claims || [];
  const held = r0.status === 'declined' ? [] : before;
  const now = paid ? [...new Set([...refClaims(paid.reference), ...before.filter((k) => k.startsWith('img:')), ...fileClaims(proofs)])] : [];
  const taking = now.filter((k) => !held.includes(k));
  const letting = held.filter((k) => !now.includes(k));
  const refChanged = (paid?.reference || '') !== (r0.paidAlready?.reference || '');
  await assertUnused(taking, paid && (refChanged || r0.status === 'declined') ? paid.reference : '', idOf(r0));

  const changes = [];
  const change = (field, from, to) => { if (String(from ?? '') !== String(to ?? '')) changes.push({ field, from: String(from ?? '').slice(0, 300), to: String(to ?? '').slice(0, 300) }); };
  change('Courier partner', r0.payee?.name, payee.name);
  change('Amount', inr(r0.amount), inr(amount));
  change('Order', r0.orderNumber, link.orderNumber);
  change('Paid', r0.paidAlready ? 'Already paid' : 'Not paid yet', paid ? 'Already paid' : 'Not paid yet');
  change('Payment date', day(r0.paidAlready?.on), day(paid?.on));
  change('Payment method', METHOD_LABELS[r0.paidAlready?.method], METHOD_LABELS[paid?.method]);
  change('Transaction reference', r0.paidAlready?.reference, paid?.reference);
  if (description !== (r0.description || '')) change('Remarks', plainLine(r0.description), plainLine(description) || '(changed)');
  if (bills.length) change('Attachment added', '', `${bills.length} bill${bills.length > 1 ? 's' : ''}`);
  if (proofs.length) change('Attachment added', '', `${proofs.length} payment screenshot${proofs.length > 1 ? 's' : ''}`);
  const back = r0.status === 'declined';
  if (!changes.length && !back) return shape(r0, actor);

  const qr = owedNow && picked.qr ? [await couriers.qrUpload(picked.partner)] : [];
  const files = [...bills, ...proofs, ...qr];
  const kindAt = (i) => (i < bills.length ? 'bill' : i < bills.length + proofs.length ? 'proof' : 'qr');
  const stored = files.length ? await storeFiles(files, files.map((_, i) => kindAt(i)), actor, { existing: (r0.files || []).length }) : [];
  const status = completes ? 'submitted' : INCOMPLETE;
  const action = draft ? (completes ? 'submitted' : 'details added') : back ? 'resubmitted' : 'edited';
  const at = new Date();
  const note = [reason, changes.map((c) => `${c.field}: ${c.from || '—'} → ${c.to || '—'}`).join('; ')].filter(Boolean).join(' — ');
  let r;
  try {
    r = await paymentRequestRepository.inTransaction(async (session) => {
      const next = await paymentRequestRepository.transitionInSession(id, [r0.status], revIs(r0.rev), {
        status, amount, description, ...link, payee,
        courierPartner: partnerId ? (picked ? picked.partner._id : r0.courierPartner) : null,
        ...(picked ? { bankNotice: owedNow ? picked.bankNotice : null } : {}),
        paidAlready: paid ? { ...paid, claims: now } : null,
        files: [...(r0.files || []), ...stored], rev: (r0.rev || 0) + 1,
        // Filling in what was missing is not "edited after submit".
        ...(draft ? {} : { editedAt: at }), ...(back ? { decisionNote: '' } : {}),
      }, entry(actor, action, note), {
        edits: {
          at, by: actor._id, byName: actor.name || '', role: roleOf(actor), reason: reason || 'Details filled in',
          fromStatus: r0.status, changes, ...(formKey ? { formKey } : {}),
        },
      }, session);
      if (!next) throw fail(MOVED, 409);
      await releaseClaims(letting, r0._id, session);
      await claimPayProof(taking, { paymentRequests: [r0._id], label: r0.number, by: actor._id }, session);
      return next;
    });
  } catch (err) {
    await drop(stored);
    // The same form sent twice at once: the other copy saved it.
    const cur = formKey && (err?.statusCode === 409 || err?.code === 11000) ? await paymentRequestRepository.findById(id) : null;
    if (cur && (cur.edits || []).some((e) => e.formKey === formKey)) return shape(cur, actor);
    throw err;
  }
  auditLogger.logAction(req, 'UPDATE', 'PaymentRequest', id, { change: action, courier: true, fields: changes.map((c) => c.field), fromStatus: r0.status });
  if (draft && completes) await tellAccounts(r);
  else if (!draft) {
    await tellChat(r, action, `${back ? '🔁' : '✏️'} ${actor.name || 'Someone'} edited ${what(r)} (${changes.map((c) => c.field.toLowerCase()).join(', ') || 'no changes'})${back ? ' and sent it back' : ''}. Reason: “${reason.slice(0, 200)}”.${back ? ' Accounts: please approve or decline.' : ''}`,
      { mentionRequester: mayDecide(actor) && idOf(r.requestedBy) !== idOf(actor._id) });
  }
  return shape(r, actor);
}

export default { record, edit };
