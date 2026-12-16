/**
 * Waplify (https://docs.waplify.io) — send ONE approved WhatsApp template message.
 *
 *   POST {baseUrl}/api/v1/messages/send
 *   Authorization: Bearer <WAPLIFY_API_KEY>
 *   { template_name, contact_phone: "91…" (no +), contact_name?, body_data: {"1": …}, waba_phone_id? }
 *   200 → { status: "success", message_id: "wamid…", … }   ("success" = accepted, not delivered)
 *
 * Provider-only, exactly like whatsappClient.js (Meta): no database, no idempotency,
 * no retries. orderWhatsAppService owns "send once"; BullMQ owns retrying. A blind
 * retry in here would double-send whenever Waplify accepted the message but the
 * response was lost.
 *
 * Errors are classified so the caller knows whether a retry can help:
 *   transient  — network error, timeout, HTTP 429 (Waplify allows 100 requests/min per
 *                key) or 5xx
 *   permanent  — 400 (template not approved, missing variable, bad number), 401/403
 *                (API key wrong or revoked), 404 (template not found), anything else
 */

import { WhatsAppSendError, cleanParam } from './whatsappClient.js';

const TIMEOUT_MS = 10_000;

/** Short, safe reason for a 401/403 — never echo anything that could carry the key. */
const AUTH_REASON = 'Waplify refused the API key (check WAPLIFY_API_KEY in Railway)';

/**
 * @param {object} args
 * @param {string} args.to - E.164, e.g. +919876543210
 * @param {string} args.template - approved template name (case-sensitive)
 * @param {string[]} args.params - body variables {{1}}…{{n}}, in order
 * @param {string} [args.contactName] - shown in Waplify's contact list
 * @param {{apiKey: string, baseUrl: string, wabaPhoneId?: string}} cfg
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{messageId: string}>}
 * @throws {WhatsAppSendError}
 */
export async function sendWaplifyTemplate({ to, template, params, contactName }, cfg, fetchImpl = fetch) {
  const url = `${cfg.baseUrl}/api/v1/messages/send`;
  const bodyData = {};
  params.forEach((p, i) => { bodyData[String(i + 1)] = cleanParam(p); });
  const name = cleanParam(contactName).slice(0, 100);
  const body = {
    template_name: template,
    contact_phone: String(to).replace(/^\+/, ''),
    ...(name ? { contact_name: name } : {}),
    ...(params.length ? { body_data: bodyData } : {}),
    ...(cfg.wabaPhoneId ? { waba_phone_id: cfg.wabaPhoneId } : {}),
  };

  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    // Network failure or timeout: Waplify may or may not have the message. Retrying can
    // in rare cases double-send; never retrying would silently drop many more.
    throw new WhatsAppSendError(`Waplify request failed: ${err.message}`, { transient: true });
  }

  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  const messageId = json?.message_id;
  if (res.ok && json?.status === 'success' && messageId) return { messageId: String(messageId) };

  const transient = res.status === 429 || res.status >= 500;
  const detail = res.status === 401 || res.status === 403
    ? AUTH_REASON
    : String(json?.message || json?.detail || json?.error || `HTTP ${res.status}`).slice(0, 300);
  throw new WhatsAppSendError(
    `Waplify send rejected (HTTP ${res.status}): ${detail}`,
    { transient, code: null, httpStatus: res.status },
  );
}

/** Waplify answers a closed 24-hour window with 403 + this wording in `detail`. */
const WINDOW_CLOSED = /24-hour|customer service window|no inbound message/i;

/** A short, printable reason from Waplify's error body (its shape differs per endpoint). */
const reasonOf = (json, status) => {
  const raw = json?.detail ?? json?.message ?? json?.error;
  if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 300);
  if (raw && typeof raw === 'object') {
    try { return JSON.stringify(raw).slice(0, 300); } catch { /* fall through */ }
  }
  return `HTTP ${status}`;
};

