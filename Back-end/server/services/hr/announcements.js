/**
 * HR announcements: HR posts a notice in the HR panel, staff read it in the RV
 * Team app.
 *
 *   HR (routes/hr/announcements.js, hrOrAdmin on every route)
 *     createAnnouncement   publish + queue ONE fan-out job (push to each person once)
 *     updateAnnouncement   edit text / pin / audience / file — never pushes again
 *     setArchived          hide from staff (and bring back) — never pushes
 *     listForHr            newest first, keyset cursor, with seen counts
 *     seenReport           how many of the audience opened it, and who has not
 *
 *   Staff (/hr/me/announcements, loadSelfEmployee)
 *     listForStaff         ONLY posts aimed at the caller (checked here, on the
 *                          server), pinned first then newest, keyset cursor
 *     unreadForStaff       unread dot count
 *     getForStaff / markSeen / attachmentUrl — a post not aimed at the caller is
 *                          the same 404 as one that does not exist
 *
 * No double push: the fan-out job sends through notifyEmployee with the event
 * key `announcement:<id>` per employee — HrNotification.key is unique, so a job
 * retry, a duplicate job or a second worker sends nothing twice. Only create
 * enqueues the job; edit/archive/unarchive never do.
 *
 * Audience 'all' and 'teams' are evaluated when read, so someone who joins a
 * team later sees earlier notices for that team (but gets no push for them).
 * "Departments" in this company are the staff teams (config/staff.js).
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import { ANNOUNCEMENT_AUDIENCES } from '../../config/hr.js';
import repo from '../../repositories/hr/announcementRepository.js';
import { STAFF_TEAM_VALUES } from '../../config/staff.js';
import { storageProvider } from '../../config/storage.js';
import { getNotificationsQueue } from '../../queue/queues.js';
import { putPrivateAsset, deletePrivateAsset } from '../storage/privateUploads.js';
import { r2PrivateUrl } from '../storage/privateAssetUrl.js';
import { attachmentType, safeName } from '../chatAttachmentService.js';
import { HR_DOCUMENT_MAX_BYTES, HR_DOCUMENT_TYPES, HR_DOCUMENT_URL_TTL_SECONDS } from './documents/index.js';
import { notifyEmployee } from './notify/index.js';
import { recordHrAudit } from './audit.js';
import { fail, isId, pageSize } from './leave/common.js';

export const ANNOUNCEMENT_FANOUT_JOB = 'hr-announcement-fanout';
export const MAX_PEOPLE = 500;
export const UNREAD_WINDOW_DAYS = 60;
export const UNREAD_SCAN_CAP = 200;
export const NOT_SEEN_LIMIT = 500;
const LIVE_STATUSES = Object.freeze(['onboarding', 'active', 'notice']);
const TITLE_MAX = 120;
const BODY_MAX = 5000;

const warn = (...a) => { if (process.env.NODE_ENV !== 'test') console.warn('[hr-announce]', ...a); };
const notFound = () => fail('Announcement not found', 404);
const oid = (v) => new mongoose.Types.ObjectId(String(v));
export const pushKey = (announcementId, employeeId) => `announcement:${announcementId}:${employeeId}`;
export const announcementFolder = (id) => `hr/announcements/${id}`;

// ── input ────────────────────────────────────────────────────────────────────

const asBool = (v) => v === true || v === 'true' || v === '1' || v === 1;

/** Multipart sends `audience` as a JSON string; JSON bodies send an object. */
function readAudience(raw) {
  let a = raw;
  if (typeof a === 'string') {
    try { a = JSON.parse(a); } catch { throw fail('audience is not valid', 400); }
  }
  if (!a || typeof a !== 'object') throw fail('Choose who should see this announcement', 400);
  const mode = String(a.mode || '');
  if (!ANNOUNCEMENT_AUDIENCES.includes(mode)) throw fail(`audience.mode must be one of ${ANNOUNCEMENT_AUDIENCES.join(', ')}`, 400);
  if (mode === 'all') return { mode, teams: [], employees: [] };
  if (mode === 'teams') {
    const teams = [...new Set((Array.isArray(a.teams) ? a.teams : []).map((t) => String(t)))];
    if (!teams.length) throw fail('Pick at least one team', 400);
    const bad = teams.find((t) => !STAFF_TEAM_VALUES.includes(t));
    if (bad) throw fail(`Unknown team "${bad.slice(0, 40)}"`, 400);
    return { mode, teams, employees: [] };
  }
  const ids = [...new Set((Array.isArray(a.employees) ? a.employees : []).map((e) => String(e)))];
  if (!ids.length) throw fail('Pick at least one person', 400);
  if (ids.length > MAX_PEOPLE) throw fail(`At most ${MAX_PEOPLE} people; use teams or everyone instead`, 400);
  if (!ids.every(isId)) throw fail('Invalid person id', 400);
  return { mode, teams: [], employees: ids.map(oid) };
}

