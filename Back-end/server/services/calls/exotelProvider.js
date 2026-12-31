/**
 * Exotel, the telephony provider behind the business number (customers' calls are
 * forwarded to the Exotel number, whose call flow rings the "Sales" group).
 *
 * Two things live here, nothing else:
 *   1. parseExotelPassthru — turn what Exotel's Passthru applet sends into the
 *      provider-neutral call event services/calls/callLogService.js records.
 *   2. fetchRecording — fetch a call recording for staff to play. Exotel recordings
 *      are private (since Oct 2024): they need the API key + token as Basic auth.
 *
 * Exotel's Passthru applet sends a GET with URL-encoded query parameters (docs:
 * support.exotel.com "Working with Passthru Applet"). The ones used:
 *   CallSid            the call's id — the idempotency key
 *   CallFrom / From    the customer's number, e.g. 09876543210
 *   CallTo / To        the Exotel number they reached
 *   StartTime          "YYYY-MM-DD HH:mm:ss" in IST
 *   DialCallStatus     completed | busy | no-answer | failed | canceled (after Connect)
 *   DialCallDuration   seconds talked with the salesperson
 *   DialWhomNumber     the salesperson's number Exotel rang LAST — not who answered,
 *                      when several phones ring at once
 *   Legs[i][Number|OnCallDuration|…]  every phone rung (after Connect): the one with
 *                      talk time is who answered
 *   RecordingUrl       the recording (after Connect with recording on)
 * EndTime is documented as unreliable and is not used.
 *
 * Env (Railway; placeholders in .env.example — never commit values):
 *   EXOTEL_WEBHOOK_TOKEN  the secret in the Passthru URLs (middleware/exotelWebhook.js)
 *   EXOTEL_API_KEY / EXOTEL_API_TOKEN  Basic auth for recordings
 */

const IST_OFFSET = '+05:30';
const clip = (v, n) => (v == null ? '' : String(v).trim().slice(0, n));

/** Exotel's "2026-12-17 10:15:00" (IST, no zone) → Date, or null. */
export function parseExotelTime(raw) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(String(raw || '').trim());
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}${IST_OFFSET}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

const ANSWERED_STATUSES = new Set(['completed', 'answered']);
const MAX_LEGS = 50;

/**
 * The phones Exotel rang: [{ number, talkSec }]. Read from a parsed query
 * (`Legs: [{ Number }]`) or from flat form keys (`Legs[0][Number]`).
 */
function legsOf(p) {
  const legs = new Map();
  const put = (i, field, value) => {
    if (!legs.has(i) && legs.size >= MAX_LEGS) return;
    legs.set(i, { ...legs.get(i), [field]: value });
  };
  if (p.Legs && typeof p.Legs === 'object') {
    for (const [i, leg] of Object.entries(p.Legs)) {
      if (leg && typeof leg === 'object') for (const [k, v] of Object.entries(leg)) put(i, k, v);
    }
  }
  for (const [key, value] of Object.entries(p)) {
    const m = /^Legs\[(\d{1,3})\]\[(\w{1,40})\]$/.exec(key);
    if (m) put(m[1], m[2], value);
  }
  return [...legs.values()].map((l) => ({
    number: clip(l.Number, 30),
    talkSec: Math.max(0, Math.floor(Number(l.OnCallDuration) || 0)),
  }));
}

/**
 * Who answered, from the legs: the ONE phone with talk time. More than one, or none
 * although the call was answered, means the report does not say: null, never a guess
 * (the call would be credited to the wrong person). Without legs, the phone rung last:
 * right when Exotel rings one person at a time, which is the only way it reports none.
 */
function answererOf(legs, lastRung) {
  if (!legs.length) return lastRung;
  const talked = legs.filter((l) => l.talkSec > 0);
  return talked.length === 1 ? talked[0].number : '';
}

/**
 * The call event from one Passthru request, or null when it is not a call (no CallSid).
 * @param {Record<string, unknown>} params  req.query (GET) or req.body (POST form)
 * @param {'start'|'end'} stage  which Passthru in the flow sent it: `start` sits before
 *   the greeting, `end` after Connect (both of its exits).
 * @param {Date} [now]
 */
