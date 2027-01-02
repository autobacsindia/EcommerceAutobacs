/**
 * "Hot soup" — every department's waiting work on the follow-up ladder.
 *
 * The owner's method: every order or big piece of work is hot soup that must be
 * passed on quickly; the longer someone holds it, the hotter it gets. Orders have
 * had this since 2026-11-23 (config/followUp.js, services/followUp/*). This file
 * holds the numbers for every OTHER department's sources
 * (services/hotSoup/sources/*), the 17:30 summary and the heat bands.
 *
 * Same style as the order SLAs: OFFICE minutes (the clock stops at night, on
 * Sundays and holidays — config/followUp.js `office`), one office day = 480 (8 hours).
 * Same ladder: remind at 75% → due → team head +4 office h → admins +1 office day.
 *
 * Every value can be overridden by an env var (Railway dashboard). A bad value
 * never stops the server: it falls back to the default and is logged once.
 */
import { FOLLOWUP_MODES, OFFICE_DAY_MIN, loadFollowUpConfig } from './followUp.js';
import { officeWindow } from './officeHours.js';

const DAY = OFFICE_DAY_MIN; // office minutes in one office day

/**
 * Time limit per source and stage, in office minutes. `null` = the item carries
 * its own deadline (a task's due date, a Meta lead's next follow-up time).
 * Keys are `<subject>.<stage>`; env override HOTSOUP_SLA_<SUBJECT>_<STAGE>_MIN.
 */
export const DEFAULT_SOUP_SLA_MIN = Object.freeze({
  'task.due': null,
  'meta_lead.follow_up': null,
  'lead.new': 120,
  'lead.follow_up': 3 * DAY,
  'quotation.discount_approval': 120,
  'quotation.customer': 2 * DAY,
  'payment_request.accounts_check': DAY,
  'payment_request.admin_pay': DAY,
  'bank_transfer.confirm': 240,
  'extra_charge.accounts': 240,
  'extra_charge.customer_pay': 2 * DAY,
  'return.review': DAY,
  'return.pickup': DAY,
  'return.in_transit': 3 * DAY,
  'return.refund': DAY,
  // Supplier returns (procurement, owner 2026-12-19): money stuck with a supplier.
  'supplier_return.answer': 2 * DAY,
  'supplier_return.settle': 3 * DAY,
  'supplier_return.money': 5 * DAY,
  'leave.head': DAY,
  'leave.hr': DAY,
  'leave.management': DAY,
  'enquiry.suppliers': 2 * DAY,
  'enquiry.choose': DAY,
  'problem.open': 2 * DAY,
  'gst_invoice.upload': DAY,
  // Operations finds an installer by hand for a marked order (owner, 2026-12-29).
  'order_installer.find': 2 * DAY,
  // The rest of the installer journey (services/installerJourney), only while it is switched on.
  'order_installer.customer': DAY,
  'order_installer.agree': DAY,
  'order_installer.before': DAY,
  'order_installer.arrived': 3 * DAY,
  'order_installer.after': DAY,
  'order_installer.resolve': DAY,
  'order_installer.fitted': null, // the day agreed with the customer
  'order_installer.handover': DAY,
  // The order life cycle (services/lifeCycle), only while it is switched on.
  'life_cycle.call': DAY,
  'order_feedback.feedback': DAY,
});

/** What each stage is called on the summary, the board and in alerts. */
export const SOUP_STAGE_LABELS = Object.freeze({
  'task.due': 'Task',
  'meta_lead.follow_up': 'Meta lead follow-up',
  'lead.new': 'New website lead',
  'lead.follow_up': 'Website lead follow-up',
  'quotation.discount_approval': 'Quotation discount approval',
  'quotation.customer': 'Quotation — chase the customer',
  'payment_request.accounts_check': 'Payment — Accounts check',
  'payment_request.admin_pay': 'Payment — admin to pay',
  'bank_transfer.confirm': 'Bank transfer — confirm received',
  'extra_charge.accounts': 'Extra charge — Accounts approval',
  'extra_charge.customer_pay': 'Extra charge — customer to pay',
  'return.review': 'Return — review',
  'return.pickup': 'Return — book pickup',
  'return.in_transit': 'Return — on its way back',
  'return.refund': 'Return — inspect & refund',
  'supplier_return.answer': 'Supplier return — get the supplier\'s answer',
  'supplier_return.settle': 'Supplier return — get the credit, refund or replacement agreed',
  'supplier_return.money': 'Supplier return — chase the promised credit, refund or replacement',
  'leave.head': 'Leave — head approval',
  'leave.hr': 'Leave — HR approval',
  'leave.management': 'Leave — management approval',
  'enquiry.suppliers': 'Enquiry — chase suppliers',
  'enquiry.choose': 'Enquiry — choose a supplier',
  'problem.open': 'Problem — still open',
  'gst_invoice.upload': 'GST invoice — upload after dispatch',
  'order_installer.find': 'Installer — find one for the customer',
  'order_installer.customer': 'Installer — ask the customer for a date',
  'order_installer.agree': 'Installer — confirm the date with them',
  'order_installer.before': 'Installer — check the product before it leaves',
  'order_installer.arrived': 'Installer — get the product to them',
  'order_installer.after': 'Installer — check the product with them',
  'order_installer.resolve': 'Installer — settle the product problem',
  'order_installer.fitted': 'Installer — get the installation done',
  'order_installer.handover': 'Installer — return the vehicle to the customer',
  'life_cycle.call': 'Customer call — needs, fitting and handover date',
  'order_feedback.feedback': 'Customer — ask how it went',
});

/**
 * Steps only a team head (or an admin) may do — a >10% discount approval. With
 * no head they are never handed to the team's members, who cannot act: they show
 * as "Admin to act" (services/followUp/people.js). Admin never holds them.
 */
