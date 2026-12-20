/**
 * A quotation made from a lead (productivity item 9, 2026-12-20).
 *
 * Two kinds of lead, two collections:
 *   'lead'  → models/Lead.js      — the website leads / GTM leads sheet (/team/leads)
 *   'meta'  → models/MetaLead.js  — rows from the Meta leads sheet (/team/meta-leads)
 *
 *   prefill  → the new-quotation form starts with what the lead already holds:
 *              name, phone, e-mail, city, and the vehicle / product they asked
 *              about as a note. NEVER a price or a line: the seller still adds the
 *              products, and the server prices them as for any quotation.
 *   link     → SalesQuotation.lead { kind, id, name }, set once at create; an edit
 *              never moves it.
 *   activity → one "Quotation made" line on the lead's own history (Lead.activities
 *              / MetaLead.followUpLog), type 'quotation'. Every reader that counts
 *              follow-ups filters on type 'follow_up', so this line is history only.
 *   list     → the lead shows its quotations (number, status, ₹ total) — only the
 *              ones the viewer may open (salesQuotationService.mayRead).
 *
 * Who may quote a lead: a GTM seller (canSell) who is following up on it, or the
 * GTM head (any lead). Every quotation needs canSell first — an admin login without
 * a GTM role cannot make quotations anywhere, so it cannot here either; one that
 * also has it skips the "following up" check like the head.
 * Nobody following up yet → "Take the lead first", so two sellers never quote the
 * same customer without one of them owning the lead.
 */
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import leadRepository from '../repositories/leadRepository.js';
import metaLeadRepository from '../repositories/metaLeadRepository.js';
import salesQuotationRepository from '../repositories/salesQuotationRepository.js';
import { canSell, gtmRoleOf } from '../config/staff.js';
import { normalizePhone } from '../utils/identity.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

export const LEAD_KINDS = Object.freeze(['lead', 'meta']);
/** How many linked quotations a lead shows. A lead with more is not a real case. */
export const LEAD_QUOTES_SHOWN = 20;
const NOTE_MAX = 1000;
const CITY_MAX = 80;

const isAdmin = (u) => u?.role === 'admin';
const isGtmHead = (u) => gtmRoleOf(u) === 'head';

// ── Reading a lead ───────────────────────────────────────────────────────────

/** The lead and the login following up on it (null = nobody). 404 when missing. */
async function loadLead(kind, id) {
  if (!LEAD_KINDS.includes(kind) || !mongoose.isValidObjectId(id)) throw fail('Lead not found.', 404);
  if (kind === 'meta') {
    const d = await metaLeadRepository.findForQuote(id);
    if (!d) throw fail('Lead not found.', 404);
    return { lead: d, ownerUserId: d.followingUpBy ? idOf(d.followingUpBy) : null };
  }
  const d = await leadRepository.findForQuote(id);
  if (!d) throw fail('Lead not found.', 404);
  // assignedRep is populated with its login: the person following up.
  return { lead: d, ownerUserId: d.assignedRep?.user ? idOf(d.assignedRep.user) : null };
}

/**
 * May `actor` make a quotation from this lead? Throws the reason when not.
 * Exported for tests: the rule is the point of item 9's access check.
 */
export function assertMayQuoteLead(actor, ownerUserId) {
  // Same gate as createQuotation: a login that cannot quote gets no half-filled form.
  if (!canSell(actor)) throw fail('Only GTM sellers can make quotations.', 403);
  if (isAdmin(actor) || isGtmHead(actor)) return;
  if (!ownerUserId) throw fail('Take this lead first (Follow up), then make the quotation.', 403);
  if (ownerUserId !== idOf(actor._id)) throw fail('Someone else is following up on this lead. Only they or the GTM head can quote it.', 403);
}

/** Who may see a lead's quotations at all: the same people who see the leads. */
const mayViewLeads = (u) => isAdmin(u) || gtmRoleOf(u) !== null;

const text = (v) => (typeof v === 'string' ? v.trim() : '');
const firstOf = (values) => values.map(text).find(Boolean) || '';

/** A 10-digit Indian mobile the form accepts, else '' (the seller types it). */
function mobileOf(raw) {
  const n = normalizePhone(text(raw));
  return n && /^[6-9]\d{9}$/.test(n) ? n : '';
}

// A Meta form's own questions: "City", "Your location", "Car model", "Which vehicle?".
const CITY_LABEL = /\b(city|town|location|district|place)\b/i;
const VEHICLE_LABEL = /\b(car|vehicle|model|make)\b/i;
const fieldValue = (fields, re) => firstOf((fields || []).filter((f) => re.test(String(f?.label || ''))).map((f) => f.value));

