/**
 * Updates on a staff project (models/StaffProjectUpdate.js): what happened on
 * the job, in words, photos and videos, newest first.
 *
 * ── Who does what ───────────────────────────────────────────────────────────
 *   read      anyone who sees the project (services/staffProjectService.js)
 *   post      anyone who sees it, while it is not archived
 *   edit,     the person who posted it, or someone who runs the project: its
 *   delete    owner, a head of one of its teams, or the admin
 *   files     read through GET /staff/tasks/projects/:id/files/:name, which
 *             checks the reader sees the project AND the update is still live
 *
 * Files go browser → private bucket (services/directFileUpload.js), because
 * the website's proxy refuses a request body over ~4.5 MB: the browser asks
 * POST …/updates/uploads for one presigned PUT per file, uploads, then posts
 * only the keys. The older multipart post still works for small files. Either
 * way: allowlisted types, bytes that match, 10 MB a photo or document, 25 MB a
 * video, stored only under `projects/<projectId>/`. A video is played from a
 * short-lived private link, not streamed through the API.
 *
 * An edit keeps what the update said before (model `history`), shows as
 * "edited", and goes to the audit log; it must name the `rev` it started from.
 *
 * Posting is idempotent on the browser's `clientId`, so a double-tap or a
 * retried request saves one update and stores its files once.
 */
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import staffProjectUpdateRepository from '../repositories/staffProjectUpdateRepository.js';
import { loadVisibleProject, canManageProject } from './staffProjectService.js';
import {
  storeFilesIn, discardTaskFiles, removeTaskFile, readFileIn, isTaskFileName, isVideoFileName, privateVideoLink,
  basenameOf, COMMENT_FILES_MAX,
} from './taskFileService.js';
import { cleanRichText, richTextLength, richTextToPlain, RICH_TEXT_MARKUP_FACTOR } from '../utils/richText.js';
import { STAFF_LONG_TEXT_MAX, longTextTooLong } from '../config/staffTextLimits.js';
import {
  directUploadTargets, claimDirectUploads, directCapFor, tooBigMessage,
} from './directFileUpload.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => String(v?._id ?? v ?? '');
const same = (a, b) => !!a && !!b && idOf(a) === idOf(b);
const isAdmin = (u) => u?.role === 'admin';
const isHead = (u) => u?.role === 'staff' && u.staff?.active === true && u.staff.isHead === true;
const headOfProjectTeam = (u, p) => isHead(u) && (p.teams || []).includes(u.staff.team);

export const PROJECT_UPDATE_PAGE_SIZE = 20;
/** Files on one update — the same as a task comment. */
export const PROJECT_UPDATE_FILES_MAX = COMMENT_FILES_MAX;

export const projectFolder = (projectId) => `projects/${idOf(projectId)}`;
export const projectFileUrl = (projectId, basename) =>
  `/api/v1/staff/tasks/projects/${idOf(projectId)}/files/${encodeURIComponent(basename)}`;

// ── Input ───────────────────────────────────────────────────────────────────

/** Formatted or plain text, cleaned to the allow-list; the cap counts words, not markup. */
export function cleanUpdateText(raw) {
  const s = String(raw ?? '');
  const tooLong = longTextTooLong('This update');
  // An absurd payload is refused before anything parses it.
  if (s.length > STAFF_LONG_TEXT_MAX * RICH_TEXT_MARKUP_FACTOR) throw fail(tooLong, 400);
  const text = cleanRichText(s);
  if (richTextLength(text) > STAFF_LONG_TEXT_MAX) throw fail(tooLong, 400);
  return text;
}

const cleanClientId = (raw) => (typeof raw === 'string' && /^[\w-]{8,64}$/.test(raw) ? raw : undefined);

// ── Output ──────────────────────────────────────────────────────────────────

/** Runs the project: the admin, its owner, or a head of one of its teams. */
const runsProject = (viewer, project) => isAdmin(viewer) || canManageProject(viewer, project) || headOfProjectTeam(viewer, project);
/** Edit and delete: the poster, or someone who runs the project. */
const canChange = (viewer, project, u) => same(u.by, viewer?._id) || runsProject(viewer, project);
const fileNames = (u) => (u.attachments || []).map((f) => f.name);

