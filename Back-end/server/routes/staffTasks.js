import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  validateTaskId,
  validateTaskList,
  validateTaskCreate,
  validateTaskUpdate,
  validateTaskBulk,
  validateCommentList,
  validateCommentCreate,
  validateCommentId,
  validateCommentEdit,
  validateCommentReaction,
  validateCommentAssign,
  validateCommentResolve,
  validateAssignedCommentList,
  validateMonth,
  validateOverview,
  validateTaskFileName,
  validateChecklistAdd,
  validateChecklistUpdate,
  validateChecklistRemove,
  validateTaskFollowers,
  validateTaskLinkAdd,
  validateTaskLinkRemove,
  validateTaskLinkOptions,
  validateStepToSubtask,
  validateInboxList,
  validateInboxItem,
  validateInboxReadAll,
  validateTimeList,
  validateTimeAdd,
  validateTimeEntry,
  validateTimeEdit,
  validateSpaceRead,
  validateListItemCreate,
  validateListItemId,
  validateListItemUpdate,
  validateProjectList,
  validateProjectId,
  validateProjectUpdateList, validateProjectUpdateEdit, validateProjectUploadTargets, validateTaskUploadTargets, validateTaskFilesAdd, validateProjectUpdateCreate, validateProjectUpdateId, validateProjectFileName,
  validateProjectCreate,
  validateProjectUpdate,
  validateJobTemplateId,
  validateJobTemplateSave,
  validateDueApproval,
  validateAskNewDate,
  validateDecideNewDate,
  validateTaskRules,
} from '../validators/staffTask.validator.js';
import { readTaskRules, updateTaskRules } from '../services/taskDueRules.js';
import {
  loadProjectAccess, listProjects, pickableProjects, getProject, createProject, updateProject,
} from '../services/staffProjectService.js';
import { templatesForPanel, updateDetails, previewFromOrder } from '../services/staffProjectDetailsService.js';
import { projectMoney } from '../services/projectMoneyService.js';
import { taskMoney } from '../services/taskMoneyService.js';
import { loadSlip, saveSlipValues } from '../services/slipTemplateService.js';
import { renderProjectSlip } from '../services/projectSlipService.js';
import { getReminder, dismissReminder } from '../services/projectReminderService.js';
import {
  listJobTemplates, saveJobTemplate, deleteJobTemplate, createProjectFromTemplate,
} from '../services/staffJobTemplateService.js';
import {
  listProjectUpdates, addProjectUpdate, deleteProjectUpdate, readProjectFile, editProjectUpdate,
  projectUploadTargets, listUpdateAuthors, updateHistory,
} from '../services/staffProjectUpdateService.js';
import { listMonth } from '../services/staffTaskMonthService.js';
import { listLinks, linkOptions, addLink, removeLink } from '../services/staffTaskLinkService.js';
import { getSpace, createListItem, updateListItem, deleteListItem } from '../services/staffTaskListService.js';
import { listInbox, setInboxState, readAllInbox } from '../services/staffTaskInboxService.js';
import {
  currentTimer, startTimer, stopTimer, listTime, addTime, editTime, deleteTime,
} from '../services/staffTaskTimeService.js';
import {
  listTasks,
  listAssignees,
  summaryFor,
  getTask,
  createTask,
  updateTask,
  bulkUpdate,
  listComments,
  addComment, taskUploadTargets,
  editComment,
  deleteComment,
  reactToComment,
  assignComment,
  resolveComment,
  listAssignedComments,
  teamOverview,
  listMentionable,
  addTaskFiles,
  removeTaskFileFrom,
  readFileOf,
  addChecklistItem,
  updateChecklistItem,
  removeChecklistItem,
  changeFollowers,
  listSubtasks,
  subtaskFromStep,
  decideDueApproval,
  askNewDate,
  decideNewDate,
  acceptTask,
} from '../services/staffTaskService.js';
import { uploadChatFiles, handleChatUploadError } from '../services/chatAttachmentService.js';
import { attachmentSizeGuard } from '../middleware/uploadMiddleware.js';