/** What a lead holds, as form fields. Pure: no prices, no lines. Exported for tests. */
export function prefillOf(kind, lead) {
  const name = text(lead.name);
  const phone = mobileOf(lead.phone);
  const email = text(lead.email).toLowerCase();
  let city = '';
  let vehicle = '';
  let wanted = '';
  if (kind === 'meta') {
    city = fieldValue(lead.fields, CITY_LABEL);
    vehicle = fieldValue(lead.fields, VEHICLE_LABEL);
    wanted = text(lead.product);
  } else {
    // Strongest signal first, then the rest: the first one that says it wins.
    const all = lead.sources || [];
    const sources = [...all.filter((s) => s?.type === lead.primarySource), ...all.filter((s) => s?.type !== lead.primarySource)];
    const snaps = sources.map((s) => s?.snapshot || {});
    city = firstOf(snaps.map((s) => s.city));
    vehicle = firstOf(snaps.map((s) => s.makeModel));
    const names = [...new Set(snaps.flatMap((s) => [s.productName, ...(Array.isArray(s.items) ? s.items.map((i) => i?.name) : [])]).map(text).filter(Boolean))];
    wanted = names.slice(0, 5).join(', ');
  }
  const note = [vehicle && `Vehicle: ${vehicle}`, wanted && `Asked about: ${wanted}`].filter(Boolean).join('\n').slice(0, NOTE_MAX);
  return {
    customer: { name, phone, email },
    city: city.slice(0, CITY_MAX),
    vehicle,
    notes: note,
    // What the form could not fill, so the seller knows what to ask.
    missing: [!name && 'name', !phone && 'phone', !city && 'city'].filter(Boolean),
  };
}

const leadName = (lead) => text(lead.name) || 'Customer';

// ── Prefill + link ───────────────────────────────────────────────────────────

/** GET /staff/sales/leads/:kind/:id/quote-prefill */
export async function quotePrefill(actor, kind, id) {
  const { lead, ownerUserId } = await loadLead(kind, id);
  assertMayQuoteLead(actor, ownerUserId);
  return { lead: { kind, id: idOf(lead._id), name: leadName(lead) }, prefill: prefillOf(kind, lead) };
}

/**
 * The `lead` a new quotation carries, checked: { kind, id, name }, or undefined when
 * the body names none. Called by createQuotation before anything is written.
 */
export async function resolveQuoteLead(actor, input) {
  if (input == null) return undefined;
  const kind = text(input.kind);
  const id = text(input.id);
  const { lead, ownerUserId } = await loadLead(kind, id);
  assertMayQuoteLead(actor, ownerUserId);
  return { kind, id: lead._id, name: leadName(lead) };
}

const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

/**
 * "Quotation QT-… made · ₹12,400" on the lead's history. Best effort: the quotation
 * already exists and carries the link (which is what the lead's list reads), so a
 * failed history line is logged, never thrown — the seller is not told "failed"
 * about a quotation that was saved.
 */
export async function recordQuoteOnLead(actor, link, quotation) {
  if (!link) return;
  const notes = `Quotation ${quotation.number} made · ${rupees(quotation.totalAmount)}`;
  const at = new Date();
  try {
    if (link.kind === 'meta') {
      await metaLeadRepository.pushQuoteLog(link.id, { type: 'quotation', at, by: actor._id, byName: actor.name || '', notes });
    } else {
      await leadRepository.pushQuoteActivity(link.id, { type: 'quotation', by: actor._id, at, notes, meta: { quotationId: quotation._id, via: 'team' } });
    }
  } catch (err) {
    console.error(`[leadQuote] could not record quotation ${idOf(quotation._id)} on ${link.kind} lead ${idOf(link.id)}:`, err?.message);
  }
}

// ── The lead's quotations ────────────────────────────────────────────────────

/**
 * GET /staff/sales/leads/:kind/:id/quotations — newest first, only those the viewer
 * may open. `expired` as the quotation list shows it (open and past its date).
 */
export async function quotesForLead(actor, kind, id, { mayRead, now = Date.now() } = {}) {
  if (!mayViewLeads(actor)) throw fail('Only the GTM team can see leads.', 403);
  if (!LEAD_KINDS.includes(kind) || !mongoose.isValidObjectId(id)) throw fail('Lead not found.', 404);
  const rows = await salesQuotationRepository.model.find({ 'lead.kind': kind, 'lead.id': new mongoose.Types.ObjectId(id) })
    .select('number version status totalAmount validUntil salesUser createdAt')
    .populate('salesUser', 'name')
    .sort({ _id: -1 })
    .limit(LEAD_QUOTES_SHOWN)
    .lean();
  return {
    quotations: rows.filter((q) => mayRead(actor, q)).map((q) => ({
      id: idOf(q._id),
      number: q.version > 1 ? `${q.number}-v${q.version}` : q.number,
      status: q.status === 'open' && new Date(q.validUntil).getTime() < now ? 'expired' : q.status,
      totalAmount: q.totalAmount,
      salesPerson: q.salesUser?.name || null,
      createdAt: q.createdAt,
    })),
  };
}

/** The quotation's own "From lead: …" line, for shapeQuotation. */
export const shapeQuoteLead = (lead) => (lead?.id && LEAD_KINDS.includes(lead.kind)
  ? { kind: lead.kind, id: idOf(lead.id), name: lead.name || 'Customer' }
  : null);
