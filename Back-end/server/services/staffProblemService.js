/**
 * Problems staff ran into at work, what they tried and how they solved it
 * (models/StaffProblem.js) — "Problems" in the panel.
 *
 * ── Who sees what ───────────────────────────────────────────────────────────
 *   author        their own problems, at every status
 *   team head     their team's problems, at every status (to help early)
 *   every staff   any RESOLVED problem, with its "how I solved it" note
 *   admin         everything
 * Someone who may not see a problem gets 404 for it, never 403 — an open
 * problem's existence is as private as its words.
 *
 * ── Who changes what ────────────────────────────────────────────────────────
 *   The author or the admin: edit, add attempts, add/remove files, resolve,
 *   reopen. A head or a colleague who can SEE a problem gets 403 on a change.
 *
 * Status moves only through these calls: the first attempt moves open →
 * trying; resolve needs the lesson; reopen goes back to trying (or open when
 * nothing was tried yet) and the problem is private again. Every change is a
 * conditional update, so two at once cannot leave a half-applied state.
 *
 * Files use the task-file checks (services/taskFileService.js) and live only in
 * the private bucket under `problems/<id>/`, read back through the
 * access-checked route.
 */
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import staffProblemRepository from '../repositories/staffProblemRepository.js';
import { STAFF_PROBLEM_OUTCOMES, STAFF_PROBLEM_STATUSES } from '../config/staffProblems.js';
import { STAFF_TEAM_LABELS, STAFF_TEAM_VALUES } from '../config/staff.js';
import {
  storeFilesIn, discardTaskFiles, removeTaskFile, readFileIn, isTaskFileName, isVideoFileName, privateVideoLink,
  basenameOf, COMMENT_FILES_MAX,
} from './taskFileService.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => String(v?._id ?? v ?? '');
const same = (a, b) => !!a && !!b && idOf(a) === idOf(b);
const isAdmin = (u) => u?.role === 'admin';
const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;
const headTeamOf = (u) => (isActiveStaff(u) && u.staff.isHead === true ? u.staff.team : null);

export const PROBLEM_PAGE_SIZE = 20;
export const PROBLEM_PAGE_MAX = 50;
export const PROBLEM_TITLE_MAX = 200;
export const PROBLEM_TEXT_MAX = 5000;
export const PROBLEM_ATTEMPTS_MAX = 100;
/** Files on one problem in all, and in one upload (the same as a task comment). */
export const PROBLEM_FILES_MAX = 20;
export const PROBLEM_FILES_PER_UPLOAD = COMMENT_FILES_MAX;

export const STATUS_LABELS = Object.freeze({ open: 'Open', trying: 'Trying solutions', resolved: 'Resolved' });
export const OUTCOME_LABELS = Object.freeze({ worked: 'Worked', partly: 'Partly worked', failed: 'Did not work' });
export const PROBLEM_TABS = Object.freeze(['mine', 'solved', 'all']);
export const PROBLEM_SORTS = Object.freeze(['newest', 'oldest', 'updated']);

export const problemFolder = (id) => `problems/${idOf(id)}`;
export const problemFileUrl = (id, basename) => `/api/v1/staff/problems/${idOf(id)}/files/${encodeURIComponent(basename)}`;

// ── Rules ───────────────────────────────────────────────────────────────────

/** The Mongo filter for every problem `actor` may see. */
export function visibleFilter(actor) {
  if (isAdmin(actor)) return {};
  const branches = [{ by: actor._id }, { status: 'resolved' }];
  const team = headTeamOf(actor);
  if (team) branches.push({ team });
  return { $or: branches };
}

export function canSee(actor, p) {
  if (isAdmin(actor) || same(p.by, actor?._id) || p.status === 'resolved') return true;
  const team = headTeamOf(actor);
  return !!team && p.team === team;
}

export const canEdit = (actor, p) => isAdmin(actor) || same(p.by, actor?._id);