/** Files arrive on the `files` field of a multipart form: same checks and limits as team chat. */
const withFiles = [attachmentSizeGuard, uploadChatFiles, handleChatUploadError];

/**
 * Staff tasks (/api/v1/staff/tasks). Mounted inside routes/staff.js, AFTER its
 * signed-in gate (rate limit, protect, staffOrAdmin) — so every route here is
 * an active staff member or an admin. Who may do what to which task is decided
 * in services/staffTaskService.js.
 */
const router = express.Router();

// Which projects this person sees: read once per request, so every task rule
// below (page, comments, files, timer, links) gives project members the same answer.
router.use(asyncHandler(async (req, res, next) => {
  await loadProjectAccess(req.user);
  next();
}));

// @route  GET /staff/tasks?view=mine|following|created|team&state=open|done|archived&due=&priority=&tag=&q=&assignee=&team=&sort=due|newest|oldest|updated&cursor=
router.get('/', validateTaskList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listTasks(req.user, req.query)) });
}));

// @route  GET /staff/tasks/assigned-comments?state=open|resolved&before= — comments given to the caller
router.get('/assigned-comments', validateAssignedCommentList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listAssignedComments(req.user, req.query)) });
}));

// @route  GET /staff/tasks/month?month=YYYY-MM&group=&who=&status=&priority=&place=&timing=&sort=&cursor= — the caller's own month
router.get('/month', validateMonth, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listMonth(req.user, req.query)) });
}));

// @route  GET /staff/tasks/overview?team= — one team's numbers
router.get('/overview', validateOverview, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await teamOverview(req.user, req.query)) });
}));

// @route  GET /staff/tasks/summary — the caller's late / due-today counts (page header)
router.get('/summary', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await summaryFor(req.user)) });
}));

// @route  GET /staff/tasks/assignees — who the caller may give a task to
router.get('/assignees', asyncHandler(async (req, res) => {
  res.json({ success: true, people: await listAssignees(req.user) });
}));

// @route  GET /staff/tasks/inbox?state=all|unread&cursor= — the caller's Inbox, newest first
router.get('/inbox', validateInboxList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listInbox(req.user, req.query)) });
}));

// @route  POST /staff/tasks/inbox/read-all { upTo } — every unread line up to the newest one shown
router.post('/inbox/read-all', validateInboxReadAll, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await readAllInbox(req.user, req.body.upTo)) });
}));

// @route  PATCH /staff/tasks/inbox/:itemId { state: unread|read|cleared } — one of the caller's lines
router.patch('/inbox/:itemId', validateInboxItem, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await setInboxState(req.user, req.params.itemId, req.body.state)) });
}));

// @route  GET /staff/tasks/time/current — the caller's running timer (one left past the limit is stopped here)
router.get('/time/current', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await currentTimer(req.user)) });
}));

// @route  POST /staff/tasks/time/stop — stop the caller's timer; `entry` is null when none was running
router.post('/time/stop', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await stopTimer(req.user)) });
}));

// @route  GET /staff/tasks/space?team= — a team's folders and lists, with open-task counts (own team; any for the admin)
router.get('/space', validateSpaceRead, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, space: await getSpace(req.user, req.query.team) });
}));

// @route  POST /staff/tasks/space/items { team?, kind: folder|list, name, colour?, folderId? } — head of that team or the admin
router.post('/space/items', validateListItemCreate, validateRequest, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, item: await createListItem(req.user, req.body, req) });
}));

// @route  PATCH /staff/tasks/space/items/:itemId { rev, name?, colour?, folderId? }
router.patch('/space/items/:itemId', validateListItemUpdate, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, item: await updateListItem(req.user, req.params.itemId, req.body, req) });
}));

// @route  DELETE /staff/tasks/space/items/:itemId — its tasks go back to "Other tasks"
router.delete('/space/items/:itemId', validateListItemId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await deleteListItem(req.user, req.params.itemId, req)) });
}));