/**
 * Send ONE free-text reply inside Meta's 24-hour customer-service window (the customer
 * wrote to us in the last 24 hours). Not a template — and not allowed outside the window.
 *
 *   POST {baseUrl}/api/v1/messages/send-message
 *   { contact_phone: "91…", contact_name?, message_type: "text", message (max 4096), waba_phone_id? }
 *   200 → { status: "success", message_id: "wamid…" }
 *   403 → { detail: "Cannot send free-form message: … 24-hour customer service window …" }
 *
 * Same contract as sendWaplifyTemplate: no database, no retries, and the same error
 * class. A closed window is PERMANENT (`windowClosed: true`) — retrying cannot open it.
 *
 * @param {object} args
 * @param {string} args.to - E.164
 * @param {string} args.text - 1–4096 characters
 * @param {string} [args.contactName]
 * @param {{apiKey: string, baseUrl: string, wabaPhoneId?: string}} cfg
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{messageId: string}>}
 * @throws {WhatsAppSendError}
 */
export async function sendWaplifyText({ to, text, contactName }, cfg, fetchImpl = fetch) {
  const message = String(text ?? '').trim().slice(0, 4096);
  if (!message) throw new WhatsAppSendError('Waplify text send refused: empty message', { transient: false });
  const name = cleanParam(contactName).slice(0, 100);
  const body = {
    contact_phone: String(to).replace(/^\+/, ''),
    ...(name ? { contact_name: name } : {}),
    message_type: 'text',
    message,
    ...(cfg.wabaPhoneId ? { waba_phone_id: cfg.wabaPhoneId } : {}),
  };

  let res;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/api/v1/messages/send-message`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    // Waplify may or may not have the message — the same trade-off as the template send.
    throw new WhatsAppSendError(`Waplify request failed: ${err.message}`, { transient: true });
  }

  let json = null;
  try { json = await res.json(); } catch { json = null; }

  const messageId = json?.message_id;
  if (res.ok && json?.status === 'success' && messageId) return { messageId: String(messageId) };

  const transient = res.status === 429 || res.status >= 500;
  const detail = reasonOf(json, res.status);
  const windowClosed = res.status === 403 && WINDOW_CLOSED.test(detail);
  const authRefused = res.status === 401 || (res.status === 403 && !windowClosed);
  const error = new WhatsAppSendError(
    `Waplify text send rejected (HTTP ${res.status}): ${authRefused ? AUTH_REASON : detail}`,
    { transient, code: null, httpStatus: res.status },
  );
  error.windowClosed = windowClosed;
  throw error;
}

/**
 * Send ONE photo inside the 24-hour window (a salesperson's reply from the panel).
 *
 *   POST {baseUrl}/api/v1/messages/send-message
 *   { contact_phone, message_type: "image", media_url, caption?, waba_phone_id? }
 *
 * Waplify takes media by URL only (no upload API): JPEG or PNG, 5 MB at most. The URL
 * must be fetchable by Waplify/Meta — we pass a short-lived signed link to our private
 * copy. Same contract and errors as sendWaplifyText (a closed window is permanent).
 *
 * @param {{to: string, mediaUrl: string, caption?: string, contactName?: string}} args
 * @returns {Promise<{messageId: string}>}
 * @throws {WhatsAppSendError}
 */
export async function sendWaplifyImage({ to, mediaUrl, caption, contactName }, cfg, fetchImpl = fetch) {
  if (!/^https:\/\//i.test(String(mediaUrl || ''))) {
    throw new WhatsAppSendError('Waplify photo send refused: no https link to the photo', { transient: false });
  }
  const name = cleanParam(contactName).slice(0, 100);
  const text = String(caption ?? '').trim().slice(0, 1024);
  const body = {
    contact_phone: String(to).replace(/^\+/, ''),
    ...(name ? { contact_name: name } : {}),
    message_type: 'image',
    media_url: mediaUrl,
    ...(text ? { caption: text } : {}),
    ...(cfg.wabaPhoneId ? { waba_phone_id: cfg.wabaPhoneId } : {}),
  };
  let res;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/api/v1/messages/send-message`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new WhatsAppSendError(`Waplify request failed: ${err.message}`, { transient: true });
  }
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  const messageId = json?.message_id;
  if (res.ok && json?.status === 'success' && messageId) return { messageId: String(messageId) };
  const detail = reasonOf(json, res.status);
  const windowClosed = res.status === 403 && WINDOW_CLOSED.test(detail);
  const authRefused = res.status === 401 || (res.status === 403 && !windowClosed);
  const error = new WhatsAppSendError(
    `Waplify photo send rejected (HTTP ${res.status}): ${authRefused ? AUTH_REASON : detail}`,
    { transient: res.status === 429 || res.status >= 500, code: null, httpStatus: res.status },
  );
  error.windowClosed = windowClosed;
  throw error;
}