async function loadVisible(actor, id) {
  if (!mongoose.isValidObjectId(id)) throw fail('Problem not found.', 404);
  const p = await staffProblemRepository.findById(id);
  if (!p || !canSee(actor, p)) throw fail('Problem not found.', 404);
  return p;
}

async function loadEditable(actor, id) {
  const p = await loadVisible(actor, id);
  if (!canEdit(actor, p)) throw fail('Only the person who reported this problem, or the admin, can change it.', 403);
  return p;
}

// ── Input ───────────────────────────────────────────────────────────────────

/** Plain text, trimmed, line breaks kept. `label` names the field in the message. */
function cleanText(raw, { label, max, required }) {
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const s = String(raw ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (required && !s) throw fail(`${label} is required.`, 400);
  if (s.length > max) throw fail(`${label} is too long (over ${max.toLocaleString('en-IN')} characters).`, 400);
  return s;
}
const cleanTitle = (raw) => cleanText(raw, { label: 'A title', max: PROBLEM_TITLE_MAX, required: true }).replace(/\s+/g, ' ');
const cleanClientId = (raw) => (typeof raw === 'string' && /^[\w-]{8,64}$/.test(raw) ? raw : undefined);
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** An IST calendar day (YYYY-MM-DD) as the instant it starts. */
const istDayStart = (day) => new Date(`${day}T00:00:00+05:30`);
const DAY_MS = 24 * 60 * 60 * 1000;

// ── Output ──────────────────────────────────────────────────────────────────

const shapeFiles = (p) => (p.files || []).map((f) => ({
  url: problemFileUrl(p._id, basenameOf(f.publicId)),
  name: f.name, mime: f.mime, size: f.size || 0, kind: f.kind,
  canRemove: false,
}));

function shapeBase(p, viewer) {
  const resolvedAt = p.status === 'resolved' ? p.resolvedAt || null : null;
  return {
    id: idOf(p._id),
    title: p.title,
    status: p.status,
    statusLabel: STATUS_LABELS[p.status] || p.status,
    by: p.byName || '',
    byId: idOf(p.by),
    mine: same(p.by, viewer?._id),
    team: p.team || null,
    teamLabel: p.team ? STAFF_TEAM_LABELS[p.team] || p.team : 'Admin',
    attemptCount: p.attemptCount || 0,
    createdAt: p.createdAt || null,
    updatedAt: p.updatedAt || null,
    resolvedAt,
    // How long it took, from the report to being solved.
    timeToResolveMs: resolvedAt && p.createdAt ? Math.max(0, new Date(resolvedAt) - new Date(p.createdAt)) : null,
    canEdit: canEdit(viewer, p),
  };
}

/** A list row: no description, attempt text or files. */
export function shapeRow(p, viewer) {
  const base = shapeBase(p, viewer);
  const lesson = p.status === 'resolved' ? p.resolution || '' : '';
  return { ...base, resolutionPreview: lesson.length > 180 ? `${lesson.slice(0, 180)}…` : lesson };
}

/** The full problem as `viewer` sees it. */
export function shapeProblem(p, viewer) {
  const base = shapeBase(p, viewer);
  return {
    ...base,
    description: p.description || '',
    // A draft lesson from before a reopen stays with the author; others see it only once resolved.
    resolution: p.status === 'resolved' || base.canEdit ? p.resolution || '' : '',
    attempts: (p.attempts || []).map((a) => ({
      id: idOf(a._id), text: a.text, outcome: a.outcome, outcomeLabel: OUTCOME_LABELS[a.outcome] || a.outcome,
      by: a.byName || '', at: a.at,
    })),
    files: shapeFiles(p).map((f) => ({ ...f, canRemove: base.canEdit })),
    reopenedAt: p.reopenedAt || null,
  };
}

// ── Read ────────────────────────────────────────────────────────────────────

/** What the list page offers this person. */
export function problemMeta(actor) {
  return {
    tabs: PROBLEM_TABS,
    statuses: STAFF_PROBLEM_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] })),
    outcomes: STAFF_PROBLEM_OUTCOMES.map((value) => ({ value, label: OUTCOME_LABELS[value] })),
    teams: STAFF_TEAM_VALUES.map((value) => ({ value, label: STAFF_TEAM_LABELS[value] || value })),
    isAdmin: isAdmin(actor),
    headOf: headTeamOf(actor),
    limits: {
      title: PROBLEM_TITLE_MAX, text: PROBLEM_TEXT_MAX, files: PROBLEM_FILES_MAX, filesPerUpload: PROBLEM_FILES_PER_UPLOAD,
    },
  };
}