// @route  GET /staff/tasks/projects?state=active|archived&cursor= — the projects you see, soonest deadline first
router.get('/projects', validateProjectList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listProjects(req.user, req.query)) });
}));

// @route  GET /staff/tasks/projects/pick — names of the projects you see, for a task's picker
router.get('/projects/pick', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await pickableProjects(req.user)) });
}));

// @route  GET /staff/tasks/projects/templates — the Details forms and the slips each offers
router.get('/projects/templates', (req, res) => {
  res.json({ success: true, ...templatesForPanel() });
});

// @route  GET /staff/tasks/projects/reminder — today's "your projects" pop-up for the owner, or null
router.get('/projects/reminder', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, reminder: await getReminder(req.user) });
}));

// @route  POST /staff/tasks/projects/reminder/dismiss { day } — "Got it"
router.post('/projects/reminder/dismiss', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await dismissReminder(req.user, req.body?.day)) });
}));

// @route  GET /staff/tasks/projects/job-templates — the job templates, for the New project form (admin and all active staff)
router.get('/projects/job-templates', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await listJobTemplates(req.user)) });
}));

// @route  DELETE /staff/tasks/projects/job-templates/:templateId — the admin or whoever saved it
router.delete('/projects/job-templates/:templateId', validateJobTemplateId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await deleteJobTemplate(req.user, req.params.templateId, req)) });
}));

// @route  POST /staff/tasks/projects/:projectId/template { name } — save the project as a job template (owner or admin)
router.post('/projects/:projectId/template', validateJobTemplateSave, validateRequest, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, template: await saveJobTemplate(req.user, req.params.projectId, req.body, req) });
}));

// @route  POST /staff/tasks/projects { name, description?, colour?, startOn?, dueOn?, ownerId?, memberIds?, clientId?, templateId? } — admin or a team head
router.post('/projects', validateProjectCreate, validateRequest, asyncHandler(async (req, res) => {
  if (req.body.templateId) {
    const { project, duplicate, fromTemplate } = await createProjectFromTemplate(req.user, req.body, req);
    res.status(duplicate ? 200 : 201).json({ success: true, project, duplicate, fromTemplate });
    return;
  }
  const { project, duplicate } = await createProject(req.user, req.body, req);
  res.status(duplicate ? 200 : 201).json({ success: true, project, duplicate });
}));

// @route  GET /staff/tasks/projects/:projectId
router.get('/projects/:projectId', validateProjectId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, project: await getProject(req.user, req.params.projectId) });
}));

// @route  GET /staff/tasks/projects/:projectId/payments?cursor= — the Money box: the admin, Accounts and the owner
router.get('/projects/:projectId/payments', validateProjectId, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
  res.json({ success: true, ...(await projectMoney(req.user, req.params.projectId, { cursor })) });
}));

// @route  PUT /staff/tasks/projects/:projectId/details { rev, template, values, custom, orderId? } — the project's people
router.put('/projects/:projectId/details', validateProjectId, validateRequest, asyncHandler(async (req, res) => {
  const next = await updateDetails(req.user, req.params.projectId, req.body, req);
  res.json({ success: true, project: await getProject(req.user, next._id) });
}));

// ── Project updates (services/staffProjectUpdateService.js) ──
// @route  GET /staff/tasks/projects/:projectId/updates?cursor=&sort=newest|oldest&q=&author=&media=1&from=&to=
//         newest first by default, 20 a page, keyset cursor (`before` still works)
router.get('/projects/:projectId/updates', validateProjectUpdateList, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await listProjectUpdates(req.user, req.params.projectId, req.query)) });
}));

// @route  GET /staff/tasks/projects/:projectId/updates/authors — who has posted, for the "by" filter
router.get('/projects/:projectId/updates/authors', validateProjectId, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await listUpdateAuthors(req.user, req.params.projectId)) });
}));

// @route  POST /staff/tasks/projects/:projectId/updates/uploads { files: [{ name, type, size }] }
//         one presigned PUT per file; the browser uploads straight to storage, then posts the keys
router.post('/projects/:projectId/updates/uploads', validateProjectUploadTargets, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await projectUploadTargets(req.user, req.params.projectId, req.body)) });
}));