/**
 * The account's WhatsApp templates (read-only).
 *
 *   GET {baseUrl}/api/v1/templates/
 *   → templates with { name, status: APPROVED|PENDING|REJECTED, body, variable_count,
 *     requires_media, header_format, parameter_format }
 *
 * The docs show the fields, not the envelope, so a bare array and the usual
 * `{ templates | data | results: [...] }` wrappers are all read.
 *
 * @param {{apiKey: string, baseUrl: string}} cfg
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<object[]>}
 * @throws {WhatsAppSendError}
 */
export const TEMPLATE_PAGE = 100;
export const TEMPLATE_MAX_PAGES = 20;

/** A template's identity across pages: its id, else name + language. */
const templateKey = (t) => (t?.id != null && t.id !== '' ? `id:${t.id}` : `n:${t?.name}|${t?.language ?? ''}`);

/**
 * Every template on the account. Waplify documents this list as complete
 * (`{ status, templates, total }`, no paging), so one call is the normal case; the
 * page loop is a guard in case the list is ever paged, and costs nothing when it is
 * not (it stops when `total` is reached).
 *
 * Stops on: a bare array (not paginated), a short page, `total` reached,
 * `has_more`/`next` saying no more, or a page that brings nothing new (an API that
 * ignores `page` and repeats page 1 must not loop or duplicate). Capped at
 * TEMPLATE_MAX_PAGES × TEMPLATE_PAGE templates.
 */
export async function listWaplifyTemplates(cfg, fetchImpl = fetch) {
  const out = [];
  const seen = new Set();
  for (let page = 1; page <= TEMPLATE_MAX_PAGES; page += 1) {
    const json = await waplifyJson('GET', `/api/v1/templates/?page=${page}&limit=${TEMPLATE_PAGE}`, cfg, fetchImpl);
    const list = Array.isArray(json) ? json : (json?.templates ?? json?.data ?? json?.results ?? json?.items ?? []);
    const rows = (Array.isArray(list) ? list : []).filter((t) => t && typeof t === 'object');
    let added = 0;
    for (const t of rows) {
      const k = templateKey(t);
      if (!seen.has(k)) { seen.add(k); out.push(t); added += 1; }
    }
    const total = Number(json?.total ?? json?.count ?? json?.pagination?.total);
    const noMore = json?.has_more === false || json?.hasMore === false
      || (json && Object.prototype.hasOwnProperty.call(json, 'next') && !json.next);
    if (Array.isArray(json) || rows.length < TEMPLATE_PAGE || added === 0 || noMore
      || (Number.isFinite(total) && out.length >= total)) break;
  }
  return out;
}

/**
 * Ask Waplify to pull the templates from Meta NOW (create missing, update changed,
 * drop deleted) across every linked WhatsApp account.
 *
 *   POST {baseUrl}/api/v1/templates/sync  (no body)
 *   → { status, summary: { total_meta_templates, synced, created, updated, skipped, deleted } }
 *
 * This is the "approved in Meta, missing in Waplify" fix (2026-12-16): Waplify keeps
 * its own copy of the templates and that copy can lag behind Meta. Read-only on Meta's
 * side; it sends nothing to any customer.
 *
 * @returns {Promise<{total: number|null, created: number|null, updated: number|null, deleted: number|null}>}
 * @throws {WhatsAppSendError}
 */
export async function syncWaplifyTemplates(cfg, fetchImpl = fetch) {
  const json = await waplifyJson('POST', '/api/v1/templates/sync', cfg, fetchImpl);
  const s = json?.summary ?? {};
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  return { total: num(s.total_meta_templates), created: num(s.created), updated: num(s.updated), deleted: num(s.deleted) };
}

