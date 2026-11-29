/**
 * Notices from HR to staff (Autobacs Team app → Notices; web /hr/announcements).
 *
 *   HR/admin  create (idempotent on clientRequestId), pin/unpin, delete (soft),
 *             list with "read by X/Y", see who hasn't read one.
 *   Staff     a feed of the notices meant for them (pinned first, then a keyset
 *             feed), a "read" tick, a 5-minute link to the attachment.
 *
 * Audience is decided from the employee profile's team at READ time. A notice
 * the caller isn't in the audience of is a 404, the same as one that doesn't
 * exist. Attachments go only to the PRIVATE bucket and are opened through a
 * presigned link minted after that check.
 *
 * Push: once per notice per person. The fan-out is a queue job (jobId per
 * notice, so a double enqueue is one job) and each person's push is keyed
 * `announce:<notice>:<employee>` in HrNotification, so a retried fan-out sends
 * nobody a second push.
 */
import crypto from 'crypto';
import multer from 'multer';
import AppError from '../../utils/AppError.js';
import announcementRepository from '../../repositories/hr/announcementRepository.js';
import { STAFF_TEAM_VALUES, STAFF_TEAM_LABELS } from '../../config/staff.js';
import { storageProvider } from '../../config/storage.js';
import { putPrivateAsset, deletePrivateAsset } from '../storage/privateUploads.js';
import { r2PrivateUrl } from '../storage/privateAssetUrl.js';
import { attachmentType, safeName } from '../chatAttachmentService.js';
import { encodeCursor, decodeCursor, afterClause, sortSpec } from '../../utils/listQuery.js';
import { getNotificationsQueue } from '../../queue/queues.js';
import { notifyEmployee } from './notify/index.js';
import { recordHrAudit } from './audit.js';
import { fail, isDup, isId, pageSize } from './leave/common.js';

export const HR_ANNOUNCE_JOB = 'hr-announce-fanout';
export const ANNOUNCEMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ANNOUNCEMENT_FILE_TYPES = Object.freeze(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
export const ATTACHMENT_URL_TTL_SECONDS = 300;
export const MAX_PINNED = 5;
/** Who is "staff" for a notice: everyone with a current profile. */
export const AUDIENCE_STATUSES = Object.freeze(['onboarding', 'active', 'notice']);

const NEWEST = Object.freeze({ field: 'publishedAt', dir: -1, type: 'date' });
const CLIENT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const warn = (...a) => { if (process.env.NODE_ENV !== 'test') console.warn('[hr-announce]', ...a); };
const notFound = () => fail('Notice not found', 404);
const folder = () => 'hr/announcements';

// ── upload parsing ───────────────────────────────────────────────────────────

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: ANNOUNCEMENT_MAX_BYTES + 1, files: 1, fields: 10, fieldSize: 16 * 1024 },
  fileFilter: (req, file, cb) => {
    const raw = String(file.mimetype || '').toLowerCase();
    file.mimetype = raw === 'image/jpg' ? 'image/jpeg' : raw;
    if (!ANNOUNCEMENT_FILE_TYPES.includes(file.mimetype)) {
      return cb(new AppError('Attach a PDF or a photo (JPG, PNG, WebP).', 400, { expose: true }), false);
    }
    return cb(null, true);
  },
});

/** Optional single `file`; JSON bodies pass straight through. multer errors → 400. */
export function parseAnnouncementUpload(req, res, next) {
  if (!req.is('multipart/form-data')) return next();
  return upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? `That file is too big. Attachments can be up to ${ANNOUNCEMENT_MAX_BYTES / (1024 * 1024)} MB.`
        : 'That upload could not be read. Send one file on the "file" field.';
      return res.status(400).json({ success: false, message });
    }
    return next(err);
  });
}

// ── audience ─────────────────────────────────────────────────────────────────

