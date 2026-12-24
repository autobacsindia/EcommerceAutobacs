/**
 * Instagram Graph API: a private reply to a comment (POST /{ig-user-id}/messages with
 * recipient.comment_id), and a chatting customer's public name (GET /{their id}).
 *
 * Every failure becomes an InstagramSendError with a `kind`, a plain-English
 * `reason` for the staff log, Meta's code, and whether retrying could help:
 *
 *   token       190 / 102 / 463 / 467 — the login token expired or was revoked.
 *               Never retried; someone has to renew INSTAGRAM_ACCESS_TOKEN.
 *   permission  10, 200–299 — the app lacks a permission / App Review not done.
 *   rate_limit  4, 17, 32, 613 (and HTTP 429) — slow down. Retried with backoff.
 *   transient   1, 2, HTTP 5xx, network — Instagram briefly down. Retried.
 *   config      our own settings are missing (no token / user id). Never retried.
 *   rejected    anything else (comment deleted, outside the 7-day window, user
 *               unavailable, already replied…). Never retried.
 *
 * Retrying a send is safe: Meta accepts only ONE private reply per comment, so a
 * retry after an ambiguous network error cannot reach the person twice.
 */
import { instagramConfig } from '../../config/instagramAutoDm.js';

const TOKEN_CODES = new Set([102, 190, 463, 467]);
const RATE_CODES = new Set([4, 17, 32, 613]);
const TRANSIENT_CODES = new Set([1, 2]);
const REQUEST_TIMEOUT_MS = 10_000;

export class InstagramSendError extends Error {
  constructor({ kind, reason, code = '', status = 0, retryable = false }) {
    super(reason);
    this.name = 'InstagramSendError';
    this.kind = kind;
    this.reason = reason;
    this.code = String(code ?? '');
    this.status = status;
    this.retryable = retryable;
  }
}

/** Map a Graph API error body (+ HTTP status) to an InstagramSendError. */
export function classifyGraphError(status, body) {
  const err = body?.error || {};
  const code = Number(err.code);
  const sub = err.error_subcode != null ? `/${err.error_subcode}` : '';
  const codeStr = Number.isFinite(code) ? `${code}${sub}` : String(status || '');
  const metaMsg = String(err.message || '').slice(0, 200);
  if (TOKEN_CODES.has(code)) {
    return new InstagramSendError({ kind: 'token', code: codeStr, status, reason: 'Instagram login expired or was removed. Renew the access token (see the setup guide).' });
  }
  if (code === 10 || (code >= 200 && code <= 299)) {
    return new InstagramSendError({ kind: 'permission', code: codeStr, status, reason: `The Meta app is missing a permission or App Review is not done yet.${metaMsg ? ` Meta said: ${metaMsg}` : ''}` });
  }
  if (RATE_CODES.has(code) || status === 429) {
    return new InstagramSendError({ kind: 'rate_limit', code: codeStr, status, retryable: true, reason: 'Instagram asked us to slow down (too many messages).' });
  }
  if (TRANSIENT_CODES.has(code) || status >= 500 || err.is_transient === true) {
    return new InstagramSendError({ kind: 'transient', code: codeStr, status, retryable: true, reason: 'Instagram was briefly unavailable.' });
  }
  return new InstagramSendError({ kind: 'rejected', code: codeStr, status, reason: `Instagram refused the message.${metaMsg ? ` Meta said: ${metaMsg}` : ''}` });
}

/** The DM text: the rule's message, then its link on its own line. Capped by the caller. */
export const dmText = (message, link) => [String(message || '').trim(), String(link || '').trim()].filter(Boolean).join('\n\n');

/**
 * Send a private reply. Resolves { messageId } or throws InstagramSendError.
 * @param {{ commentId: string, text: string }} args
 * @param {{ fetchImpl?: typeof fetch, config?: object }} [opts]
 */
export async function sendPrivateReply({ commentId, text }, { fetchImpl = globalThis.fetch, config = instagramConfig() } = {}) {
  if (!config.accessToken || !config.igUserId) {
    throw new InstagramSendError({ kind: 'config', reason: 'Instagram is not set up: INSTAGRAM_ACCESS_TOKEN or INSTAGRAM_USER_ID is missing on the server.' });
  }
  const url = `https://${config.graphHost}/${config.graphVersion}/${encodeURIComponent(config.igUserId)}/messages`;
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.accessToken}` },
      body: JSON.stringify({ recipient: { comment_id: commentId }, message: { text } }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new InstagramSendError({ kind: 'transient', retryable: true, reason: `Could not reach Instagram (${err?.name === 'TimeoutError' ? 'timed out' : 'network error'}).` });
  }
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  if (!res.ok || body?.error) throw classifyGraphError(res.status, body);
  return { messageId: String(body?.message_id || '') };
}

/**
 * A customer's display name and @username, for the panel and their lead. Only people who
 * wrote to us can be read. Throws InstagramSendError.
 * @returns {Promise<{ name: string, username: string }>}
 */
export async function fetchDmProfile(igUserId, { fetchImpl = globalThis.fetch, config = instagramConfig() } = {}) {
  if (!config.accessToken) {
    throw new InstagramSendError({ kind: 'config', reason: 'Instagram is not set up: INSTAGRAM_ACCESS_TOKEN is missing on the server.' });
  }
  const url = `https://${config.graphHost}/${config.graphVersion}/${encodeURIComponent(igUserId)}?fields=name,username`;
  let res;
  try {
    res = await fetchImpl(url, { headers: { Authorization: `Bearer ${config.accessToken}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch {
    throw new InstagramSendError({ kind: 'transient', retryable: true, reason: 'Could not reach Instagram.' });
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.error) throw classifyGraphError(res.status, body);
  return { name: String(body?.name || '').slice(0, 100), username: String(body?.username || '').slice(0, 60) };
}