/** `updated` pages on (updatedAt, _id); the others on _id alone. */
function encodeCursor(sort, row) {
  if (sort === 'updated') return Buffer.from(`${new Date(row.updatedAt).getTime()}_${idOf(row._id)}`).toString('base64url');
  return idOf(row._id);
}

function cursorFilter(sort, cursor) {
  if (!cursor) return null;
  const bad = () => fail('Invalid page cursor.', 400);
  if (sort === 'updated') {
    let ms; let id;
    try {
      [ms, id] = Buffer.from(String(cursor), 'base64url').toString('utf8').split('_');
    } catch { throw bad(); }
    const at = new Date(Number(ms));
    if (!/^\d{1,15}$/.test(ms || '') || Number.isNaN(at.getTime()) || !mongoose.isValidObjectId(id)) throw bad();
    const oid = new mongoose.Types.ObjectId(id);
    return { $or: [{ updatedAt: { $lt: at } }, { updatedAt: at, _id: { $lt: oid } }] };
  }
  if (!mongoose.isValidObjectId(cursor)) throw bad();
  const oid = new mongoose.Types.ObjectId(String(cursor));
  return { _id: sort === 'oldest' ? { $gt: oid } : { $lt: oid } };
}

const SORTS = { newest: { _id: -1 }, oldest: { _id: 1 }, updated: { updatedAt: -1, _id: -1 } };

/**
 * A page of problems. `tab`: mine (what I reported) · solved (every resolved
 * problem — the knowledge base) · all (everything I may see).
 */
export async function listProblems(actor, {
  tab = 'mine', status, team, from, to, q, sort = 'newest', cursor, limit,
} = {}) {
  if (!PROBLEM_TABS.includes(tab)) throw fail('Invalid tab.', 400);
  if (!PROBLEM_SORTS.includes(sort)) throw fail('Invalid sort.', 400);
  const size = Math.min(Math.max(Number(limit) || PROBLEM_PAGE_SIZE, 1), PROBLEM_PAGE_MAX);

  const and = [visibleFilter(actor)];
  if (tab === 'mine') and.push({ by: actor._id });
  if (tab === 'solved') and.push({ status: 'resolved' });
  if (status) {
    if (!STAFF_PROBLEM_STATUSES.includes(status)) throw fail('Invalid status.', 400);
    and.push({ status });
  }
  if (team) {
    if (!STAFF_TEAM_VALUES.includes(team)) throw fail('Invalid department.', 400);
    and.push({ team });
  }
  if (from || to) {
    const range = {};
    if (from) range.$gte = istDayStart(from);
    if (to) range.$lt = new Date(istDayStart(to).getTime() + DAY_MS);
    if (Object.values(range).some((d) => Number.isNaN(d.getTime()))) throw fail('Invalid date.', 400);
    and.push({ createdAt: range });
  }
  const term = String(q ?? '').trim();
  if (term) {
    const rx = { $regex: escapeRegex(term.slice(0, 100)), $options: 'i' };
    and.push({ $or: [{ title: rx }, { description: rx }, { resolution: rx }] });
  }
  const after = cursorFilter(sort, cursor);
  if (after) and.push(after);

  const filter = and.filter((f) => Object.keys(f).length);
  const rows = await staffProblemRepository.page(filter.length ? { $and: filter } : {}, SORTS[sort], size + 1);
  const more = rows.length > size;
  const page = more ? rows.slice(0, size) : rows;
  return {
    problems: page.map((p) => shapeRow(p, actor)),
    nextCursor: more ? encodeCursor(sort, page[page.length - 1]) : null,
  };
}