/** Mongo clause: notices meant for someone on `team` (pure). */
export function audienceClause(team) {
  const or = [{ 'audience.all': true }];
  if (team) or.push({ 'audience.teams': team });
  return { $or: or };
}

/** Is a profile on this team in this notice's audience? (pure) */
export function inAudience(post, team) {
  if (!post) return false;
  if (post.audience?.all !== false) return true;
  return !!team && (post.audience?.teams || []).includes(team);
}

/** Parse + validate the audience from JSON or multipart fields (pure). */
export function parseAudience(input = {}) {
  const mode = input.audience === 'teams' || input.audience?.all === false ? 'teams' : 'all';
  if (mode === 'all') return { all: true, teams: [] };
  let teams = input.teams ?? input.audience?.teams ?? [];
  if (typeof teams === 'string') teams = teams.split(',');
  if (!Array.isArray(teams)) throw fail('Teams must be a list', 400);
  const clean = [...new Set(teams.map((t) => String(t).trim()).filter(Boolean))];
  if (!clean.length) throw fail('Pick at least one team, or send it to everyone', 400);
  const bad = clean.find((t) => !STAFF_TEAM_VALUES.includes(t));
  if (bad) throw fail(`Unknown team: ${bad.slice(0, 40)}`, 400);
  return { all: false, teams: clean };
}

const truthy = (v) => v === true || v === 'true' || v === '1' || v === 'on';

// ── shapes ───────────────────────────────────────────────────────────────────

const shapeAttachment = (a) => (a ? {
  kind: a.kind, fileName: a.fileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes,
} : null);

export function shapeAnnouncement(p, extra = {}) {
  return {
    id: String(p._id),
    title: p.title,
    body: p.body,
    attachment: shapeAttachment(p.attachment),
    audience: {
      all: p.audience?.all !== false,
      teams: p.audience?.all === false ? (p.audience?.teams || []) : [],
      label: p.audience?.all === false
        ? (p.audience?.teams || []).map((t) => STAFF_TEAM_LABELS[t] || t).join(', ')
        : 'Everyone',
    },
    pinned: !!p.pinned,
    publishedAt: p.publishedAt,
    createdByName: p.createdByName || '',
    ...extra,
  };
}

// ── HR: create / pin / delete / list / reads ─────────────────────────────────

async function enqueueFanOut(id) {
  try {
    await getNotificationsQueue().add(HR_ANNOUNCE_JOB, { id: String(id) }, { jobId: `hrannounce-${id}` });
  } catch (err) {
    warn(`queue unavailable (${err.message}); fanning out inline`);
    setImmediate(() => { fanOutAnnouncement(id).catch((e) => warn(`inline fan-out failed: ${e.message}`)); });
  }
}

/**
 * Post a notice. A replay of the same clientRequestId by the same author
 * returns the first notice (`replay: true`) and stores/sends nothing new.
 */
