/**
 * Every department's "hot soup" — the waiting work that sits with a person or a
 * team — as follow-up sources the engine walks exactly like orders
 * (services/followUp/orderSource.js documents the adapter shape).
 *
 * Who holds each item, when its clock starts, and its time limit
 * (config/hotSoup.js DEFAULT_SOUP_SLA_MIN) are decided HERE, one source per
 * block. `candidate` is the person the item names; the engine keeps them as the
 * holder while they are active staff on an accepted team, else an admin's
 * assignment, the step team's head, its active members, else Unassigned
 * (services/followUp/people.js). An admin is never the holder.
 *
 * Tasks and Meta leads have their own deadline alerts (taskAlertService,
 * metaLeadDeadlineService): `alerts: 'external'` — they are recorded, summarised
 * and shown on the board, and never alerted a second time.
 */
import hotSoupRepository from '../../repositories/hotSoupRepository.js';
import { SOUP_STAGE_LABELS, ADMINS_TEAM } from '../../config/hotSoup.js';
import { addOfficeMinutes, officeMinutesBetween } from '../followUp/officeClock.js';
import { officeHoursOn } from '../../config/officeHours.js';
import { ladderFor } from '../taskAlertService.js';
import { dispatchedAt, orderRef } from '../gstInvoiceService.js';
import { isLiveForOperations } from '../orderInstallerService.js';
import { waiting, waitingSince } from '../installerJourney/rules.js';
import { journeySince } from '../installerJourney/switch.js';
import orderLifeCycleRepository from '../../repositories/orderLifeCycleRepository.js';
import orderInstallerRepository from '../../repositories/orderInstallerRepository.js';
import { istDay } from '../../utils/parcelEta.js';
import { isHandedOver, waiting as lifeCycleWaiting } from '../lifeCycle/rules.js';
import { lifeCycleSince } from '../lifeCycle/switch.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const MIN = 60 * 1000;
const DAY_MS = 24 * 60 * MIN;

const person = (user) => (user ? { user: idOf(user), name: '', team: '' } : null);
const short = (id) => idOf(id).slice(-6).toUpperCase();

/**
 * One step. `dueAt` given → the item's own deadline; otherwise the stage's limit
 * from the config. Null when the stage has no limit and the item no deadline.
 */
export function soupStep(cfg, {
  subject, stage, id, enteredAt, dueAt = null, team, candidate = null, acceptTeams = '*',
  title, refLabel, hrefAdmin, hrefTeam, who = '', notUser = null,
}) {
  const key = `${subject}.${stage}`;
  const entered = new Date(enteredAt);
  if (Number.isNaN(entered.getTime())) return null;
  let due = dueAt ? new Date(dueAt) : null;
  if (!due) {
    const sla = cfg.soupSla[key];
    if (sla == null) return null;
    due = addOfficeMinutes(entered, sla, cfg.office);
  }
  const span = officeMinutesBetween(entered, due, cfg.office);
  return {
    key: `${subject}:${idOf(id)}:${stage}${who ? `:${who}` : ''}:${entered.getTime()}`,
    subject,
    stage: key,
    stageLabel: SOUP_STAGE_LABELS[key] || key,
    team: team || ADMINS_TEAM,
    acceptTeams,
    ownerSource: 'holder',
    itemKind: 'item',
    itemId: id,
    itemName: String(title || '').slice(0, 200),
    refLabel: String(refLabel || '').slice(0, 120),
    hrefAdmin,
    hrefTeam,
    enteredAt: entered,
    dueAt: due,
    remindAt: span > 0 ? addOfficeMinutes(entered, Math.round(span * cfg.remindFraction), cfg.office) : due,
    candidate,
    // Never the fallback holder (e.g. the seller on their own quotation's approval).
    notUser,
  };
}

/** Builds a source from its reader and its step function. */
function source({ subject, alerts = 'ladder', read, field, steps }) {
  return Object.freeze({
    subject,
    alerts,
    page: ({ after, limit, now, cfg }) => read(after, limit, new Date(now.getTime() - cfg.lookbackDays * DAY_MS)),
    cursor: (doc) => ({ value: field === '_id' ? doc._id : doc[field], id: doc._id }),
    steps: (doc, cfg, now, people) => steps(doc, cfg, now, people).filter(Boolean),
    refOf: (doc) => doc._id,
    rowRef: (row) => row.ref,
    rowFields: (step, doc) => ({
      subject, ref: doc._id, refLabel: step.refLabel, hrefAdmin: step.hrefAdmin, hrefTeam: step.hrefTeam,
    }),
  });
}