/** One update as `viewer` sees it. A deleted one keeps its place with nothing in it. */
export function shapeUpdate(u, viewer, project) {
  const deleted = !!u.deletedAt;
  return {
    id: idOf(u._id),
    by: u.byName || '',
    byId: idOf(u.by),
    mine: same(u.by, viewer?._id),
    at: u.createdAt || null,
    deleted,
    text: deleted ? '' : u.text || '',
    files: deleted ? [] : (u.attachments || []).map((f) => ({
      url: projectFileUrl(project._id, basenameOf(f.publicId)),
      fileName: basenameOf(f.publicId),
      name: f.name, mime: f.mime, size: f.size || 0, kind: f.kind,
    })),
    rev: u.rev || 0,
    edited: !deleted && !!u.editedAt,
    editedAt: deleted ? null : u.editedAt || null,
    editedBy: deleted ? '' : u.editedByName || '',
    canEdit: !deleted && !project.archivedAt && canChange(viewer, project, u),
    canDelete: !deleted && !project.archivedAt && canChange(viewer, project, u),
  };
}

// ── Read ────────────────────────────────────────────────────────────────────

export const UPDATE_SEARCH_MAX = 100;
const escapeRegex = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const startOfDayIST = (ymd) => new Date(`${ymd}T00:00:00.000+05:30`);
const endOfDayIST = (ymd) => new Date(`${ymd}T23:59:59.999+05:30`);

/**
 * The toolbar's choices as a query. Any filter hides deleted updates (a
 * placeholder only makes sense in the full timeline).
 */
export function updateFilter(actor, { q, author, media, from, to } = {}) {
  const and = [];
  const text = String(q ?? '').trim();
  if (text) {
    if (text.length > UPDATE_SEARCH_MAX) throw fail(`Search for at most ${UPDATE_SEARCH_MAX} characters.`, 400);
    const re = new RegExp(escapeRegex(text), 'i');
    // Older updates have no `plain` copy: search their formatted text instead.
    and.push({ $or: [{ plain: re }, { plain: { $exists: false }, text: re }] });
  }
  if (author) {
    const who = author === 'me' ? idOf(actor?._id) : String(author);
    if (!mongoose.isValidObjectId(who)) throw fail('Invalid author.', 400);
    and.push({ by: new mongoose.Types.ObjectId(who) });
  }
  if (media === '1' || media === 'true' || media === true) and.push({ 'attachments.0': { $exists: true } });
  if (from || to) {
    if ((from && !YMD.test(from)) || (to && !YMD.test(to))) throw fail('Pick dates as YYYY-MM-DD.', 400);
    if (from && to && from > to) throw fail('The start date is after the end date.', 400);
    and.push({ createdAt: { ...(from ? { $gte: startOfDayIST(from) } : {}), ...(to ? { $lte: endOfDayIST(to) } : {}) } });
  }
  if (!and.length) return {};
  return { deletedAt: null, $and: and };
}

/**
 * A page of updates. Newest first unless `sort=oldest`; `cursor` (or the older
 * `before`) is the last id of the previous page. Keyset only — never skip.
 */
export async function listProjectUpdates(actor, projectId, query = {}) {
  const p = await loadVisibleProject(actor, projectId);
  const cursor = query.cursor || query.before || null;
  if (cursor && !mongoose.isValidObjectId(cursor)) throw fail('Invalid page cursor.', 400);
  const oldestFirst = query.sort === 'oldest';
  const filter = updateFilter(actor, query);
  const rows = await staffProjectUpdateRepository.page(p._id, {
    cursor, oldestFirst, filter, limit: PROJECT_UPDATE_PAGE_SIZE + 1,
  });
  const more = rows.length > PROJECT_UPDATE_PAGE_SIZE;
  const page = more ? rows.slice(0, PROJECT_UPDATE_PAGE_SIZE) : rows;
  const next = more ? idOf(page[page.length - 1]._id) : null;
  return {
    updates: page.map((u) => shapeUpdate(u, actor, p)),
    nextCursor: next,
    // Older clients page with `before` (newest first only).
    nextBefore: oldestFirst ? null : next,
  };
}

/** Who has posted on the project, for the toolbar's "by" filter. */
export async function listUpdateAuthors(actor, projectId) {
  const p = await loadVisibleProject(actor, projectId);
  const rows = await staffProjectUpdateRepository.authors(p._id);
  return { authors: rows.map((r) => ({ id: idOf(r._id), name: r.name || 'Someone', count: r.count, me: same(r._id, actor?._id) })) };
}

/** An update's earlier versions, for the person who can change it. Newest first. */
export async function updateHistory(actor, projectId, updateId) {
  const p = await loadVisibleProject(actor, projectId);
  const u = await findUpdate(p, updateId);
  if (!canChange(actor, p, u)) throw fail('Only the person who posted this update or someone who runs the project can see its earlier versions.', 403);
  const doc = await staffProjectUpdateRepository.history(u._id);
  return {
    history: (doc?.history || []).slice().reverse().map((h) => ({
      at: h.at, by: h.byName || '', text: h.text || '', files: h.files || [],
    })),
  };
}