async function assertPeopleExist(audience) {
  if (audience.mode !== 'people') return;
  const found = await repo.countEmployees({ _id: { $in: audience.employees }, status: { $in: LIVE_STATUSES } });
  if (found !== audience.employees.length) throw fail('Some of the chosen people were not found or have left', 400);
}

function readText(input, { partial }) {
  const out = {};
  if (!partial || input.title !== undefined) {
    const title = String(input.title ?? '').trim();
    if (!title) throw fail('Add a title', 400);
    if (title.length > TITLE_MAX) throw fail(`Title can be up to ${TITLE_MAX} characters`, 400);
    out.title = title;
  }
  if (!partial || input.body !== undefined) {
    const body = String(input.body ?? '').trim();
    if (!body) throw fail('Write the announcement text', 400);
    if (body.length > BODY_MAX) throw fail(`Text can be up to ${BODY_MAX} characters`, 400);
    out.body = body;
  }
  if (!partial || input.pinned !== undefined) out.pinned = asBool(input.pinned);
  return out;
}

/** Check + store an image/PDF in the private bucket. Returns the attachment subdoc. */
async function storeFile(file, id) {
  if (!file?.buffer?.length) return null;
  if (file.size > HR_DOCUMENT_MAX_BYTES) throw fail('That file is too big. Files can be up to 10 MB.', 400);
  const type = attachmentType(file.mimetype);
  if (!type || !HR_DOCUMENT_TYPES.includes(file.mimetype) || !type.verify(file.buffer)) {
    throw fail(`"${String(file.originalname || 'file').slice(0, 80)}" does not look like a real PDF or photo`, 400);
  }
  if (storageProvider() !== 'r2') throw fail('Private file storage is not set up here, so files can’t be attached.', 503);
  const basename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${type.ext}`;
  const stored = await putPrivateAsset({
    buffer: file.buffer, folder: announcementFolder(id), basename, contentType: file.mimetype,
  });
  return {
    storageKey: stored.publicId, fileName: safeName(file.originalname, type.ext), mimeType: file.mimetype, sizeBytes: file.buffer.length,
  };
}

const dropFile = (att) => (att?.storageKey
  ? deletePrivateAsset({ publicId: att.storageKey, provider: 'r2' }).catch((e) => warn(`orphan file ${att.storageKey}: ${e.message}`))
  : Promise.resolve());

// ── audience ─────────────────────────────────────────────────────────────────

/** Mongo filter: the EmployeeProfiles an announcement is aimed at (not exited). */
export function audienceFilter(audience) {
  const base = { status: { $in: LIVE_STATUSES } };
  if (audience.mode === 'teams') return { ...base, team: { $in: audience.teams } };
  if (audience.mode === 'people') return { ...base, _id: { $in: audience.employees } };
  return base;
}

/** Mongo filter: the published announcements `employee` may see. */
export function visibleFilter(employee) {
  const or = [{ 'audience.mode': 'all' }, { 'audience.mode': 'people', 'audience.employees': employee._id }];
  if (employee.team) or.push({ 'audience.mode': 'teams', 'audience.teams': employee.team });
  return { status: 'published', $or: or };
}

/** Pure twin of visibleFilter, for a single loaded post. */
export function isAimedAt(a, employee) {
  if (!a || a.status !== 'published' || !employee || employee.status === 'exited') return false;
  if (a.audience?.mode === 'all') return true;
  if (a.audience?.mode === 'teams') return !!employee.team && a.audience.teams.includes(employee.team);
  if (a.audience?.mode === 'people') return a.audience.employees.some((e) => String(e) === String(employee._id));
  return false;
}

// ── push fan-out ─────────────────────────────────────────────────────────────

async function enqueueFanOut(id) {
  try {
    await getNotificationsQueue().add(ANNOUNCEMENT_FANOUT_JOB, { id: String(id) }, { jobId: `hrannounce-${id}`, attempts: 3, backoff: { type: 'exponential', delay: 5000 } });
  } catch (err) {
    warn(`queue unavailable (${err.message}); fanning out inline`);
    setImmediate(() => { fanOutAnnouncement(id).catch((e) => warn(`inline fan-out failed: ${e.message}`)); });
  }
}

const preview = (body) => (body.length > 140 ? `${body.slice(0, 137)}…` : body);

/**
 * The queue job: one notification per person in the audience. Safe to run any
 * number of times — each person's key is unique, so they are pushed once.
 */
export async function fanOutAnnouncement(id) {
  if (!isId(id)) return { status: 'missing' };
  const a = await repo.findById(id);
  if (!a) return { status: 'missing' };
  if (a.status !== 'published') return { status: 'archived' };
  const counts = { queued: 0, duplicate: 0, other: 0 };
  const cursor = repo.audienceCursor(audienceFilter(a.audience));
  for await (const e of cursor) {
    // notifyEmployee never throws; 'error' rows are left for a job retry to pick up.
    const r = await notifyEmployee({
      employeeId: e._id,
      type: 'announcement',
      key: pushKey(a._id, e._id),
      title: `📢 ${a.title}`,
      body: preview(a.body),
      path: `/announcements/${a._id}`,
    });
    if (r.status === 'queued') counts.queued += 1;
    else if (r.status === 'duplicate') counts.duplicate += 1;
    else counts.other += 1;
  }
  if (counts.other) throw new Error(`announcement ${id}: ${counts.other} notification(s) not recorded; retrying`);
  return { status: 'done', ...counts };
}

// ── shapes ───────────────────────────────────────────────────────────────────

const shapeAttachment = (att) => (att ? { fileName: att.fileName, mimeType: att.mimeType, sizeBytes: att.sizeBytes } : null);

function shapeBase(a) {
  return {
    id: String(a._id),
    title: a.title,
    body: a.body,
    pinned: !!a.pinned,
    publishedAt: a.publishedAt,
    editedAt: a.editedAt || null,
    attachment: shapeAttachment(a.attachment),
  };
}

/** `names`: Map employeeId → { name, team } for audience 'people' (see withPeople). */
export function shapeForHr(a, names = new Map()) {
  return {
    ...shapeBase(a),
    status: a.status,
    archivedAt: a.archivedAt || null,
    audience: {
      mode: a.audience.mode,
      teams: a.audience.teams || [],
      employees: (a.audience.employees || []).map(String),
      people: (a.audience.employees || []).map((id) => ({ id: String(id), name: names.get(String(id))?.name || '(removed)', team: names.get(String(id))?.team || '' })),
    },
    createdBy: a.createdBy ? String(a.createdBy) : null,
  };
}

// ── HR side ──────────────────────────────────────────────────────────────────

async function namesFor(rows) {
  const ids = [...new Set(rows.flatMap((r) => (r.audience?.mode === 'people' ? r.audience.employees.map(String) : [])))];
  if (!ids.length) return new Map();
  const people = await repo.namesFor(ids.map(oid));
  return new Map(people.map((p) => [String(p._id), { name: p.name, team: p.team || '' }]));
}
const shapeWithPeople = async (a) => shapeForHr(a, await namesFor([a]));

async function loadAny(id) {
  if (!isId(id)) throw notFound();
  const a = await repo.findById(id);
  if (!a) throw notFound();
  return a;
}

export async function createAnnouncement(actor, input = {}, file = null, req = null) {
  const text = readText(input, { partial: false });
  const audience = readAudience(input.audience);
  await assertPeopleExist(audience);
  const _id = new mongoose.Types.ObjectId();
  const attachment = await storeFile(file, _id);
  const now = new Date();
  let row;
  try {
    row = await repo.create({
      _id, ...text, audience, attachment, status: 'published', publishedAt: now, createdBy: actor._id, pushQueuedAt: now,
    });
  } catch (err) {
    await dropFile(attachment);
    throw err;
  }
  await recordHrAudit({
    action: 'announcement.published', entity: 'HrAnnouncement', entityId: row._id, actor, req,
    changes: [{ field: 'title', from: null, to: row.title }, { field: 'audience', from: null, to: audience.mode }],
  }).catch((e) => warn(`audit failed: ${e.message}`));
  await enqueueFanOut(row._id);
  return shapeWithPeople(row.toObject());
}

/** Edit. Never pushes again — the fan-out ran once, at publish. */
export async function updateAnnouncement(actor, id, input = {}, file = null, req = null) {
  const prev = await loadAny(id);
  const set = readText(input, { partial: true });
  if (input.audience !== undefined) {
    set.audience = readAudience(input.audience);
    await assertPeopleExist(set.audience);
  }
  const removeFile = asBool(input.removeAttachment);
  const newFile = await storeFile(file, prev._id);
  if (newFile) set.attachment = newFile;
  else if (removeFile) set.attachment = null;
  if (!Object.keys(set).length) return shapeWithPeople(prev);

  const textChanged = (set.title !== undefined && set.title !== prev.title) || (set.body !== undefined && set.body !== prev.body);
  const update = { ...set, updatedBy: actor._id, ...(textChanged ? { editedAt: new Date() } : {}) };
  let row;
  try {
    row = await repo.update(prev._id, update);
  } catch (err) {
    if (newFile) await dropFile(newFile);
    throw err;
  }
  if (!row) {
    if (newFile) await dropFile(newFile);
    throw notFound();
  }
  if ((newFile || removeFile) && prev.attachment) await dropFile(prev.attachment);
  const changes = Object.keys(set).map((field) => ({
    field,
    from: field === 'attachment' ? prev.attachment?.fileName || null : field === 'audience' ? prev.audience.mode : prev[field],
    to: field === 'attachment' ? set.attachment?.fileName || null : field === 'audience' ? set.audience.mode : set[field],
  }));
  await recordHrAudit({ action: 'announcement.edited', entity: 'HrAnnouncement', entityId: row._id, actor, req, changes })
    .catch((e) => warn(`audit failed: ${e.message}`));
  return shapeWithPeople(row);
}

export async function setArchived(actor, id, archived, req = null) {
  const prev = await loadAny(id);
  const status = archived ? 'archived' : 'published';
  if (prev.status === status) return shapeWithPeople(prev);
  const row = await repo.update(prev._id, { status, archivedAt: archived ? new Date() : null, updatedBy: actor._id });
  await recordHrAudit({
    action: archived ? 'announcement.archived' : 'announcement.restored', entity: 'HrAnnouncement', entityId: row._id, actor, req,
    changes: [{ field: 'status', from: prev.status, to: status }],
  }).catch((e) => warn(`audit failed: ${e.message}`));
  return shapeWithPeople(row);
}

function encodeHrCursor(a) {
  return Buffer.from(`${new Date(a.publishedAt).toISOString()}|${a._id}`).toString('base64url');
}
function decodeHrCursor(raw) {
  if (raw == null || raw === '') return null;
  const [iso, id] = Buffer.from(String(raw), 'base64url').toString('utf8').split('|');
  const at = new Date(iso);
  if (!iso || Number.isNaN(at.getTime()) || !isId(id)) throw fail('Invalid cursor', 400);
  return { at, id: oid(id) };
}

/** HR list: newest first; `status` = published | archived | (all). Includes seen counts. */
export async function listForHr({ cursor, limit, status } = {}) {
  const size = pageSize(limit, 20);
  const after = decodeHrCursor(cursor);
  const filter = {};
  if (status === 'published' || status === 'archived') filter.status = status;
  if (after) filter.$or = [{ publishedAt: { $lt: after.at } }, { publishedAt: after.at, _id: { $lt: after.id } }];
  const rows = await repo.pageForHr(filter, size + 1);
  const page = rows.slice(0, size);
  const seen = page.length ? await repo.seenCounts(page.map((r) => r._id)) : [];
  const seenBy = new Map(seen.map((s) => [String(s._id), s.n]));
  const names = await namesFor(page);
  return {
    items: page.map((r) => ({ ...shapeForHr(r, names), seenCount: seenBy.get(String(r._id)) || 0 })),
    nextCursor: rows.length > size ? encodeHrCursor(page[page.length - 1]) : null,
  };
}

export async function getForHr(id) {
  return shapeWithPeople(await loadAny(id));
}

/**
 * Who in the CURRENT audience opened it. `notSeen` is bounded (NOT_SEEN_LIMIT,
 * A→Z); `notSeenTotal` is the true count.
 */
export async function seenReport(id) {
  const a = await loadAny(id);
  const people = await repo.audiencePeople(audienceFilter(a.audience));
  const seenRows = await repo.seenRowsFor(a._id, people.map((p) => p._id));
  const seenAt = new Map(seenRows.map((s) => [String(s.employee), s.seenAt]));
  const notSeen = people.filter((p) => !seenAt.has(String(p._id)));
  const person = (p) => ({ id: String(p._id), name: p.name, team: p.team || '', employeeCode: p.employeeCode });
  return {
    id: String(a._id),
    audienceCount: people.length,
    seenCount: people.length - notSeen.length,
    notSeenTotal: notSeen.length,
    notSeen: notSeen.slice(0, NOT_SEEN_LIMIT).map(person),
    seen: people.filter((p) => seenAt.has(String(p._id))).slice(0, NOT_SEEN_LIMIT)
      .map((p) => ({ ...person(p), seenAt: seenAt.get(String(p._id)) })),
  };
}

// ── staff side ───────────────────────────────────────────────────────────────

/** Cursor over the staff sort (pinned desc, publishedAt desc, _id desc). */
export function encodeStaffCursor(a) {
  return Buffer.from(`${a.pinned ? 1 : 0}|${new Date(a.publishedAt).toISOString()}|${a._id}`).toString('base64url');
}
export function decodeStaffCursor(raw) {
  if (raw == null || raw === '') return null;
  const [p, iso, id] = Buffer.from(String(raw), 'base64url').toString('utf8').split('|');
  const at = new Date(iso);
  if ((p !== '0' && p !== '1') || !iso || Number.isNaN(at.getTime()) || !isId(id)) throw fail('Invalid cursor', 400);
  return { pinned: p === '1', at, id: oid(id) };
}
function afterStaffCursor(c) {
  if (!c) return null;
  const sameP = { pinned: c.pinned };
  const rest = [
    { ...sameP, publishedAt: { $lt: c.at } },
    { ...sameP, publishedAt: c.at, _id: { $lt: c.id } },
  ];
  // pinned=true sorts first; after a pinned row, every unpinned row still follows.
  if (c.pinned) rest.push({ pinned: { $ne: true } });
  return { $or: rest };
}

async function seenSet(employee, ids) {
  if (!ids.length) return new Set();
  const rows = await repo.seenByEmployee(employee._id, ids);
  return new Set(rows.map((r) => String(r.announcement)));
}

export async function unreadForStaff(employee, now = Date.now()) {
  const since = new Date(now - UNREAD_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const recent = await repo.recentIds({ ...visibleFilter(employee), publishedAt: { $gte: since } }, UNREAD_SCAN_CAP);
  if (!recent.length) return 0;
  const seen = await repo.countSeenByEmployee(employee._id, recent.map((r) => r._id));
  return Math.max(recent.length - seen, 0);
}

export async function listForStaff(employee, { cursor, limit } = {}, now = Date.now()) {
  const size = pageSize(limit, 20);
  const after = afterStaffCursor(decodeStaffCursor(cursor));
  const base = visibleFilter(employee);
  const filter = after ? { $and: [base, after] } : base;
  const rows = await repo.pageForStaff(filter, size + 1);
  const page = rows.slice(0, size);
  const seen = await seenSet(employee, page.map((r) => r._id));
  return {
    items: page.map((r) => ({ ...shapeBase(r), seen: seen.has(String(r._id)) })),
    nextCursor: rows.length > size ? encodeStaffCursor(page[page.length - 1]) : null,
    unread: await unreadForStaff(employee, now),
  };
}

async function loadVisible(employee, id) {
  if (!isId(id)) throw notFound();
  const a = await repo.findById(id);
  if (!isAimedAt(a, employee)) throw notFound();
  return a;
}

export async function getForStaff(employee, id) {
  const a = await loadVisible(employee, id);
  const seen = await seenSet(employee, [a._id]);
  return { ...shapeBase(a), seen: seen.has(String(a._id)) };
}

/** Opening a post marks it seen. The second open keeps the first time. */
export async function markSeen(employee, id, now = new Date()) {
  const a = await loadVisible(employee, id);
  await repo.markSeen(a._id, employee._id, now).catch((err) => { if (err?.code !== 11000) throw err; });
  return { id: String(a._id), seen: true, unread: await unreadForStaff(employee, now.getTime()) };
}

async function presign(a) {
  if (!a.attachment) throw fail('This announcement has no file', 404);
  const url = await r2PrivateUrl({
    key: a.attachment.storageKey, ttlSeconds: HR_DOCUMENT_URL_TTL_SECONDS, downloadAs: a.attachment.fileName, contentType: a.attachment.mimeType,
  });
  if (!url) throw fail('This file can’t be opened right now', 503);
  return { url, expiresInSeconds: HR_DOCUMENT_URL_TTL_SECONDS, fileName: a.attachment.fileName, mimeType: a.attachment.mimeType };
}

export async function staffAttachmentUrl(employee, id) {
  return presign(await loadVisible(employee, id));
}

export async function hrAttachmentUrl(id) {
  return presign(await loadAny(id));
}