/** When the item entered its current status: the latest timeline entry for it. */
function enteredStatus(doc) {
  let at = null;
  for (const e of doc.timeline || []) {
    if (e?.status === doc.status && e.timestamp && (!at || new Date(e.timestamp) > at)) at = new Date(e.timestamp);
  }
  return at || doc.createdAt;
}

const latest = (dates) => dates.filter(Boolean).map((d) => new Date(d)).sort((a, b) => b - a)[0] || null;

// ── Tasks & job cards: each person it is given to, until its own due date ────
export const taskSource = source({
  subject: 'task',
  alerts: 'external',
  read: (after, limit) => hotSoupRepository.tasks(after, limit),
  field: 'dueOn',
  steps: (t, cfg, now, staff) => {
    if (t.personal) return [];
    const deadline = new Date(ladderFor(t, { ...cfg, soonMin: 0, staleMin: 0 }).deadline);
    const people = (t.assignees?.length ? t.assignees.map((a) => a.user) : [t.assignee]).filter(Boolean);
    const team = t.team || t.teams?.[0] || null;
    // Someone who has left holds nothing: the others on the task still have it. Only when
    // all of them have left does it wait on the team, once, not once per leaver.
    const ids = [...new Set(people.map(idOf))];
    const here = staff?.byId ? ids.filter((u) => staff.byId.has(u)) : ids;
    return (here.length ? here : ids.slice(0, 1)).map((u) => soupStep(cfg, {
      subject: 'task', stage: 'due', id: t._id, who: u, enteredAt: t.createdAt, dueAt: deadline, team,
      candidate: person(u), title: t.title, refLabel: `T-${t.number}`,
      hrefAdmin: `/admin/tasks?task=${idOf(t._id)}`, hrefTeam: `/team/tasks?task=${idOf(t._id)}`,
    }));
  },
});

// ── Meta leads: the person following up, until the next follow-up time ──────
export const metaLeadSource = source({
  subject: 'meta_lead',
  alerts: 'external',
  read: (after, limit) => hotSoupRepository.metaLeads(after, limit),
  field: 'nextFollowUpAt',
  steps: (l, cfg) => {
    const due = new Date(l.nextFollowUpAt);
    let entered = latest([l.followUpStatusAt, l.followingUpAt]) || new Date(due.getTime() - 60 * MIN);
    if (entered >= due) entered = new Date(due.getTime() - 60 * MIN);
    return [soupStep(cfg, {
      subject: 'meta_lead', stage: 'follow_up', id: l._id, enteredAt: entered, dueAt: due, team: 'sales',
      candidate: person(l.followingUpBy), title: l.name || 'Meta lead', refLabel: l.name || 'Meta lead',
      hrefAdmin: `/admin/meta-leads?open=${idOf(l._id)}`, hrefTeam: `/team/meta-leads?open=${idOf(l._id)}`,
    })];
  },
});

// ── Website leads: new → GTM head within 2 h; then the rep, every 3 office days
export const leadSource = source({
  subject: 'lead',
  read: async (after, limit, since) => {
    const docs = await hotSoupRepository.leads(after, limit, since);
    const reps = new Map((await hotSoupRepository.repUsers([...new Set(docs.map((d) => idOf(d.assignedRep)).filter(Boolean))]))
      .map((r) => [idOf(r._id), r.user]));
    return docs.map((d) => ({ ...d, repUser: d.assignedRep ? reps.get(idOf(d.assignedRep)) || null : null }));
  },
  field: 'createdAt',
  steps: (l, cfg) => {
    const fresh = l.status === 'new' && !l.assignedRep && !l.lastContactedAt;
    const common = {
      subject: 'lead', id: l._id, team: 'sales', acceptTeams: ['sales'], title: l.name || 'Website lead',
      refLabel: l.name || 'Website lead', hrefAdmin: `/admin/leads/${idOf(l._id)}`, hrefTeam: `/team/leads?open=${idOf(l._id)}`,
    };
    if (fresh) return [soupStep(cfg, { ...common, stage: 'new', enteredAt: l.createdAt })];
    const entered = latest([l.lastContactedAt, l.assignedAt, l.createdAt]);
    const own = l.nextFollowUpAt && new Date(l.nextFollowUpAt) > entered ? new Date(l.nextFollowUpAt) : null;
    return [soupStep(cfg, { ...common, stage: 'follow_up', enteredAt: entered, dueAt: own, candidate: person(l.repUser) })];
  },
});

