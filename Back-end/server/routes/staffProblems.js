import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  validateProblemId, validateProblemFileName, validateProblemList, validateProblemCreate, validateProblemUpdate,
  validateAttempt, validateResolve,
} from '../validators/staffProblem.validator.js';
import {
  problemMeta, listProblems, getProblem, createProblem, updateProblem, addAttempt, resolveProblem, reopenProblem,
  addProblemFiles, removeProblemFile, readProblemFile,
} from '../services/staffProblemService.js';
import { uploadChatFiles, handleChatUploadError } from '../services/chatAttachmentService.js';
import { attachmentSizeGuard } from '../middleware/uploadMiddleware.js';

/** Files arrive on the `files` field of a multipart form: same checks and limits as tasks. */
const withFiles = [attachmentSizeGuard, uploadChatFiles, handleChatUploadError];

/**
 * Staff problems (/api/v1/staff/problems). Mounted inside routes/staff.js,
 * AFTER its signed-in gate (rate limit, protect, staffOrAdmin) — so every
 * route here is an active staff member or an admin. Who may see and change
 * which problem is decided in services/staffProblemService.js.
 */
const router = express.Router();

// @route  GET /staff/problems/meta — tabs, statuses, departments and limits for the page
router.get('/meta', (req, res) => {
  res.json({ success: true, ...problemMeta(req.user) });
});

// @route  GET /staff/problems?tab=mine|solved|all&status&team&from&to&q&sort=newest|oldest|updated&cursor
router.get('/', validateProblemList, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...await listProblems(req.user, req.query) });
}));

// @route  POST /staff/problems { title, description?, clientId? } — JSON, or multipart with `files`
router.post('/', ...withFiles, validateProblemCreate, validateRequest, asyncHandler(async (req, res) => {
  const { problem, duplicate } = await createProblem(req.user, {
    title: req.body.title, description: req.body.description, clientId: req.body.clientId, files: req.files || [],
  });
  res.status(duplicate ? 200 : 201).json({ success: true, problem, duplicate });
}));

// @route  GET /staff/problems/:id
router.get('/:id', validateProblemId, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, problem: await getProblem(req.user, req.params.id) });
}));

// @route  PATCH /staff/problems/:id { title?, description? } — the author or the admin
router.patch('/:id', validateProblemUpdate, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, problem: await updateProblem(req.user, req.params.id, req.body) });
}));

// @route  POST /staff/problems/:id/attempts { text, outcome: worked|partly|failed }
router.post('/:id/attempts', validateAttempt, validateRequest, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, problem: await addAttempt(req.user, req.params.id, req.body) });
}));

// @route  POST /staff/problems/:id/resolve { resolution } — "how I solved it"
router.post('/:id/resolve', validateResolve, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, problem: await resolveProblem(req.user, req.params.id, req.body) });
}));

// @route  POST /staff/problems/:id/reopen
router.post('/:id/reopen', validateProblemId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, problem: await reopenProblem(req.user, req.params.id) });
}));

// @route  POST /staff/problems/:id/files (multipart `files`)
router.post('/:id/files', ...withFiles, validateProblemId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, problem: await addProblemFiles(req.user, req.params.id, req.files || []) });
}));

// @route  DELETE /staff/problems/:id/files/:name
router.delete('/:id/files/:name', validateProblemFileName, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, problem: await removeProblemFile(req.user, req.params.id, req.params.name) });
}));

// @route  GET /staff/problems/:id/files/:name — a file's bytes, for people who may see the problem
router.get('/:id/files/:name', validateProblemFileName, validateRequest, asyncHandler(async (req, res) => {
  const download = req.query.download === '1';
  const { buffer, mime, inline, name, redirect } = await readProblemFile(req.user, req.params.id, req.params.name, { download });
  if (redirect) {
    // Short-lived private link: never cached, so the next view checks access again.
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
    return res.redirect(302, redirect);
  }
  res.set({
    'Content-Type': mime,
    'Content-Length': buffer.length,
    'Content-Disposition': contentDisposition(inline && !download ? 'inline' : 'attachment', req.params.name, name),
    'X-Content-Type-Options': 'nosniff',
    // Private: a problem can be reopened (private again), so no long-lived copies.
    'Cache-Control': 'private, no-store',
  });
  return res.send(buffer);
}));

/** Same header as task files (routes/staffTasks.js): ASCII fallback + the original name, RFC 6266. */
function contentDisposition(type, storedName, originalName) {
  const ascii = String(storedName).replace(/^\d+-[a-z0-9]+-/, '').replace(/[^\w.-]+/g, '_');
  const header = `${type}; filename="${ascii}"`;
  if (!originalName) return header;
  const encoded = encodeURIComponent(originalName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${header}; filename*=UTF-8''${encoded}`;
}

export default router;