export async function getProblem(actor, id) {
  return shapeProblem(await loadVisible(actor, id), actor);
}

/** A file on a problem, for someone who may see it: `{ buffer, mime, inline, name }` or `{ redirect }`. */
export async function readProblemFile(actor, id, name, { download = false } = {}) {
  const p = await loadVisible(actor, id);
  if (!isTaskFileName(name)) throw fail('File not found.', 404);
  const folder = problemFolder(p._id);
  const own = (p.files || []).find((f) => f.publicId === `${folder}/${name}`);
  if (!own) throw fail('File not found.', 404);
  if (isVideoFileName(name)) {
    return { redirect: await privateVideoLink(folder, name, { downloadAs: download ? own.name : undefined }) };
  }
  return { ...(await readFileIn(folder, name)), name: own.name || null };
}

// ── Write ───────────────────────────────────────────────────────────────────

const fileRefs = (stored, actor, at) => stored.map((f) => ({ ...f, by: actor._id, byName: actor.name || '', at }));

/**
 * Report a problem. Files are stored first and removed again if the problem is
 * not saved. Idempotent on the browser's `clientId`.
 * @returns {Promise<{ problem: object, duplicate: boolean }>}
 */
export async function createProblem(actor, { title, description, clientId: rawClientId, files = [] } = {}) {
  const clientId = cleanClientId(rawClientId);
  if (clientId) {
    const seen = await staffProblemRepository.findByClientId(actor._id, clientId);
    if (seen) return { problem: shapeProblem(seen, actor), duplicate: true };
  }
  const doc = {
    title: cleanTitle(title),
    description: cleanText(description, { label: 'The description', max: PROBLEM_TEXT_MAX }),
  };
  if (files.length > PROBLEM_FILES_PER_UPLOAD) throw fail(`Attach at most ${PROBLEM_FILES_PER_UPLOAD} files at a time.`, 400);

  const _id = new mongoose.Types.ObjectId();
  const stored = await storeFilesIn(files, problemFolder(_id));
  let saved;
  try {
    saved = await staffProblemRepository.create({
      _id, ...doc, by: actor._id, byName: actor.name || '',
      team: isActiveStaff(actor) ? actor.staff.team : null,
      status: 'open', files: fileRefs(stored, actor, new Date()), clientId,
    });
  } catch (err) {
    await discardTaskFiles(stored);
    if (err?.code === 11000 && clientId) {
      const seen = await staffProblemRepository.findByClientId(actor._id, clientId);
      if (seen) return { problem: shapeProblem(seen, actor), duplicate: true };
    }
    throw err;
  }
  return { problem: shapeProblem(saved, actor), duplicate: false };
}

/** Change the title or description. */
export async function updateProblem(actor, id, { title, description } = {}) {
  const p = await loadEditable(actor, id);
  const set = {};
  if (title !== undefined) set.title = cleanTitle(title);
  if (description !== undefined) set.description = cleanText(description, { label: 'The description', max: PROBLEM_TEXT_MAX });
  if (!Object.keys(set).length) return shapeProblem(p, actor);
  const next = await staffProblemRepository.updateWhere({ _id: p._id }, { $set: set });
  if (!next) throw fail('Problem not found.', 404);
  return shapeProblem(next, actor);
}

