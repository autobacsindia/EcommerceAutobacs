/**
 * Sales reminders for GTM sellers (owner, 2026-12-28): a browser pop-up and a phone
 * notification, in office hours only.
 *
 *   no sale       3 workdays without closing a sale, and again after every 3 more; a new
 *                 sale starts the count again. To that person only.
 *   month end     10, 5 and 2 days before the month ends: the team's target, sold, left, and
 *                 the person's own sales. Stops once the team reaches the target.
 *   target        once, to everyone, when the team reaches it
 *
 * Each one is claimed first (SalesNudge _id), so a repeat run, a second server or a restart
 * sends nothing more; a run missed at opening time is caught up by the next. Someone on leave today
 * is not claimed: they hear when they are back. Staff only, never a customer.
 */
import * as Sentry from '@sentry/node';
import repo from '../../repositories/gtmSalesRepository.js';
import { canSell } from '../../config/staff.js';
import { formatIsoDateIST } from '../../utils/datetime.js';
import { isOfficeTime } from '../followUp/officeClock.js';
import { sendToUsers } from '../pushService.js';
import { notifyWorkspace } from '../workspacePush/index.js';
import { deliver } from '../leadAutoAssign/alerts.js';
import { salesTeam } from '../leadAutoAssign/rotation.js';
import { dueAlert } from './calendar.js';
import { NO_SALE_DAYS, leaveDays, noSaleFor, officeWithHolidays, teamMonth } from './progress.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const money = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const inIndia = (at, opts) => new Date(at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', ...opts });

/** Pure: the "no sale" words. */
export function noSaleText({ days, lastSaleAt }) {
  return {
    title: `No sale closed in ${days} working days`,
    text: `${lastSaleAt ? `Your last sale was paid on ${inIndia(lastSaleAt, { day: 'numeric', month: 'long' })}. ` : ''}Pick your most likely customer and try to close one today.`,
    url: '/team/sales/quotations',
    path: '/leads',
  };
}

/** Pure: the month-end words, or the "target reached" ones. */
export function monthText(m, own, now) {
  const month = inIndia(now, { month: 'long' });
  const mine = `Your own sales: ${money(own.value)}.`;
  const to = { url: '/team', path: '/roav-points' };
  if (m.reached) return { title: `The GTM team reached ${money(m.target)}`, text: `Well done. The team has sold ${money(m.done)} in ${month}. ${mine}`, ...to };
  return {
    title: m.daysLeft === 1 ? `Last day of ${month}` : `${m.daysLeft} days left in ${month}`,
    text: `The GTM team has sold ${money(m.done)} of ${money(m.target)}. ${money(m.left)} to go. ${mine}`,
    ...to,
  };
}

async function send(user, id, kind, words, now, d) {
  if (!(await repo.claimNudge(id, user._id, now))) return 0;
  await deliver(idOf(user), { ...words, tag: id }, { kind, key: id }, d);
  return 1;
}

/** One run (every 15 minutes in office hours). Never throws. → { noSale, monthEnd, reached } sent */
export async function runSalesNudges(now = new Date(), deps = {}) {
  const d = { send: sendToUsers, notify: notifyWorkspace, ...deps };
  const out = { noSale: 0, monthEnd: 0, reached: 0 };
  const failed = (step, err) => {
    console.error(`[GtmSales] ${step} failed (ignored):`, err.message);
    Sentry.captureException(err, { tags: { component: 'gtm-sales', step } });
  };
  try {
    const office = await officeWithHolidays(now);
    if (!isOfficeTime(now, office)) return out;
    await repo.claimNudge('start', null, now); // the first run ever sets the starting day
    const team = (await salesTeam()).filter(canSell);
    const [leave, startedAt, month] = await Promise.all([leaveDays(team, now), repo.startedAt(), teamMonth(now)]);
    const today = formatIsoDateIST(now);
    const alert = month.reached ? null : dueAlert(now, office);
    for (const user of team) {
      const off = leave.get(idOf(user));
      if (off?.has(today)) continue;
      // One person's failure must not silence the others.
      try {
        const n = await noSaleFor(user, now, { office, off, startedAt });
        const round = Math.floor(n.days / NO_SALE_DAYS);
        if (round >= 1) out.noSale += await send(user, `no_sale|${idOf(user)}|${formatIsoDateIST(n.from)}|${round}`, 'sales_none', noSaleText(n), now, d);
        const words = monthText(month, month.own(user), now);
        if (month.reached) out.reached += await send(user, `reached|${idOf(user)}|${month.month}`, 'sales_month', words, now, d);
        else if (alert) out.monthEnd += await send(user, `month_end|${idOf(user)}|${month.month}|${alert}`, 'sales_month', words, now, d);
      } catch (err) {
        failed('person', err);
      }
    }
  } catch (err) {
    failed('run', err);
  }
  return out;
}