export async function createAnnouncement(actor, input = {}, file = null, req = null) {
  const clientRequestId = String(input.clientRequestId || '').trim();
  if (!CLIENT_ID_RE.test(clientRequestId)) throw fail('clientRequestId is required (8–64 letters, digits, - or _)', 400);
  const existing = await announcementRepository.findByClientRequest(actor._id, clientRequestId);
  if (existing) return { announcement: shapeAnnouncement(existing), replay: true };

  const title = String(input.title ?? '').trim();
  const body = String(input.body ?? '').trim();
  if (!title) throw fail('Give the notice a title', 400);
  if (title.length > 120) throw fail('Title can be up to 120 characters', 400);
  if (!body) throw fail('Write the notice text', 400);
  if (body.length > 4000) throw fail('Notice text can be up to 4000 characters', 400);
  const audience = parseAudience(input);
  const pinned = truthy(input.pinned);
  if (pinned && await announcementRepository.countPinned() >= MAX_PINNED) {
    throw fail(`At most ${MAX_PINNED} notices can be pinned. Unpin one first.`, 409);
  }

  let attachment = null;
  let stored = null;
  if (file?.buffer?.length) {
    const type = attachmentType(file.mimetype);
    if (!type || !ANNOUNCEMENT_FILE_TYPES.includes(file.mimetype) || !type.verify(file.buffer)) {
      throw fail(`"${String(file.originalname || 'file').slice(0, 80)}" does not look like a real PDF or photo`, 400);
    }
    if (file.buffer.length > ANNOUNCEMENT_MAX_BYTES) throw fail('That file is too big. Attachments can be up to 10 MB.', 400);
    if (storageProvider() !== 'r2') throw fail('Private file storage is not set up here, so attachments can’t be added.', 503);
    const basename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${type.ext}`;
    stored = await putPrivateAsset({ buffer: file.buffer, folder: folder(), basename, contentType: file.mimetype });
    attachment = {
      kind: file.mimetype === 'application/pdf' ? 'pdf' : 'image',
      storageKey: stored.publicId,
      fileName: safeName(file.originalname, type.ext),
      mimeType: file.mimetype,
      sizeBytes: file.buffer.length,
    };
  }

  let row;
  try {
    row = await announcementRepository.create({
      title, body, attachment, audience, pinned,
      publishedAt: new Date(),
      createdBy: actor._id,
      createdByName: String(actor.name || '').slice(0, 120),
      clientRequestId,
    });
  } catch (err) {
    if (stored) await deletePrivateAsset({ publicId: stored.publicId, provider: 'r2' }).catch(() => {});
    if (isDup(err)) {
      // Two identical submits raced: the other one won. Return it.
      const first = await announcementRepository.findByClientRequest(actor._id, clientRequestId);
      if (first) return { announcement: shapeAnnouncement(first), replay: true };
    }
    throw err;
  }
  await recordHrAudit({
    action: 'announcement.posted', entity: 'HrAnnouncement', entityId: row._id, actor, req,
    changes: [{ field: 'notice', from: null, to: `${title} → ${shapeAnnouncement(row).audience.label}` }],
  }).catch((e) => warn(`audit failed: ${e.message}`));
  await enqueueFanOut(row._id);
  return { announcement: shapeAnnouncement(row), replay: false };
}

export async function setPinned(actor, id, pinned, req = null) {
  if (!isId(id)) throw notFound();
  const want = pinned === true;
  const current = await announcementRepository.findLive(id);
  if (!current) throw notFound();
  if (want && !current.pinned && await announcementRepository.countPinned() >= MAX_PINNED) {
    throw fail(`At most ${MAX_PINNED} notices can be pinned. Unpin one first.`, 409);
  }
  const row = await announcementRepository.setPinned(id, want);
  if (!row) throw notFound();
  if (current.pinned !== want) {
    await recordHrAudit({
      action: want ? 'announcement.pinned' : 'announcement.unpinned', entity: 'HrAnnouncement', entityId: row._id, actor, req,
    }).catch((e) => warn(`audit failed: ${e.message}`));
  }
  return shapeAnnouncement(row);
}

export async function deleteAnnouncement(actor, id, req = null) {
  if (!isId(id)) throw notFound();
  const row = await announcementRepository.softDelete(id, actor._id);
  if (!row) throw notFound();
  await recordHrAudit({
    action: 'announcement.deleted', entity: 'HrAnnouncement', entityId: row._id, actor, req,
    changes: [{ field: 'notice', from: row.title, to: null }],
  }).catch((e) => warn(`audit failed: ${e.message}`));
  return { id: String(row._id), deletedAt: row.deletedAt };
}

/** Current people who can see `post`, from a preloaded list (pure). */
const audienceOf = (post, people) => people.filter((p) => inAudience(post, p.team));

/** HR list: newest first (pinned rows are not split out here), with read X / Y. */
export async function listForHr({ cursor, limit } = {}) {
  const lim = pageSize(limit, 20);
  const base = { deletedAt: null };
  const after = afterClause(NEWEST, cursor ? decodeCursor('hr-notices', NEWEST, cursor) : null);
  const rows = await announcementRepository.page(after ? { $and: [base, after] } : base, { sort: sortSpec(NEWEST), limit: lim + 1 });
  const hasMore = rows.length > lim;
  const items = hasMore ? rows.slice(0, lim) : rows;

  const people = await announcementRepository.currentPeople(AUDIENCE_STATUSES, 'team');
  const reads = items.length ? await announcementRepository.readsOf(items.map((r) => r._id)) : [];
  const readersBy = new Map();
  for (const r of reads) {
    const k = String(r.announcement);
    if (!readersBy.has(k)) readersBy.set(k, new Set());
    readersBy.get(k).add(String(r.employee));
  }
  return {
    items: items.map((p) => {
      const audience = audienceOf(p, people);
      const readers = readersBy.get(String(p._id)) || new Set();
      return shapeAnnouncement(p, {
        audienceCount: audience.length,
        readCount: audience.filter((e) => readers.has(String(e._id))).length,
      });
    }),
    nextCursor: hasMore ? encodeCursor('hr-notices', NEWEST, items[items.length - 1]) : null,
  };
}

/** Who has / hasn't read one notice — the current audience, A→Z. */
export async function readsForHr(id) {
  if (!isId(id)) throw notFound();
  const post = await announcementRepository.findLive(id);
  if (!post) throw notFound();
  const people = audienceOf(post, await announcementRepository.currentPeople(AUDIENCE_STATUSES, 'name team designation'));
  const readAt = new Map((await announcementRepository.readsOf([post._id])).map((r) => [String(r.employee), r.readAt]));
  const person = (p) => ({
    id: String(p._id), name: p.name, team: p.team || '', teamLabel: STAFF_TEAM_LABELS[p.team] || '', designation: p.designation || '',
  });
  const read = people.filter((p) => readAt.has(String(p._id)))
    .map((p) => ({ ...person(p), readAt: readAt.get(String(p._id)) }))
    .sort((a, b) => new Date(b.readAt) - new Date(a.readAt));
  const notRead = people.filter((p) => !readAt.has(String(p._id))).map(person);
  return {
    announcement: shapeAnnouncement(post), audienceCount: people.length, readCount: read.length, read, notRead,
  };
}

// ── staff: feed / read / attachment ──────────────────────────────────────────

const assertCurrent = (employee) => {
  if (!employee || !AUDIENCE_STATUSES.includes(employee.status)) throw notFound();
};

/** A live notice this employee may see, else 404. */
async function loadVisible(employee, id) {
  assertCurrent(employee);
  if (!isId(id)) throw notFound();
  const post = await announcementRepository.findLive(id);
  if (!post || !inAudience(post, employee.team)) throw notFound();
  return post;
}

async function withReads(employee, rows) {
  if (!rows.length) return [];
  const reads = new Map((await announcementRepository.readsBy(employee._id, rows.map((r) => r._id)))
    .map((r) => [String(r.announcement), r.readAt]));
  return rows.map((p) => shapeAnnouncement(p, { read: reads.has(String(p._id)), readAt: reads.get(String(p._id)) || null }));
}

/**
 * The staff feed. First page: `pinned` (≤ MAX_PINNED, newest first) + the
 * newest unpinned notices; later pages (cursor): unpinned only.
 */
export async function feedFor(employee, { cursor, limit } = {}) {
  assertCurrent(employee);
  const lim = pageSize(limit, 20);
  const visible = { deletedAt: null, ...audienceClause(employee.team) };
  const after = afterClause(NEWEST, cursor ? decodeCursor('notices', NEWEST, cursor) : null);
  const base = { ...visible, pinned: false };
  const rows = await announcementRepository.page(after ? { $and: [base, after] } : base, { sort: sortSpec(NEWEST), limit: lim + 1 });
  const hasMore = rows.length > lim;
  const items = hasMore ? rows.slice(0, lim) : rows;
  const pinned = cursor ? [] : await announcementRepository.page({ ...visible, pinned: true }, { sort: sortSpec(NEWEST), limit: MAX_PINNED });
  return {
    pinned: await withReads(employee, pinned),
    items: await withReads(employee, items),
    nextCursor: hasMore ? encodeCursor('notices', NEWEST, items[items.length - 1]) : null,
  };
}

/** Unread count over the last 60 days + the newest notice (home screen card). */
export async function summaryFor(employee, now = new Date()) {
  assertCurrent(employee);
  const since = new Date(now.getTime() - 60 * 86_400_000);
  const rows = await announcementRepository.page(
    { deletedAt: null, ...audienceClause(employee.team), publishedAt: { $gte: since } },
    { sort: sortSpec(NEWEST), limit: 50 },
  );
  const shaped = await withReads(employee, rows);
  const latest = shaped[0] || null;
  return {
    unread: shaped.filter((p) => !p.read).length,
    latest: latest ? { id: latest.id, title: latest.title, publishedAt: latest.publishedAt, read: latest.read } : null,
  };
}

/** The "read" tick. Idempotent: a repeat (or two phones at once) changes nothing. */
export async function markRead(employee, id, now = new Date()) {
  const post = await loadVisible(employee, id);
  try {
    const row = await announcementRepository.createRead(post._id, employee._id, now);
    return { read: true, readAt: row.readAt, first: true };
  } catch (err) {
    if (!isDup(err)) throw err;
    const [existing] = await announcementRepository.readsBy(employee._id, [post._id]);
    return { read: true, readAt: existing?.readAt || now, first: false };
  }
}

async function attachmentLink(post) {
  if (!post.attachment) throw fail('This notice has no attachment', 404);
  const url = await r2PrivateUrl({
    key: post.attachment.storageKey,
    ttlSeconds: ATTACHMENT_URL_TTL_SECONDS,
    downloadAs: post.attachment.fileName,
    contentType: post.attachment.mimeType,
  });
  if (!url) throw fail('This attachment can’t be opened right now', 503);
  return {
    url, expiresInSeconds: ATTACHMENT_URL_TTL_SECONDS, fileName: post.attachment.fileName, mimeType: post.attachment.mimeType,
  };
}

export async function attachmentForEmployee(employee, id) {
  return attachmentLink(await loadVisible(employee, id));
}

export async function attachmentForHr(id) {
  if (!isId(id)) throw notFound();
  const post = await announcementRepository.findLive(id);
  if (!post) throw notFound();
  return attachmentLink(post);
}

// ── push fan-out (queue job) ─────────────────────────────────────────────────

const preview = (s, n = 140) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * One push per person in the audience who has an app login. Safe to run any
 * number of times: notifyEmployee's unique key makes every repeat a 'duplicate'.
 */
export async function fanOutAnnouncement(id) {
  const post = await announcementRepository.findLive(id);
  if (!post) return { status: 'gone', queued: 0, duplicate: 0 };
  const people = audienceOf(post, await announcementRepository.currentPeople(AUDIENCE_STATUSES, 'team user'))
    .filter((p) => p.user);
  let queued = 0;
  let duplicate = 0;
  let failed = 0;
  for (const p of people) {
    const r = await notifyEmployee({
      employeeId: p._id,
      type: 'announcement',
      key: `announce:${post._id}:${p._id}`,
      title: preview(post.title, 120),
      body: preview(post.body) || 'Open the app to read it.',
      path: '/announcements',
    });
    if (r.status === 'queued') queued += 1;
    else if (r.status === 'duplicate') duplicate += 1;
    else if (r.status === 'error') failed += 1;
  }
  // A failed row was never written, so a BullMQ retry will try just those again.
  if (failed) throw new Error(`announcement ${id}: ${failed} push(es) could not be recorded`);
  return { status: 'done', people: people.length, queued, duplicate };
}