/** Add one try to the timeline. The first one moves an open problem to "trying". */
export async function addAttempt(actor, id, { text, outcome } = {}) {
  const p = await loadEditable(actor, id);
  if (p.status === 'resolved') throw fail('This problem is resolved. Reopen it to add another try.', 409);
  if (!STAFF_PROBLEM_OUTCOMES.includes(outcome)) throw fail('Say whether it worked.', 400);
  const attempt = {
    text: cleanText(text, { label: 'What you tried', max: PROBLEM_TEXT_MAX, required: true }),
    outcome, by: actor._id, byName: actor.name || '', at: new Date(),
  };
  // Conditional: still not resolved, and still room — two tries at once both land, never past the cap.
  const next = await staffProblemRepository.updateWhere(
    { _id: p._id, status: { $in: ['open', 'trying'] }, [`attempts.${PROBLEM_ATTEMPTS_MAX - 1}`]: { $exists: false } },
    { $push: { attempts: attempt }, $inc: { attemptCount: 1 }, $set: { status: 'trying' } },
  );
  if (!next) {
    const now = await staffProblemRepository.findById(p._id);
    if (now?.status === 'resolved') throw fail('This problem is resolved. Reopen it to add another try.', 409);
    throw fail(`A problem can have at most ${PROBLEM_ATTEMPTS_MAX} tries.`, 400);
  }
  return shapeProblem(next, actor);
}

/** Mark it solved, with how. Resolving an already resolved problem is the same result, not an error. */
export async function resolveProblem(actor, id, { resolution } = {}) {
  const p = await loadEditable(actor, id);
  const lesson = cleanText(resolution, { label: 'How you solved it', max: PROBLEM_TEXT_MAX, required: true });
  if (p.status === 'resolved') return shapeProblem(p, actor);
  const next = await staffProblemRepository.updateWhere(
    { _id: p._id, status: { $ne: 'resolved' } },
    { $set: { status: 'resolved', resolution: lesson, resolvedAt: new Date(), resolvedBy: actor._id } },
  );
  return shapeProblem(next || await staffProblemRepository.findById(p._id), actor);
}

/** Back to work: "trying" when something was tried already, else "open". Private again. */
export async function reopenProblem(actor, id) {
  const p = await loadEditable(actor, id);
  if (p.status !== 'resolved') return shapeProblem(p, actor);
  // Attempts cannot be added while resolved, so the count read here still holds.
  const next = await staffProblemRepository.updateWhere(
    { _id: p._id, status: 'resolved' },
    { $set: { status: p.attemptCount > 0 ? 'trying' : 'open', resolvedAt: null, resolvedBy: null, reopenedAt: new Date() } },
  );
  return shapeProblem(next || await staffProblemRepository.findById(p._id), actor);
}

/** Add photos or files to a problem. */
export async function addProblemFiles(actor, id, files = []) {
  const p = await loadEditable(actor, id);
  if (!files.length) throw fail('Pick a file first.', 400);
  if (files.length > PROBLEM_FILES_PER_UPLOAD) throw fail(`Add at most ${PROBLEM_FILES_PER_UPLOAD} files at a time.`, 400);
  if ((p.files || []).length + files.length > PROBLEM_FILES_MAX) throw fail(`A problem can have at most ${PROBLEM_FILES_MAX} files.`, 400);
  const stored = await storeFilesIn(files, problemFolder(p._id));
  const next = await staffProblemRepository.updateWhere(
    { _id: p._id, [`files.${PROBLEM_FILES_MAX - files.length}`]: { $exists: false } },
    { $push: { files: { $each: fileRefs(stored, actor, new Date()) } } },
  );
  if (!next) {
    await discardTaskFiles(stored);
    throw fail(`A problem can have at most ${PROBLEM_FILES_MAX} files.`, 400);
  }
  return shapeProblem(next, actor);
}

/** Remove one file, from the problem and from storage. Already gone is the same result. */
export async function removeProblemFile(actor, id, name) {
  const p = await loadEditable(actor, id);
  if (!isTaskFileName(name)) throw fail('File not found.', 404);
  const publicId = `${problemFolder(p._id)}/${name}`;
  const file = (p.files || []).find((f) => f.publicId === publicId);
  if (!file) return shapeProblem(p, actor);
  const next = await staffProblemRepository.updateWhere(
    { _id: p._id, 'files.publicId': publicId },
    { $pull: { files: { publicId } } },
  );
  if (next) await removeTaskFile(file);
  return shapeProblem(next || await staffProblemRepository.findById(p._id), actor);
}