// @route  POST /staff/tasks/projects/:projectId/updates
//         JSON { text, clientId, uploads: [key] } — or, for small files, multipart: text, clientId, files[]
router.post('/projects/:projectId/updates', ...withFiles, validateProjectUpdateCreate, validateRequest, asyncHandler(async (req, res) => {
  const { update, duplicate } = await addProjectUpdate(req.user, req.params.projectId, {
    text: req.body.text, clientId: req.body.clientId, files: req.files || [],
    uploads: Array.isArray(req.body.uploads) ? req.body.uploads : [],
  });
  res.status(duplicate ? 200 : 201).json({ success: true, update, duplicate });
}));

// @route  PATCH /staff/tasks/projects/:projectId/updates/:updateId { rev, text, keep: [fileName], uploads: [key] }
//         the poster, or someone who runs the project (owner, team head, admin)
router.patch('/projects/:projectId/updates/:updateId', validateProjectUpdateEdit, validateRequest, asyncHandler(async (req, res) => {
  const { text, keep, uploads, rev } = req.body;
  res.json({ success: true, update: await editProjectUpdate(req.user, req.params.projectId, req.params.updateId, { text, keep, uploads, rev: Number(rev) }, req) });
}));

// @route  GET /staff/tasks/projects/:projectId/updates/:updateId/history — earlier versions (same people as edit)
router.get('/projects/:projectId/updates/:updateId/history', validateProjectUpdateId, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await updateHistory(req.user, req.params.projectId, req.params.updateId)) });
}));

// @route  DELETE /staff/tasks/projects/:projectId/updates/:updateId — the poster, or someone who runs the project
router.delete('/projects/:projectId/updates/:updateId', validateProjectUpdateId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, update: await deleteProjectUpdate(req.user, req.params.projectId, req.params.updateId, req) });
}));

// @route  GET /staff/tasks/projects/:projectId/files/:name — a file on a live update, for people who see the project
router.get('/projects/:projectId/files/:name', validateProjectFileName, validateRequest, asyncHandler(async (req, res) => {
  const download = req.query.download === '1';
  const { buffer, mime, inline, name, redirect } = await readProjectFile(req.user, req.params.projectId, req.params.name, { download });
  if (redirect) return sendVideoRedirect(res, redirect);
  res.set({
    'Content-Type': mime,
    'Content-Length': buffer.length,
    'Content-Disposition': contentDisposition(inline && !download ? 'inline' : 'attachment', req.params.name, name),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=86400',
  });
  res.send(buffer);
}));

// @route  GET /staff/tasks/projects/:projectId/details/from-order?q= — what an order fills in (nothing saved)
router.get('/projects/:projectId/details/from-order', validateProjectId, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await previewFromOrder(req.user, req.params.projectId, req.query.q)) });
}));

// @route  PUT /staff/tasks/projects/:projectId/slips/:key { rev, values } — a slip's own boxes (driver, items…)
router.put('/projects/:projectId/slips/:key', validateProjectId, validateRequest, asyncHandler(async (req, res) => {
  const next = await saveSlipValues(req.user, req.params.projectId, String(req.params.key), req.body, req);
  res.json({ success: true, project: await getProject(req.user, next._id) });
}));