// ── Quotations: a discount waiting on the GTM head; an open, unexpired quote to chase
export const quotationSource = source({
  subject: 'quotation',
  read: (after, limit, since) => hotSoupRepository.quotations(after, limit, since),
  field: '_id',
  steps: (q, cfg, now) => {
    // Past "valid until": nothing can happen until the seller edits it, which
    // re-checks prices and gives a new date (salesQuotationService). Chasing the
    // customer — or an approval — on a dead price is noise: 19 of 21 open quotes
    // were expired on 5 Dec. Not closed: the seller may still revive it.
    if (q.validUntil && new Date(q.validUntil) < now) return [];
    const common = {
      subject: 'quotation', id: q._id, team: 'sales', acceptTeams: ['sales'],
      title: q.customer?.name || 'Quotation', refLabel: q.number,
      hrefTeam: `/team/sales/quotations/${idOf(q._id)}`,
    };
    if (q.discountApproval?.status === 'pending') {
      return [soupStep(cfg, {
        // The GTM head or an admin decides (quotationApprovalService) — never the
        // sellers, and never the head on their own quotation: HEAD_ONLY_STAGES.
        ...common, stage: 'discount_approval', enteredAt: q.discountApproval.requestedAt || q.createdAt,
        hrefAdmin: '/admin/discount-approvals', notUser: q.salesUser,
      })];
    }
    const until = q.hold?.until ? new Date(q.hold.until) : null;
    if (until && until > now) return []; // parked: "customer thinking" until then
    return [soupStep(cfg, {
      ...common, stage: 'customer', enteredAt: latest([q.createdAt, until]), candidate: person(q.salesUser),
      hrefAdmin: `/team/sales/quotations/${idOf(q._id)}`,
    })];
  },
});

// ── Payments & expenses: Accounts checks, then the admin pays ────────────────
export const paymentRequestSource = source({
  subject: 'payment_request',
  read: (after, limit) => hotSoupRepository.paymentRequests(after, limit),
  field: 'createdAt',
  steps: (p, cfg) => {
    const common = {
      subject: 'payment_request', id: p._id, title: `${p.kind === 'expense' ? 'Expense' : 'Supplier payment'} ₹${p.amount}`,
      refLabel: p.number, hrefAdmin: '/admin/payments', hrefTeam: '/team/payments',
    };
    if (p.status === 'approved') {
      return [soupStep(cfg, { ...common, stage: 'admin_pay', enteredAt: p.approvedAt || p.createdAt, team: ADMINS_TEAM })];
    }
    // Accounts' own request waits on Accounts like any other: they may approve what
    // they raised themselves (owner, 2026-12-07).
    return [soupStep(cfg, { ...common, stage: 'accounts_check', enteredAt: latest([p.createdAt, p.editedAt]), team: 'accounts' })];
  },
});

// ── Bank transfers: Accounts confirms the money arrived ──────────────────────
export const bankTransferSource = source({
  subject: 'bank_transfer',
  read: (after, limit) => hotSoupRepository.bankTransfers(after, limit),
  field: 'createdAt',
  steps: (b, cfg) => [soupStep(cfg, {
    subject: 'bank_transfer', stage: 'confirm', id: b._id, enteredAt: b.createdAt, team: 'accounts',
    title: `₹${b.amount} · ${b.reference || ''}`.trim(), refLabel: `Transfer · ${b.orderNumber || short(b._id)}`,
    hrefAdmin: '/admin/bank-transfers', hrefTeam: '/team/bank-transfers',
  })],
});

// ── Extra charges: Accounts approves, then GTM gets the customer to pay ──────
export const extraChargeSource = source({
  subject: 'extra_charge',
  read: (after, limit) => hotSoupRepository.extraCharges(after, limit),
  field: 'createdAt',
  steps: (x, cfg) => {
    const common = {
      subject: 'extra_charge', id: x._id, title: `Extra ${x.sequence} · ₹${x.amount}`,
      refLabel: `${x.orderNumber || 'Order'} · Extra ${x.sequence}`, hrefAdmin: '/admin/extra-charges', hrefTeam: '/team/extra-charges',
    };
    if (x.status === 'approved') {
      return [soupStep(cfg, {
        ...common, stage: 'customer_pay', enteredAt: x.decidedAt || x.createdAt, team: 'sales', acceptTeams: ['sales'], candidate: person(x.salesUser),
      })];
    }
    return [soupStep(cfg, { ...common, stage: 'accounts', enteredAt: x.createdAt, team: 'accounts' })];
  },
});