/** One JSON call to Waplify's conversation/agent API. Throws WhatsAppSendError. */
async function waplifyJson(method, path, cfg, fetchImpl, body) {
  let res;
  try {
    res = await fetchImpl(`${cfg.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${cfg.apiKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new WhatsAppSendError(`Waplify request failed: ${err.message}`, { transient: true });
  }
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (!res.ok) {
    const authRefused = res.status === 401 || res.status === 403;
    throw new WhatsAppSendError(
      `Waplify ${method} ${path.split('/').slice(0, 4).join('/')} refused (HTTP ${res.status}): ${authRefused ? AUTH_REASON : reasonOf(json, res.status)}`,
      { transient: res.status === 429 || res.status >= 500, code: null, httpStatus: res.status },
    );
  }
  return json;
}

/**
 * The Waplify team members (inbox agents).
 *   GET {baseUrl}/api/v1/agents/ → [{ user_id, full_name, email, role, status }]
 * `status` is active / deactivated membership — Waplify has no Available/Away API.
 * @returns {Promise<{userId: string, email: string, name: string, active: boolean}[]>}
 */
const AGENT_PAGE = 100; // Waplify's max page size
const AGENT_MAX_PAGES = 10;

export async function listWaplifyAgents(cfg, fetchImpl = fetch) {
  const out = [];
  for (let page = 1; page <= AGENT_MAX_PAGES; page += 1) {
    const json = await waplifyJson('GET', `/api/v1/agents/?page=${page}&limit=${AGENT_PAGE}`, cfg, fetchImpl);
    const list = Array.isArray(json) ? json : (json?.agents ?? json?.data ?? json?.results ?? []);
    const rows = Array.isArray(list) ? list : [];
    out.push(...rows.filter((a) => a && a.user_id != null).map((a) => ({
      userId: String(a.user_id),
      email: String(a.email || '').trim().toLowerCase(),
      name: String(a.full_name || ''),
      active: String(a.status || 'active').toLowerCase() !== 'deactivated',
    })));
    const total = Number(json?.total);
    if (Array.isArray(json) || rows.length < AGENT_PAGE || (Number.isFinite(total) && out.length >= total)) break;
  }
  return out;
}

/**
 * Who the customer's Waplify conversation is assigned to right now.
 *   GET {baseUrl}/api/v1/conversations/{contact_phone}/assignment
 *   → { status, data: { has_conversation, status, assigned_to, assigned_to_name, assigned_at } }
 * Never 404 (an unknown number has has_conversation: false).
 * @returns {Promise<{assignedTo: string|null, assignedToName: string, assignedAt: Date|null, exists: boolean}>}
 */
export async function getWaplifyAssignment(to, cfg, fetchImpl = fetch) {
  const phone = String(to).replace(/^\+/, '');
  const q = cfg.wabaPhoneId ? `?waba_phone_id=${encodeURIComponent(cfg.wabaPhoneId)}` : '';
  const json = await waplifyJson('GET', `/api/v1/conversations/${encodeURIComponent(phone)}/assignment${q}`, cfg, fetchImpl);
  const d = json?.data ?? json ?? {};
  const at = d.assigned_at ? new Date(d.assigned_at) : null;
  return {
    assignedTo: d.assigned_to != null && d.assigned_to !== '' ? String(d.assigned_to) : null,
    assignedToName: String(d.assigned_to_name || ''),
    assignedAt: at && !Number.isNaN(at.getTime()) ? at : null,
    exists: d.has_conversation !== false,
  };
}

/**
 * Assign the customer's Waplify conversation to an agent.
 *   POST {baseUrl}/api/v1/conversations/{contact_phone}/assign { user_id, note?, waba_phone_id? }
 */
export async function assignWaplifyConversation({ to, agentUserId, note }, cfg, fetchImpl = fetch) {
  const phone = String(to).replace(/^\+/, '');
  await waplifyJson('POST', `/api/v1/conversations/${encodeURIComponent(phone)}/assign`, cfg, fetchImpl, {
    user_id: agentUserId,
    ...(note ? { note: String(note).slice(0, 200) } : {}),
    ...(cfg.wabaPhoneId ? { waba_phone_id: cfg.wabaPhoneId } : {}),
  });
}

export default {
  sendWaplifyTemplate, sendWaplifyText, sendWaplifyImage, listWaplifyTemplates, syncWaplifyTemplates, listWaplifyAgents, getWaplifyAssignment, assignWaplifyConversation,
};