export const HEAD_ONLY_STAGES = Object.freeze(new Set(['quotation.discount_approval']));

/** The pseudo-team of steps only an admin can do (paying, team-clash leave). */
export const ADMINS_TEAM = 'admins';

/** Sources and what people call them (filters on the board). */
export const SOUP_SOURCES = Object.freeze({
  order: 'Orders',
  task: 'Tasks & job cards',
  meta_lead: 'Meta leads',
  lead: 'Website leads',
  quotation: 'Quotations',
  payment_request: 'Payments & expenses',
  bank_transfer: 'Bank transfers',
  extra_charge: 'Extra charges',
  return: 'Returns & refunds',
  supplier_return: 'Supplier returns',
  leave: 'Leave',
  enquiry: 'Procurement enquiries',
  problem: 'Problems log',
  gst_invoice: 'GST invoices',
  order_installer: 'Installers',
  life_cycle: 'Customer calls',
  order_feedback: 'Customer feedback',
});

/**
 * Heat = office time used ÷ the time limit. Below `warm` it is cool; from
 * `hot` (100% — the deadline) it is late; from `burning` it is badly late.
 */
export const HEAT_LEVELS = Object.freeze(['cool', 'warm', 'hot', 'burning']);
const DEFAULT_HEAT = Object.freeze({ warm: 50, hot: 100, burning: 200 });

const DEFAULTS = Object.freeze({
  summaryAt: null, // half an hour before closing time (summaryMinute)
  lookbackDays: 60,
  maxPerSource: 2000,
});

const warned = new Set();
const warnOnce = (msg, log) => { if (!warned.has(msg)) { warned.add(msg); log(`[HotSoup] ${msg}`); } };
export const resetHotSoupWarnings = () => warned.clear();

const readClock = (raw) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw).trim());
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) < 24 && Number(m[2]) < 60 ? v : null;
};
const intIn = (lo, hi) => (raw) => {
  const n = Number(raw);
  return /^\d+$/.test(String(raw).trim()) && n >= lo && n <= hi ? n : null;
};
export const slaEnvName = (key) => `HOTSOUP_SLA_${key.replace('.', '_').toUpperCase()}_MIN`;

/**
 * Everything the hot-soup sweep, summary and board need. Builds on the order
 * engine's config (office clock, holidays, ladder timings, page size), so the
 * two can never disagree about what an office day is.
 *
 *   mode   HOTSOUP_MODE off | shadow | live; unset → the same as FOLLOWUP_MODE.
 *          Shadow records everything and sends NOTHING (no ladder alert, no
 *          end-of-day summary); live sends.
 */
export function loadHotSoupConfig(env = process.env, log = console.warn) {
  const base = loadFollowUpConfig(env, log);
  const problems = [];
  const pick = (name, parse, fallback) => {
    const raw = env[name];
    if (raw == null || String(raw).trim() === '') return fallback;
    const v = parse(raw);
    if (v == null) { problems.push(`${name}="${raw}" is not valid — using the default`); return fallback; }
    return v;
  };

  let mode = base.mode;
  const rawMode = env.HOTSOUP_MODE;
  if (rawMode != null && String(rawMode).trim() !== '') {
    const m = String(rawMode).trim().toLowerCase();
    if (FOLLOWUP_MODES.includes(m)) mode = m;
    else problems.push(`HOTSOUP_MODE="${rawMode}" is not off|shadow|live — using "${base.mode}"`);
  }

  const soupSla = {};
  for (const [key, def] of Object.entries(DEFAULT_SOUP_SLA_MIN)) {
    soupSla[key] = def == null ? null : pick(slaEnvName(key), intIn(5, 30 * DAY), def);
  }

  let heat = {
    warm: pick('HOTSOUP_WARM_PERCENT', intIn(1, 99), DEFAULT_HEAT.warm),
    hot: DEFAULT_HEAT.hot,
    burning: pick('HOTSOUP_BURNING_PERCENT', intIn(101, 1000), DEFAULT_HEAT.burning),
  };
  if (!(heat.warm < heat.hot && heat.hot < heat.burning)) heat = { ...DEFAULT_HEAT };

  const summaryAt = pick('HOTSOUP_SUMMARY_AT', readClock, DEFAULTS.summaryAt);

  problems.forEach((p) => warnOnce(p, log));
  return Object.freeze({
    ...base,
    mode,
    orderMode: base.mode,
    soupSla: Object.freeze(soupSla),
    heat: Object.freeze(heat),
    summaryAt,
    summaryEnabled: pick('HOTSOUP_SUMMARY', (r) => (['on', 'off'].includes(String(r).trim().toLowerCase()) ? String(r).trim().toLowerCase() : null), 'on') === 'on',
    lookbackDays: pick('HOTSOUP_LOOKBACK_DAYS', intIn(7, 365), DEFAULTS.lookbackDays),
    maxPerSource: pick('HOTSOUP_MAX_PER_SOURCE', intIn(100, 20000), DEFAULTS.maxPerSource),
    problems: Object.freeze([...base.problems, ...problems]),
  });
}

/** Minute of the India day the summary goes out: HOTSOUP_SUMMARY_AT, else half an hour before that day's closing. */
export const summaryMinute = (cfg, at) => cfg.summaryAt ?? officeWindow(cfg.office, at).endMinute - 30;

/** The heat band for `pct` (office time used ÷ limit, in percent). */
export function heatOf(pct, heat = DEFAULT_HEAT) {
  if (pct >= heat.burning) return 'burning';
  if (pct >= heat.hot) return 'hot';
  if (pct >= heat.warm) return 'warm';
  return 'cool';
}