async function findUpdate(p, updateId) {
  if (!mongoose.isValidObjectId(updateId)) throw fail('Update not found.', 404);
  const u = await staffProjectUpdateRepository.findInProject(p._id, updateId);
  if (!u) throw fail('Update not found.', 404);
  return u;
}

/**
 * A file on one of the project's live updates, for someone who sees the
 * project: `{ buffer, mime, inline, name }`, or `{ redirect }` for a video.
 * A file whose update was deleted is 404.
 */
export async function readProjectFile(actor, projectId, name, { download = false } = {}) {
  const p = await loadVisibleProject(actor, projectId);
  if (!isTaskFileName(name)) throw fail('File not found.', 404);
  const folder = projectFolder(p._id);
  const publicId = `${folder}/${name}`;
  const own = await staffProjectUpdateRepository.liveFile(p._id, publicId);
  if (!own) throw fail('File not found.', 404);
  if (isVideoFileName(name)) {
    return { redirect: await privateVideoLink(folder, name, { downloadAs: download ? own.name : undefined }) };
  }
  const file = await readFileIn(folder, name);
  return { ...file, name: own.name || null };
}

// ── Write ───────────────────────────────────────────────────────────────────

const assertOpen = (p) => { if (p.archivedAt) throw fail('This project is archived. Restore it first.', 409); };

/** Project updates hold videos up to 25 MB, photos and documents up to 10 MB — on either upload path. */
function assertUploadSizes(files) {
  for (const f of files || []) {
    const kind = String(f.mimetype || '').startsWith('video/') ? 'video' : 'file';
    const cap = directCapFor(kind);
    if (f.size > cap) throw fail(tooBigMessage(f.originalname, f.size, kind, cap), 400);
  }
}

/** Presigned PUTs for files about to go on an update (the browser uploads, then posts the keys). */
export async function projectUploadTargets(actor, projectId, { files } = {}) {
  const p = await loadVisibleProject(actor, projectId);
  assertOpen(p);
  return { uploads: await directUploadTargets(projectFolder(p._id), files, { maxFiles: PROJECT_UPDATE_FILES_MAX }) };
}

/** Check uploaded keys for this project and turn them into refs; never someone else's file. */
const claimFor = (p, keys) => claimDirectUploads(projectFolder(p._id), keys, {
  taken: (list) => staffProjectUpdateRepository.anyFileIn(p._id, list),
});

/**
 * Post an update: words, files, or both. Files are stored first and removed
 * again if the update is not saved, so nothing is left in storage unreferenced.
 * @returns {Promise<{ update: object, duplicate: boolean }>}
 */
export async function addProjectUpdate(actor, projectId, { text, clientId: rawClientId, files = [], uploads = [] } = {}) {
  const p = await loadVisibleProject(actor, projectId);
  assertOpen(p);
  const clientId = cleanClientId(rawClientId);
  if (clientId) {
    const seen = await staffProjectUpdateRepository.findByClientId(actor._id, clientId);
    if (seen) return { update: shapeUpdate(seen, actor, p), duplicate: true };
  }
  const keys = Array.isArray(uploads) ? uploads : [];
  const body = cleanUpdateText(text);
  if (!body && !files.length && !keys.length) throw fail('Write an update or add a photo or video first.', 400);
  if (files.length + keys.length > PROJECT_UPDATE_FILES_MAX) throw fail(`Attach at most ${PROJECT_UPDATE_FILES_MAX} files to one update.`, 400);
  assertUploadSizes(files);

  const claimed = await claimFor(p, keys);
  let stored;
  try {
    stored = [...claimed, ...await storeFilesIn(files, projectFolder(p._id))];
  } catch (err) {
    await discardTaskFiles(claimed);
    throw err;
  }
  const at = new Date();
  const refs = stored.map((f) => ({ ...f, by: actor._id, byName: actor.name || '', at }));
  let u;
  try {
    u = await staffProjectUpdateRepository.create({
      project: p._id, by: actor._id, byName: actor.name || '', text: body, plain: richTextToPlain(body), clientId,
      ...(refs.length ? { attachments: refs } : {}),
    });
  } catch (err) {
    // Two requests with the same clientId raced: the other one saved it.
    if (err?.code === 11000 && clientId) {
      const seen = await staffProjectUpdateRepository.findByClientId(actor._id, clientId);
      if (seen) {
        // Keep whatever the saved one holds (a retry sends the same keys).
        const kept = new Set((seen.attachments || []).map((f) => f.publicId));
        await discardTaskFiles(stored.filter((f) => !kept.has(f.publicId)));
        return { update: shapeUpdate(seen, actor, p), duplicate: true };
      }
    }
    await discardTaskFiles(stored);
    throw err;
  }
  return { update: shapeUpdate(u, actor, p), duplicate: false };
}

