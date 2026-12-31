/**
 * Tell Exotel which salespeople's phones to ring, from what they set in the panel
 * (services/calls/availability.js). Off unless EXOTEL_AVAILABILITY=on.
 *
 * API (developer.exotel.com/docs/users): GET /v2/accounts/<sid>/users?fields=devices and
 * PUT …/users/<id>/devices/<id> { "available": bool }. Phones are matched by number.
 *
 * Rules, each because our side must never stop customers' calls ringing:
 *   • only changes are sent: somebody nobody touched here is never sent, so a switch
 *     used on Exotel's own dashboard is left alone;
 *   • the last phone still on is never turned off;
 *   • outside office hours nothing is sent (Exotel's call flow has its own hours);
 *   • a failure is logged and tried again by the minute sweep; Exotel keeps ringing as
 *     it was.
 */
import * as Sentry from '@sentry/node';
import repo from '../../repositories/salesAvailabilityRepository.js';
import { AVAILABILITY } from '../../models/SalesAvailability.js';
import { normalizePhone } from '../../utils/identity.js';
import { isOfficeTime } from '../../utils/officeHours.js';
import { teamAvailability } from './availability.js';

const HOSTS = new Set(['ccm-api.in.exotel.com', 'ccm-api.exotel.com']);
const PAGE = 50;
const MAX_PAGES = 4;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

export const agentSyncOn = () => process.env.EXOTEL_AVAILABILITY === 'on'
  && !!(process.env.EXOTEL_API_KEY && process.env.EXOTEL_API_TOKEN && process.env.EXOTEL_ACCOUNT_SID);

async function call(method, path, body, fetchImpl) {
  const host = HOSTS.has(process.env.EXOTEL_API_HOST) ? process.env.EXOTEL_API_HOST : 'ccm-api.in.exotel.com';
  const basic = Buffer.from(`${process.env.EXOTEL_API_KEY}:${process.env.EXOTEL_API_TOKEN}`).toString('base64');
  const res = await fetchImpl(`https://${host}/v2/accounts/${encodeURIComponent(process.env.EXOTEL_ACCOUNT_SID)}${path}`, {
    method,
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Exotel answered ${res.status} to ${method} users`);
  return res.json();
}

/** Every phone Exotel knows: 10-digit number → { userId, deviceId, available }. */
async function devices(fetchImpl) {
  const map = new Map();
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const out = await call('GET', `/users?fields=devices&limit=${PAGE}&offset=${page * PAGE}`, null, fetchImpl);
    const rows = Array.isArray(out?.response) ? out.response : [];
    for (const { data } of rows) {
      for (const d of data?.devices || []) {
        const phone = d?.type === 'tel' ? normalizePhone(d.contact_uri) : null;
        if (phone) map.set(phone, { userId: String(data.id), deviceId: String(d.id), available: d.available === true });
      }
    }
    if (rows.length < PAGE) break;
  }
  return map;
}

/**
 * Send Exotel whatever changed. Never throws.
 * @returns {Promise<{ sent: number, kept: number }>} kept = left on, as the last phone
 */
export async function syncExotelAgents(now = new Date(), { fetchImpl = fetch } = {}) {
  const out = { sent: 0, kept: 0 };
  if (!agentSyncOn() || !isOfficeTime(now)) return out;
  try {
    const team = await teamAvailability(now);
    const want = (p) => p.status === AVAILABILITY.AVAILABLE;
    // Never told = Exotel's own setting stands, which we take as on.
    const changed = team.filter((p) => want(p) !== (p.row?.exotel?.available ?? true));
    if (!changed.length) return out;
    const phones = await devices(fetchImpl);
    const deviceOf = (p) => phones.get(normalizePhone(p.user.phone) || '');
    const on = new Set(team.map(deviceOf).filter((d) => d?.available).map((d) => d.deviceId));
    // Turn phones on first, so a hand-over never passes through "nobody".
    for (const p of changed.sort((a, b) => Number(want(b)) - Number(want(a)))) {
      const d = deviceOf(p);
      if (!d) continue; // not an Exotel co-worker (yet): looked for again next minute
      if (!want(p) && on.has(d.deviceId) && on.size === 1) { out.kept += 1; continue; }
      if (d.available !== want(p)) {
        await call('PUT', `/users/${encodeURIComponent(d.userId)}/devices/${encodeURIComponent(d.deviceId)}`, { available: want(p) }, fetchImpl);
        out.sent += 1;
      }
      if (want(p)) on.add(d.deviceId); else on.delete(d.deviceId);
      await repo.noteExotel(idOf(p.user), want(p), now);
    }
    if (out.kept) console.warn('[ExotelAgents] the last sales phone was left on: everybody is busy or away');
  } catch (err) {
    console.error('[ExotelAgents] not synced, trying again in a minute:', err.message);
    Sentry.captureException(err, { tags: { component: 'exotel-agents' } });
  }
  return out;
}