// ── Returns: Operations reviews, books the pickup, inspects; Accounts refunds ─
// A return going straight to a supplier is procurement's to pick up, receive and
// check — the same split as returnService's can.pickup / can.received / can.supplierCheck.
function returnTeam(r, stage) {
  const supplierDirect = r.pickup?.mode === 'supplier_direct';
  if (stage === 'pickup') return r.destination?.kind === 'supplier' ? 'procurement' : 'operations';
  if (stage === 'in_transit') return supplierDirect ? 'procurement' : 'operations';
  if (stage === 'refund') {
    if (r.inspection?.at) return 'accounts';
    return supplierDirect && r.inspection?.supplierCheck?.passed == null ? 'procurement' : 'operations';
  }
  return 'operations';
}
const RETURN_STAGE = Object.freeze({ pending: 'review', approved: 'pickup', courier_booked: 'in_transit', received: 'refund' });
export const returnSource = source({
  subject: 'return',
  read: (after, limit) => hotSoupRepository.returns(after, limit),
  field: 'createdAt',
  steps: (r, cfg) => {
    const stage = RETURN_STAGE[r.status];
    if (!stage) return [];
    const team = returnTeam(r, stage);
    // Only Accounts' refund step belongs on the Refunds page (its "Returned items" tab;
    // the page opens on cancelled orders, which Operations/Procurement are refused).
    // A received return still being inspected or checked by the supplier is
    // Operations'/Procurement's work, on Returns.
    const accountsRefund = stage === 'refund' && team === 'accounts';
    return [soupStep(cfg, {
      subject: 'return', stage, id: r._id, enteredAt: enteredStatus(r),
      team,
      title: SOUP_STAGE_LABELS[`return.${stage}`], refLabel: `Return ${short(r._id)}`,
      hrefAdmin: stage === 'refund' ? '/admin/refunds' : '/admin/returns-workflow',
      hrefTeam: accountsRefund ? '/team/refunds?tab=returns' : '/team/returns',
    })];
  },
});

// ── Supplier returns: Procurement chases the supplier until the money is in ──
// A supplier claim (returnService.openSupplierClaims) waits on the SUPPLIER: their
// answer, then what they agree to give (credit note, refund, free replacement),
// then that credit/refund/replacement actually arriving. Procurement owns supplier
// relationships, so every stage is Procurement's: the head, else the members, else
// Unassigned — never Operations, never an admin (owner, 2026-12-19). Accounts still
// records the money when it lands; until then the chasing is Procurement's.
// One step per claim: a return can have a claim with each of two suppliers.
const CLAIM_STAGE = Object.freeze({ open: 'answer', accepted: 'settle', promised: 'money' });
export const supplierReturnSource = source({
  subject: 'supplier_return',
  read: (after, limit) => hotSoupRepository.supplierReturns(after, limit),
  field: '_id',
  steps: (r, cfg) => (r.supplierClaims || []).map((c) => {
    const stage = CLAIM_STAGE[c.status];
    if (!stage) return null;
    const enteredAt = stage === 'answer' ? c.openedAt
      : stage === 'settle' ? latest([c.answer?.at, c.openedAt])
        : latest([c.settlement?.promisedAt, c.answer?.at, c.openedAt]);
    return soupStep(cfg, {
      subject: 'supplier_return', stage, id: r._id, who: idOf(c._id), enteredAt: enteredAt || r.createdAt,
      team: 'procurement', acceptTeams: ['procurement'],
      // The supplier's name is the item: "Return 9F3A21 · Auto Connections · Supplier return — …".
      title: c.supplierName || 'Supplier',
      refLabel: `Return ${short(r._id)}`,
      hrefAdmin: '/admin/returns-workflow?tab=supplier', hrefTeam: '/team/returns?tab=supplier',
    });
  }),
});

// ── Leave: the team head, then HR; a team clash goes to management ───────────
export const leaveSource = source({
  subject: 'leave',
  read: (after, limit) => hotSoupRepository.leaves(after, limit),
  field: 'createdAt',
  steps: (l, cfg) => {
    const common = { subject: 'leave', id: l._id, title: 'Leave request', refLabel: l.number, hrefAdmin: '/hr/leave', hrefTeam: '/hr/leave' };
    if (l.needsManagement) {
      return [soupStep(cfg, { ...common, stage: 'management', enteredAt: l.createdAt, team: ADMINS_TEAM })];
    }
    if (l.status === 'pending_hr') {
      return [soupStep(cfg, { ...common, stage: 'hr', enteredAt: latest([l.createdAt, ...(l.decisions || []).map((d) => d.at)]), team: 'hr' })];
    }
    return [soupStep(cfg, { ...common, stage: 'head', enteredAt: l.createdAt, team: 'hr', candidate: person(l.approver) })];
  },
});