// @route  GET /staff/tasks/projects/:projectId/slip/:key — the slip PDF, from its stored template (or the summary)
router.get('/projects/:projectId/slip/:type', validateProjectId, validateRequest, asyncHandler(async (req, res) => {
  const slip = await loadSlip(req.user, req.params.projectId, String(req.params.type));
  const buffer = await renderProjectSlip(slip);
  const safe = (t) => String(t).replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="${safe(slip.label)}-${safe(slip.ref)}-${safe(slip.projectName)}.pdf"`,
    'Content-Length': buffer.length,
    'Cache-Control': 'private, no-store',
  });
  res.send(buffer);
}));

// @route  PATCH /staff/tasks/projects/:projectId { rev, ...changes, archived? } — its owner or the admin
router.patch('/projects/:projectId', validateProjectUpdate, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, project: await updateProject(req.user, req.params.projectId, req.body, req) });
}));

// @route  GET /staff/tasks/rules — the due-date rules (everyone: the form shows the limits)
router.get('/rules', asyncHandler(async (req, res) => {
  res.json({ success: true, rules: await readTaskRules() });
}));

// @route  PUT /staff/tasks/rules { approvalAfterDays?, maxDays?: { urgent?, high?, normal?, low? } } — admin only
router.put('/rules', validateTaskRules, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, rules: await updateTaskRules(req.user, req.body, req) });
}));

// @route  POST /staff/tasks { title, description?, priority?, dueOn?, assigneeId? | assigneeIds?, followerIds?, orderId?, clientId? }
// Several people → one copy each; `tasks` lists them all, `task` is the first.
router.post('/', validateTaskCreate, validateRequest, asyncHandler(async (req, res) => {
  const { task, tasks, duplicate } = await createTask(req.user, req.body, req);
  res.status(duplicate ? 200 : 201).json({ success: true, task, tasks, duplicate });
}));

// @route  POST /staff/tasks/bulk { items: [{ id, rev }], changes: { status? | priority? | dueOn? | assigneeId? | archived? | addTags? | removeTags? } }
// 200 with a result per task: some may be refused while the rest change.
router.post('/bulk', validateTaskBulk, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await bulkUpdate(req.user, req.body, req)) });
}));

// @route  GET /staff/tasks/:id
router.get('/:id', validateTaskId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, task: await getTask(req.user, req.params.id) });
}));

// @route  PATCH /staff/tasks/:id { rev, ...changes }
router.patch('/:id', validateTaskUpdate, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, task: await updateTask(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/tasks/:id/due-approval { rev, decision: approve|reject, note? } — a manager decides a far due date
router.post('/:id/due-approval', validateDueApproval, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, task: await decideDueApproval(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/tasks/:id/accept { rev } — the person given it takes it on at its date
router.post('/:id/accept', asyncHandler(async (req, res) => {
  res.json({ success: true, task: await acceptTask(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/tasks/:id/new-date { rev, reason, note, dueOn, dueTime? } — the person doing it asks for a new date (late, or early)
router.post('/:id/new-date', validateAskNewDate, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, task: await askNewDate(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/tasks/:id/new-date/decision { rev, decision, note?, dueOn?, dueTime? } — whoever gave it decides
router.post('/:id/new-date/decision', validateDecideNewDate, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, task: await decideNewDate(req.user, req.params.id, req.body, req) });
}));

// @route  POST /staff/tasks/:id/checklist { text, clientId? } — add a step
router.post('/:id/checklist', validateChecklistAdd, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, task: await addChecklistItem(req.user, req.params.id, req.body) });
}));

// @route  PATCH /staff/tasks/:id/checklist/:itemId { done?, text? } — tick / untick / rename
router.patch('/:id/checklist/:itemId', validateChecklistUpdate, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, task: await updateChecklistItem(req.user, req.params.id, req.params.itemId, req.body) });
}));

// @route  DELETE /staff/tasks/:id/checklist/:itemId — remove a step
router.delete('/:id/checklist/:itemId', validateChecklistRemove, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, task: await removeChecklistItem(req.user, req.params.id, req.params.itemId) });
}));

// @route  POST /staff/tasks/:id/checklist/:itemId/subtask { clientId, assigneeIds? } — make a step a sub-task
router.post('/:id/checklist/:itemId/subtask', validateStepToSubtask, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await subtaskFromStep(req.user, req.params.id, req.params.itemId, req.body, req)) });
}));

// @route  GET /staff/tasks/:id/links — waiting on / blocking / related
router.get('/:id/links', validateTaskId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listLinks(req.user, req.params.id)) });
}));

// @route  GET /staff/tasks/:id/links/options?q= — tasks that could be linked to this one
router.get('/:id/links/options', validateTaskLinkOptions, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await linkOptions(req.user, req.params.id, req.query)) });
}));

// @route  POST /staff/tasks/:id/links { kind, taskId }
router.post('/:id/links', validateTaskLinkAdd, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await addLink(req.user, req.params.id, req.body, req)) });
}));

// @route  DELETE /staff/tasks/:id/links/:linkId
router.delete('/:id/links/:linkId', validateTaskLinkRemove, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await removeLink(req.user, req.params.id, req.params.linkId, req)) });
}));

// @route  GET /staff/tasks/:id/subtasks — the sub-tasks under a task (at most 50, not archived)
// @route  GET /staff/tasks/:id/payments?cursor= — the Reimbursements box: admin, Accounts, the creator and assignees
router.get('/:id/payments', validateTaskId, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
  res.json({ success: true, ...(await taskMoney(req.user, req.params.id, { cursor })) });
}));

router.get('/:id/subtasks', validateTaskId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listSubtasks(req.user, req.params.id)) });
}));

// @route  PUT /staff/tasks/:id/comments/:commentId/assignee { userId | null } — what it should be
router.put('/:id/comments/:commentId/assignee', validateCommentAssign, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await assignComment(req.user, req.params.id, req.params.commentId, req.body.userId)) });
}));

// @route  PUT /staff/tasks/:id/comments/:commentId/resolved { resolved } — what it should be
router.put('/:id/comments/:commentId/resolved', validateCommentResolve, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await resolveComment(req.user, req.params.id, req.params.commentId, req.body.resolved)) });
}));

// @route  GET /staff/tasks/:id/comments?before=
router.get('/:id/comments', validateCommentList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listComments(req.user, req.params.id, req.query)) });
}));

// @route  POST /staff/tasks/:id/comments { text, clientId?, mentions?: [userId] } — JSON, or multipart with `files`
router.post('/:id/comments', ...withFiles, validateCommentCreate, validateRequest, asyncHandler(async (req, res) => {
  const { comment, duplicate } = await addComment(req.user, req.params.id, {
    text: req.body.text, clientId: req.body.clientId, mentions: req.body.mentions, files: req.files || [],
    uploads: Array.isArray(req.body.uploads) ? req.body.uploads : [],
  });
  res.status(duplicate ? 200 : 201).json({ success: true, comment, duplicate });
}));

// @route  PATCH /staff/tasks/:id/comments/:commentId { text } — your own, within 30 minutes
router.patch('/:id/comments/:commentId', validateCommentEdit, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await editComment(req.user, req.params.id, req.params.commentId, req.body)) });
}));

// @route  DELETE /staff/tasks/:id/comments/:commentId — your own, within 30 minutes (soft)
router.delete('/:id/comments/:commentId', validateCommentId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await deleteComment(req.user, req.params.id, req.params.commentId)) });
}));

// @route  PUT /staff/tasks/:id/comments/:commentId/reactions { emoji, on? } — what my reaction should be
router.put('/:id/comments/:commentId/reactions', validateCommentReaction, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await reactToComment(req.user, req.params.id, req.params.commentId, req.body)) });
}));

// @route  POST /staff/tasks/:id/time/start — start the caller's timer here (stopping one on another task)
router.post('/:id/time/start', validateTaskId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await startTimer(req.user, req.params.id)) });
}));

// @route  GET /staff/tasks/:id/time?cursor= — the task's time entries, newest first, and its totals
router.get('/:id/time', validateTimeList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listTime(req.user, req.params.id, req.query)) });
}));

// @route  POST /staff/tasks/:id/time { minutes, on, note?, clientId? } — add time by hand
router.post('/:id/time', validateTimeAdd, validateRequest, asyncHandler(async (req, res) => {
  const { entry, duplicate } = await addTime(req.user, req.params.id, req.body);
  res.status(duplicate ? 200 : 201).json({ success: true, entry, duplicate });
}));

// @route  PATCH /staff/tasks/:id/time/:entryId { minutes?, on?, note? } — correct your own entry (admin: anyone's)
router.patch('/:id/time/:entryId', validateTimeEdit, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await editTime(req.user, req.params.id, req.params.entryId, req.body)) });
}));

// @route  DELETE /staff/tasks/:id/time/:entryId — delete your own entry, or discard your running timer
router.delete('/:id/time/:entryId', validateTimeEntry, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await deleteTime(req.user, req.params.id, req.params.entryId)) });
}));

// @route  PATCH /staff/tasks/:id/followers { add?: [personId], remove?: [personId] } — follow / unfollow; editors choose for others
router.patch('/:id/followers', validateTaskFollowers, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await changeFollowers(req.user, req.params.id, req.body)) });
}));

// @route  GET /staff/tasks/:id/mentionable — who can be @mentioned (the people on the task; editors: anyone in the panel)
router.get('/:id/mentionable', validateTaskId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listMentionable(req.user, req.params.id)), me: { id: String(req.user._id), name: req.user.name || '' } });
}));

// @route  POST /staff/tasks/:id/uploads { files: [{ name, type, size }] } — one presigned PUT per file,
//         for the task's files or a comment; the browser uploads straight to storage, then posts the keys
router.post('/:id/uploads', validateTaskUploadTargets, validateRequest, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await taskUploadTargets(req.user, req.params.id, req.body)) });
}));

// @route  POST /staff/tasks/:id/files — JSON { uploads: [key] }, or multipart `files` (small files) — add files to the task
router.post('/:id/files', ...withFiles, validateTaskFilesAdd, validateRequest, asyncHandler(async (req, res) => {
  res.json({
    success: true,
    task: await addTaskFiles(req.user, req.params.id, req.files || [], Array.isArray(req.body.uploads) ? req.body.uploads : []),
  });
}));

// @route  DELETE /staff/tasks/:id/files/:name — remove one
router.delete('/:id/files/:name', validateTaskFileName, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, task: await removeTaskFileFrom(req.user, req.params.id, req.params.name) });
}));

/**
 * A Content-Disposition header: an ASCII fallback from the stored name (its
 * upload-time prefix dropped) plus the original name, UTF-8 encoded (RFC 6266),
 * so "बिल 10482.pdf" downloads as itself and nothing can break out of the quotes.
 */
function contentDisposition(type, storedName, originalName) {
  const ascii = String(storedName).replace(/^\d+-[a-z0-9]+-/, '').replace(/[^\w.-]+/g, '_');
  const header = `${type}; filename="${ascii}"`;
  if (!originalName) return header;
  // encodeURIComponent leaves ' ( ) * as they are; RFC 5987 does not allow them.
  const encoded = encodeURIComponent(originalName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${header}; filename*=UTF-8''${encoded}`;
}

/**
 * A video goes to its short-lived private link (services/taskFileService.js
 * privateVideoLink): the access check above already ran. Never cached — the
 * link expires, and the next view must check access again.
 */
function sendVideoRedirect(res, url) {
  res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
  return res.redirect(302, url);
}

// @route  GET /staff/tasks/:id/files/:name — a file's bytes (task or comment), for people who see the task.
// ?download=1 asks for a download (saved under the name it was uploaded with) instead of viewing it.
router.get('/:id/files/:name', validateTaskFileName, validateRequest, asyncHandler(async (req, res) => {
  const download = req.query.download === '1';
  const { buffer, mime, inline, name, redirect } = await readFileOf(req.user, req.params.id, req.params.name, { download });
  if (redirect) return sendVideoRedirect(res, redirect);
  res.set({
    'Content-Type': mime,
    'Content-Length': buffer.length,
    'Content-Disposition': contentDisposition(inline && !download ? 'inline' : 'attachment', req.params.name, name),
    'X-Content-Type-Options': 'nosniff',
    // The bytes never change; private so no shared cache keeps them.
    'Cache-Control': 'private, max-age=86400',
  });
  res.send(buffer);
}));

export default router;
