/**
 * "11,397 people visited in the last 7 days" on the site badge, kept up to date.
 *
 * Every hour (cronService) Google Analytics is asked for its Active users over the last 7
 * full days, up to yesterday in India, and the answer is saved. Nothing is estimated: when
 * Google cannot be reached the last answer stays until it is too old to be "the last 7
 * days", then the hand-typed WEEKLY_VISITORS is used if current, then the live count.
 *
 * Off until GA4_PROPERTY_ID is set. Signs in as the service account that reads the leads
 * sheet, with permission to view Analytics only.
 */
import { AUTO_FIGURE_VALID_DAYS, isCurrentFigure, weeklyVisitors } from '../../config/livePresence.js';
import { readWeeklyVisitors, saveWeeklyVisitors } from '../../repositories/weeklyVisitorsRepository.js';
import { accessToken, call, readServiceAccount } from '../googleSheetsClient.js';
import { addDays, istDay } from '../journey/istDay.js';

const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const REFRESH_MS = 10 * 60 * 1000;

const propertyId = () => (process.env.GA4_PROPERTY_ID || '').trim();
export const weeklyVisitorsEnabled = () => !!propertyId() && !!process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON;

/** Ask Google and save the answer. Throws when there is no usable answer; the saved one then stays. */
export async function updateWeeklyVisitors(now = Date.now()) {
  if (!weeklyVisitorsEnabled()) return null;
  const id = propertyId();
  // The property number, not the "G-…" measurement id shown beside it.
  if (!/^\d{5,15}$/.test(id)) throw new Error('GA4_PROPERTY_ID must be the numeric property id');
  const throughDay = addDays(istDay(now), -1);
  const token = await accessToken(readServiceAccount(), SCOPE);
  const answer = await call(`https://analyticsdata.googleapis.com/v1beta/properties/${id}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ dateRanges: [{ startDate: addDays(throughDay, -6), endDate: throughDay }], metrics: [{ name: 'activeUsers' }] }),
  }, 'visitor count');
  const people = Number(answer.rows?.[0]?.metricValues?.[0]?.value);
  if (!Number.isInteger(people) || people < 1) throw new Error('Google Analytics returned no visitor count');
  await saveWeeklyVisitors({ people, throughDay });
  return { people, throughDay };
}

let loaded = null; // { at, value: Promise }

/** People in the last 7 days, or null when there is no current figure. Never rejects. */
export async function weeklyFigure(now = Date.now()) {
  if (!loaded || now - loaded.at >= REFRESH_MS) {
    loaded = { at: now, value: readWeeklyVisitors().catch((err) => { console.warn('[weekly visitors] not loaded:', err?.message); return null; }) };
  }
  const saved = await loaded.value;
  return saved && isCurrentFigure(saved.throughDay, now, AUTO_FIGURE_VALID_DAYS) ? saved.people : weeklyVisitors(new Date(now));
}

/** For tests. */
export const forgetWeekly = () => { loaded = null; };