// ── Procurement enquiries: chase the suppliers, then choose one ──────────────
export const enquirySource = source({
  subject: 'enquiry',
  read: (after, limit) => hotSoupRepository.enquiries(after, limit),
  field: 'createdAt',
  steps: (e, cfg) => {
    const replied = e.status === 'replied';
    return [soupStep(cfg, {
      subject: 'enquiry', stage: replied ? 'choose' : 'suppliers', id: e._id,
      enteredAt: replied ? latest([e.createdAt, ...(e.suppliers || []).map((s) => s.repliedAt)]) : e.createdAt,
      team: 'procurement', acceptTeams: ['procurement'], candidate: person(e.createdBy),
      title: e.ref, refLabel: e.ref,
      hrefAdmin: `/admin/supplier-enquiries/${idOf(e._id)}`, hrefTeam: `/team/supplier-enquiries/${idOf(e._id)}`,
    })];
  },
});

// ── Problems log: the person who raised it keeps it moving ───────────────────
export const problemSource = source({
  subject: 'problem',
  read: (after, limit) => hotSoupRepository.problems(after, limit),
  field: '_id',
  steps: (p, cfg) => [soupStep(cfg, {
    subject: 'problem', stage: 'open', id: p._id, enteredAt: latest([p.createdAt, p.reopenedAt]), team: p.team,
    candidate: person(p.by), title: p.title, refLabel: `Problem ${short(p._id)}`,
    hrefAdmin: `/admin/problems/${idOf(p._id)}`, hrefTeam: `/team/problems/${idOf(p._id)}`,
  })],
});

// ── GST invoice: Accounts uploads the Zoho invoice once the order has left ───
export const gstInvoiceSource = source({
  subject: 'gst_invoice',
  read: (after, limit, since) => hotSoupRepository.gstInvoices(after, limit, since),
  field: 'createdAt',
  steps: (o, cfg) => [soupStep(cfg, {
    subject: 'gst_invoice', stage: 'upload', id: o._id, enteredAt: dispatchedAt(o) || o.createdAt, team: 'accounts',
    acceptTeams: ['accounts'], title: 'Upload the GST invoice', refLabel: orderRef(o),
    hrefAdmin: `/admin/orders/${idOf(o._id)}`, hrefTeam: `/team/orders/${idOf(o._id)}`,
  })],
});

/**
 * When the goods can be expected with us, so Operations is asked to check them: the day a
 * parcel was delivered, else a few days after it left. Null while nothing has left.
 */
const TRAVEL_MS = 3 * 24 * 60 * 60 * 1000;
const goodsWithUs = (o) => {
  const gone = [...(o.shipments || []), o.fulfillmentMetrics || {}];
  const delivered = latest(gone.map((x) => x.deliveredAt));
  const shipped = latest(gone.map((x) => x.shippedAt));
  const at = delivered || (shipped && new Date(new Date(shipped).getTime() + TRAVEL_MS));
  return at && new Date(at) <= new Date() ? at : null;
};

// ── Installer: Operations finds one by hand for an order somebody marked ─────
// Its clock starts when Operations can first act: marked, or put back to "looking",
// or the order reaching them (a quotation order can be marked before it is paid).
export const orderInstallerSource = source({
  subject: 'order_installer',
  read: async (after, limit) => {
    const docs = await hotSoupRepository.orderInstallers(after, limit);
    const orders = new Map((await hotSoupRepository.installerOrders(docs.map((d) => d._id))).map((o) => [idOf(o), o]));
    const since = await journeySince();
    return docs.map((d) => ({ ...d, since, order: orders.get(idOf(d)) || null }));
  },
  field: '_id',
  steps: (r, cfg) => {
    if (!isLiveForOperations(r.order)) return [];
    const base = {
      subject: 'order_installer', id: r._id, refLabel: r.order.orderNumber || short(r._id), hrefAdmin: `/admin/orders/${idOf(r._id)}`,
    };
    const reached = r.order.workflow?.enteredAt || r.order.paidAt;
    const seller = r.order.salesUser;
    // Switched off and never begun: only the installer to find, as before the journey existed.
    const begun = r.since || r.journey || r.lifeCycle;
    const arrival = r.lifeCycle ? goodsWithUs(r.order) : null;
    const list = waiting(r).filter((w) => (begun || w.key === 'find') && !(r.lifeCycle && w.key === 'before' && !arrival));
    return list.map((w) => soupStep(cfg, {
      ...base, stage: w.key, team: w.team, acceptTeams: [w.team, ...(w.cover || [])],
      candidate: w.team === 'sales' && seller ? person(seller) : null,
      enteredAt: latest([waitingSince(w.key, r), reached, w.key !== 'find' && r.since, w.key === 'before' && arrival]),
      dueAt: w.date ? new Date(`${w.date}T${officeHoursOn(w.date).end}:00+05:30`) : null,
      title: w.key === 'find' && !r.installer ? 'Customer needs an installer' : w.text,
      hrefTeam: w.key === 'find' ? `/team/orders/${idOf(r._id)}` : '/team/installer-requests',
    }));
  },
});