export function parseExotelPassthru(params, stage, now = new Date()) {
  const p = params || {};
  const one = (k) => (Array.isArray(p[k]) ? p[k][0] : p[k]);
  const callId = clip(one('CallSid'), 100);
  if (!/^[A-Za-z0-9_-]{6,100}$/.test(callId)) return null;

  const dialStatus = clip(one('DialCallStatus'), 40).toLowerCase();
  const duration = Math.max(0, Math.floor(Number(one('DialCallDuration')) || 0));
  const recording = clip(one('RecordingUrl'), 1000);
  const final = stage === 'end';
  const lastRung = clip(one('DialWhomNumber'), 30);
  const legs = final ? legsOf(p) : [];
  const rung = new Set(legs.map((l) => l.number).filter(Boolean));
  // Answered = Exotel says the dial completed, or somebody talked.
  const answered = ANSWERED_STATUSES.has(dialStatus) || duration > 0 || legs.some((l) => l.talkSec > 0);

  return {
    provider: 'exotel',
    callId,
    stage: final ? 'end' : 'start',
    callerRaw: clip(one('CallFrom') || one('From'), 30),
    businessNumber: clip(one('CallTo') || one('To'), 30),
    startedAt: parseExotelTime(one('StartTime')) || now,
    // Only the end report says how it went; not answered after Connect = a missed call.
    answered: final ? answered : null,
    providerStatus: dialStatus || clip(one('CallStatus') || one('Status'), 40).toLowerCase(),
    durationSec: duration || Math.max(0, ...legs.map((l) => l.talkSec)),
    // Answered: who answered ('' = the report does not say). Missed: the one phone rung,
    // or '' when several rang, so the call back is not put on whoever happened to be last.
    agentPhoneRaw: answered
      ? answererOf(legs, lastRung)
      : (rung.size > 1 ? '' : lastRung),
    rungCount: rung.size || (lastRung ? 1 : 0),
    recordingUrl: /^https:\/\//i.test(recording) ? recording : null,
    endedAt: final ? now : null,
  };
}

/**
 * Where a recording may be fetched from. The URL arrived on a webhook, so it is never
 * followed blindly: Exotel's own hosts (which get the API key) or Exotel's recordings
 * bucket on S3 (which does not). Anything else is refused.
 * @returns {{ url: URL, withAuth: boolean } | null}
 */
export function recordingTarget(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host === 'exotel.com' || host.endsWith('.exotel.com') || host === 'exotel.in' || host.endsWith('.exotel.in')) {
    return { url, withAuth: true };
  }
  if (/^s3[.-][a-z0-9.-]*amazonaws\.com$/.test(host) && url.pathname.startsWith('/exotelrecordings/')) {
    return { url, withAuth: false };
  }
  return null;
}

export const recordingsConfigured = () => !!(process.env.EXOTEL_API_KEY && process.env.EXOTEL_API_TOKEN);

export class RecordingUnavailable extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

/**
 * Fetch a recording. Resolves to the provider's Response (status 200/206, body a
 * stream); rejects with RecordingUnavailable (status = what to answer staff with).
 * `range` is passed through so the audio player can seek.
 */
export async function fetchRecording(rawUrl, { range = null, fetchImpl = fetch, timeoutMs = 60_000 } = {}) {
  const target = recordingTarget(rawUrl);
  if (!target) throw new RecordingUnavailable('This recording link is not from Exotel', 404);
  const headers = { Accept: 'audio/*' };
  if (range && /^bytes=\d*-\d*$/.test(range)) headers.Range = range;
  if (target.withAuth) {
    if (!recordingsConfigured()) {
      throw new RecordingUnavailable('Recordings need the Exotel API key and token on the server', 503);
    }
    const basic = Buffer.from(`${process.env.EXOTEL_API_KEY}:${process.env.EXOTEL_API_TOKEN}`).toString('base64');
    headers.Authorization = `Basic ${basic}`;
  }
  let res;
  try {
    res = await fetchImpl(target.url.toString(), { headers, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new RecordingUnavailable('Exotel did not send the recording. Try again in a minute.', 502);
  }
  if (res.status === 200 || res.status === 206) return res;
  if (res.status === 404) throw new RecordingUnavailable('Exotel has no recording for this call', 404);
  throw new RecordingUnavailable('Exotel refused the recording request', 502);
}

export default { parseExotelPassthru, parseExotelTime, recordingTarget, recordingsConfigured, fetchRecording, RecordingUnavailable };