/**
 * Edit an update: its words, which files stay (`keep`, by stored file name),
 * and new files (`uploads`, keys from projectUploadTargets). The poster or
 * someone who runs the project. `rev` must be the one the editor started from.
 * Files taken off are removed from storage once the edit is saved.
 */
export async function editProjectUpdate(actor, projectId, updateId, { text, keep, uploads, rev } = {}, req = null) {
  const p = await loadVisibleProject(actor, projectId);
  const u = await findUpdate(p, updateId);
  if (u.deletedAt) throw fail('This update was deleted.', 409);
  assertOpen(p);
  if (!canChange(actor, p, u)) {
    throw fail('Only the person who posted this update or someone who runs the project can edit it.', 403);
  }
  const current = u.rev || 0;
  if (!Number.isInteger(rev) || rev !== current) throw fail('Someone changed this update just now. Reload to see it, then edit again.', 409);

  const body = cleanUpdateText(text);
  const keepNames = new Set(Array.isArray(keep) ? keep.map(String) : (u.attachments || []).map((f) => basenameOf(f.publicId)));
  const kept = (u.attachments || []).filter((f) => keepNames.has(basenameOf(f.publicId)));
  const removed = (u.attachments || []).filter((f) => !keepNames.has(basenameOf(f.publicId)));
  const keys = Array.isArray(uploads) ? uploads : [];
  if (kept.length + keys.length > PROJECT_UPDATE_FILES_MAX) throw fail(`Attach at most ${PROJECT_UPDATE_FILES_MAX} files to one update.`, 400);
  if (!body && !kept.length && !keys.length) throw fail('An update needs words or a photo or video. To remove it, delete it.', 400);
  if (body === (u.text || '') && !removed.length && !keys.length) return shapeUpdate(u, actor, p);

  const claimed = await claimFor(p, keys);
  const at = new Date();
  const added = claimed.map((f) => ({ ...f, by: actor._id, byName: actor.name || '', at }));
  const attachments = [...kept, ...added];
  const done = await staffProjectUpdateRepository.edit(u._id, current, {
    set: {
      text: body, plain: richTextToPlain(body),
      ...(attachments.length ? { attachments } : {}),
      editedAt: at, editedBy: actor._id, editedByName: actor.name || '',
    },
    unset: attachments.length ? null : { attachments: 1 },
    before: { at, by: actor._id, byName: actor.name || '', text: u.text || '', files: fileNames(u) },
  });
  if (!done) {
    await discardTaskFiles(claimed);
    throw fail('Someone changed this update just now. Reload to see it, then edit again.', 409);
  }
  await Promise.all(removed.map(removeTaskFile));
  if (req) {
    auditLogger.logAction(req, 'UPDATE', 'StaffProjectUpdate', u._id, {
      project: idOf(p._id), textChanged: body !== (u.text || ''), filesAdded: added.length, filesRemoved: removed.length, rev: current + 1,
    });
  }
  return shapeUpdate(done, actor, p);
}

/**
 * Delete an update: its words stay in the record (never shown), its files are
 * removed from storage. Already deleted is the same result, not an error.
 */
export async function deleteProjectUpdate(actor, projectId, updateId, req = null) {
  const p = await loadVisibleProject(actor, projectId);
  const u = await findUpdate(p, updateId);
  if (u.deletedAt) return shapeUpdate(u, actor, p);
  assertOpen(p);
  if (!canChange(actor, p, u)) {
    throw fail('Only the person who posted this update or someone who runs the project can delete it.', 403);
  }
  // Conditional on still being live, so two deletes at once remove the files once.
  const done = await staffProjectUpdateRepository.softDelete(u._id, actor._id);
  if (done) {
    await Promise.all((u.attachments || []).map(removeTaskFile));
    if (req) auditLogger.logAction(req, 'DELETE', 'StaffProjectUpdate', u._id, { project: idOf(p._id), files: (u.attachments || []).length });
  }
  return shapeUpdate(done || { ...u, deletedAt: new Date() }, actor, p);
}