// ── The order life cycle: GTM calls the customer of every new order ─────────
// The seller first; a website order nobody sold waits on the whole GTM team. Off: nothing is read.
export const lifeCycleSource = source({
  subject: 'life_cycle',
  read: async (after, limit, lookback) => {
    const since = await lifeCycleSince();
    if (!since) return [];
    const orders = await hotSoupRepository.lifeCycleOrders(after, limit, latest([since, lookback]));
    const records = new Map((await orderLifeCycleRepository.forOrders(orders.map((o) => o._id))).map((r) => [idOf(r), r]));
    return orders.map((o) => ({ ...o, record: records.get(idOf(o)) || null }));
  },
  field: 'createdAt',
  steps: (o, cfg) => lifeCycleWaiting(o, o.record, { live: isLiveForOperations(o) }).map((w) => soupStep(cfg, {
    subject: 'life_cycle', stage: w.key, id: o._id, team: w.team, acceptTeams: [w.team],
    candidate: o.salesUser ? person(o.salesUser) : null, enteredAt: o.workflow?.enteredAt || o.paidAt,
    title: w.text, refLabel: orderRef(o), hrefAdmin: `/admin/orders/${idOf(o._id)}`, hrefTeam: '/team/customer-calls',
  })),
});

// ── …and asks how it went, from the handover day agreed on that call ─────────
export const orderFeedbackSource = source({
  subject: 'order_feedback',
  read: async (after, limit) => {
    if (!await lifeCycleSince()) return [];
    const records = await orderLifeCycleRepository.awaitingFeedback(istDay(new Date()), after?.id, limit);
    const ids = records.map((r) => r._id);
    const [orders, installers] = await Promise.all([hotSoupRepository.feedbackOrders(ids), orderInstallerRepository.handovers(ids)]);
    const [orderOf, installerOf] = [orders, installers].map((list) => new Map(list.map((x) => [idOf(x), x])));
    return records.map((r) => ({ ...r, order: orderOf.get(idOf(r)) || null, installer: installerOf.get(idOf(r)) || null }));
  },
  field: '_id',
  steps: (r, cfg, now) => {
    const o = r.order;
    if (!isLiveForOperations(o)) return [];
    const handedOver = isHandedOver(o, r, r.installer);
    const today = istDay(now || new Date());
    return lifeCycleWaiting(o, r, { live: true, handedOver, today }).filter((w) => w.key === 'feedback').map((w) => soupStep(cfg, {
      subject: 'order_feedback', stage: w.key, id: r._id, team: w.team, acceptTeams: [w.team],
      candidate: o.salesUser ? person(o.salesUser) : null,
      enteredAt: latest([`${r.call.handoverDate}T${officeHoursOn(r.call.handoverDate).start}:00+05:30`, r.installer?.journey?.handover?.at,
        o.fulfillmentMetrics?.deliveredAt, ...(o.shipments || []).map((s) => s.deliveredAt)]),
      title: w.text, refLabel: orderRef(o), hrefAdmin: `/admin/orders/${idOf(r._id)}`, hrefTeam: '/team/customer-calls',
    }));
  },
});

/** Every non-order source, in the order the board lists them. */
export const SOUP_SOURCE_LIST = Object.freeze([
  taskSource, metaLeadSource, leadSource, quotationSource, paymentRequestSource, bankTransferSource,
  extraChargeSource, returnSource, supplierReturnSource, leaveSource, enquirySource, problemSource, gstInvoiceSource,
  orderInstallerSource, lifeCycleSource, orderFeedbackSource,
]);
