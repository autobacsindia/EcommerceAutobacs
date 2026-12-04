/**
 * "Who should I call first?" — a fixed formula, never the AI's opinion.
 *
 * Pure and deterministic: the same lead and the same `now` always give the
 * same score and the same reasons. Sprocket only EXPLAINS this score; it
 * cannot change it. Works on one normalised shape so website leads (Sales
 * CRM, models/Lead.js) and Meta-ad leads (sheet rows, models/MetaLead.js)
 * rank on one scale.
 *
 * Score 0–100, four parts:
 *   Recency      0–30  how fresh the enquiry is (decays over 14 days)
 *   Stage        0–20  new > contacted/responded > qualified; closed = 0 overall
 *   Intent       0–30  website: the CRM's own intent score (utils/leadScore.js,
 *                      0–100, scaled); Meta: named a product (+15), came from a
 *                      paid ad campaign (+10), has a phone to call (+5)
 *   Last contact 0–20  never contacted (+20), follow-up overdue (+18), due
 *                      today (+14), quiet for 3+ days (+10), recently called (0)
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const RECENCY_WINDOW_DAYS = 14;

const CLOSED = new Set(['won', 'lost', 'not_interested', 'converted']);

const toDate = (v) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** 'YYYY-MM-DD' in IST — "due today" means the office's today. */
const istDay = (d) => new Date(d.getTime() + 5.5 * HOUR).toISOString().slice(0, 10);

function ago(ms) {
  if (ms < HOUR) return 'less than an hour ago';
  if (ms < DAY) return `${Math.round(ms / HOUR)} hours ago`;
  const days = Math.round(ms / DAY);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/**
 * @param {{
 *   kind: 'website' | 'meta',
 *   createdAt?: Date|string, status?: string, followUpStatus?: string|null,
 *   lastContactAt?: Date|string|null, nextFollowUpAt?: Date|string|null,
 *   crmScore?: number, product?: string, campaign?: string, hasPhone?: boolean,
 * }} lead
 * @param {Date} now
 * @returns {{ score: number, reasons: string[] }}
 */
export function rankLead(lead, now) {
  if (!lead) return { score: 0, reasons: [] };
  const status = String(lead.status || '').toLowerCase();
  const fu = String(lead.followUpStatus || '').toLowerCase();
  if (CLOSED.has(status) || CLOSED.has(fu)) return { score: 0, reasons: ['closed'] };

  const reasons = [];
  let score = 0;

  // Recency
  const created = toDate(lead.createdAt);
  if (created) {
    const age = Math.max(0, now.getTime() - created.getTime());
    const fresh = Math.max(0, 1 - age / (RECENCY_WINDOW_DAYS * DAY));
    score += Math.round(30 * fresh);
    reasons.push(`came in ${ago(age)}`);
  }

  // Stage
  if (!status || status === 'new') { score += 20; reasons.push('still new'); }
  else if (status === 'contacted' || fu === 'responded' || fu === 'whatsapp') { score += 14; reasons.push('in conversation'); }
  else if (status === 'qualified') { score += 10; reasons.push('qualified'); }
  else score += 6;
  if (fu === 'no_response') { score -= 4; reasons.push('no answer last time'); }

  // Intent
  if (lead.kind === 'website') {
    const crm = Math.max(0, Math.min(100, Number(lead.crmScore) || 0));
    score += Math.round(crm * 0.3);
    if (crm >= 60) reasons.push('strong buying signal');
    else if (crm >= 30) reasons.push('some buying signal');
  } else {
    if (String(lead.product || '').trim()) { score += 15; reasons.push(`asked about ${String(lead.product).trim().slice(0, 40)}`); }
    if (String(lead.campaign || '').trim()) score += 10;
    if (lead.hasPhone) score += 5;
  }

  // Last contact
  const last = toDate(lead.lastContactAt);
  const next = toDate(lead.nextFollowUpAt);
  if (!last) { score += 20; reasons.push('not called yet'); }
  else if (next && next.getTime() < now.getTime() && istDay(next) !== istDay(now)) { score += 18; reasons.push('follow-up overdue'); }
  else if (next && istDay(next) === istDay(now)) { score += 14; reasons.push('follow-up due today'); }
  else if (now.getTime() - last.getTime() >= 3 * DAY) { score += 10; reasons.push(`last contact ${ago(now.getTime() - last.getTime())}`); }
  else reasons.push(`contacted ${ago(now.getTime() - last.getTime())}`);

  return { score: Math.max(0, Math.min(100, score)), reasons };
}

/**
 * Highest score first; ties by the older enquiry first (it has waited
 * longer), then by key so the order never depends on input order.
 */
export function rankLeads(leads, now) {
  return leads
    .map((l) => ({ ...l, ...rankLead(l, now) }))
    .sort((a, b) => (b.score - a.score)
      || ((toDate(a.createdAt)?.getTime() ?? 0) - (toDate(b.createdAt)?.getTime() ?? 0))
      || String(a.key).localeCompare(String(b.key)));
}
