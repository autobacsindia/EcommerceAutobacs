/**
 * Staff task validation (express-validator). Pair each chain with `validateRequest`.
 *
 * Shape and bounds only. Who may give, see or change a task is decided by
 * services/staffTaskService.js, which sees the acting user — and which also
 * cleans every body field itself, so these chains only reject what is plainly
 * malformed.
 */
import { body, param, query } from 'express-validator';
import mongoose from 'mongoose';
import { STAFF_TEAM_VALUES } from '../config/staff.js';
import { TASK_PICKABLE_STATUSES, TASK_PRIORITIES } from '../models/StaffTask.js';
import { INBOX_STATES } from '../models/StaffTaskInbox.js';

const isObjectId = (v) => mongoose.Types.ObjectId.isValid(v);
const optionalId = (field) => body(field).optional({ values: 'null' })
  .custom((v) => v === '' || isObjectId(v)).withMessage(`Invalid ${field}`);

export const validateTaskId = [param('id').custom(isObjectId).withMessage('Invalid task id')];
/** Keys of files the browser uploaded straight to storage (services/directFileUpload.js). */
const uploadKeys = (field) => [
  body(field).optional().isArray({ max: 10 }).withMessage('Attach at most 10 files'),
  body(`${field}.*`).optional().isString().isLength({ max: 300 }).withMessage('Invalid file'),
];

export const validateTaskList = [
  query('view').optional().isIn(['mine', 'following', 'created', 'team', 'personal', 'project', 'approvals']).withMessage('Invalid view'),
  query('project').optional().custom(isObjectId).withMessage('Invalid project'),
  query('state').optional().isIn(['open', 'done', 'archived']).withMessage('Invalid state'),
  // "Approve dates": the admin's own queue (default) or every pending date.
  query('scope').optional().isIn(['mine', 'all']).withMessage('Invalid scope'),
  query('due').optional().isIn(['overdue', 'today', 'late', 'week']).withMessage('Invalid due filter'),
  query('priority').optional().isIn(TASK_PRIORITIES).withMessage('Invalid priority'),
  query('q').optional().isString().isLength({ max: 100 }).withMessage('Search is too long'),
  query('assignee').optional().custom(isObjectId).withMessage('Invalid person'),
  query('team').optional().isIn([...STAFF_TEAM_VALUES, 'admin']).withMessage('Invalid team'),
  query('tag').optional().isString().isLength({ max: 60 }).withMessage('Invalid tag'),
  query('list').optional().custom((v) => v === 'none' || isObjectId(v)).withMessage('Invalid list'),
  query('projectList').optional().custom((v) => v === 'none' || isObjectId(v)).withMessage('Invalid list'),
  // The calendar's days, 'YYYY-MM-DD' (the service checks the span).
  query('dueFrom').optional().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Invalid day'),
  query('dueTo').optional().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Invalid day'),
  query('cursor').optional().isString().isLength({ max: 200 }).withMessage('Invalid page cursor'),
  // due (default) | newest | oldest | updated; anything else reads as due, so an old link still opens.
  query('sort').optional().isString().isLength({ max: 20 }).withMessage('Invalid sort'),
];

export const validateTaskCreate = [
  body('title').isString().withMessage('Give the task a title'),
  body('description').optional().isString(),
  body('priority').optional().isIn(TASK_PRIORITIES).withMessage('Invalid priority'),
  body('status').optional().isIn(['todo', 'in_progress']).withMessage('Invalid status'),
  body('dueOn').optional({ values: 'null' }).isString(),
  body('dueTime').optional({ values: 'null' }).isString().withMessage('Invalid due time'),
  body('startOn').optional({ values: 'null' }).isString(),
  body('tags').optional().isArray({ max: 10 }).withMessage('A task can have at most 10 tags'),
  body('tags.*').isString().withMessage('Invalid tag'),
  optionalId('assigneeId'),
  body('assigneeIds').optional().isArray({ max: 30 }).withMessage('Pick at most 30 people'),
  body('assigneeIds.*').custom(isObjectId).withMessage('Invalid person'),
  body('followerIds').optional().isArray({ max: 50 }).withMessage('Add at most 50 followers'),
  body('followerIds.*').custom(isObjectId).withMessage('Invalid person'),
  body('shared').optional().isBoolean().withMessage('Invalid choice'),
  body('personal').optional().isBoolean().withMessage('Invalid choice'),
  body('estimateMinutes').optional({ values: 'null' }).isInt({ min: 1, max: 60000 }).withMessage('Enter an estimate between 1 minute and 1000 hours'),
  body('checklist').optional().isArray({ max: 30 }).withMessage('A checklist can have at most 30 steps'),
  body('checklist.*').isString().withMessage('Invalid step'),
  optionalId('orderId'),
  optionalId('listId'),
  optionalId('projectId'),
  optionalId('projectListId'),
  optionalId('stageId'),
  optionalId('parentId'),
  body('clientId').optional().isString().isLength({ max: 64 }),
];

export const validateTaskUpdate = [
  ...validateTaskId,
  body('rev').isInt({ min: 1 }).withMessage('Reload the task and try again'),
  body('title').optional().isString(),
  body('description').optional().isString(),
  body('priority').optional().isIn(TASK_PRIORITIES).withMessage('Invalid priority'),
  body('status').optional().isIn(TASK_PICKABLE_STATUSES).withMessage('Invalid status'),
  body('dueOn').optional({ values: 'null' }).isString(),
  body('dueTime').optional({ values: 'null' }).isString().withMessage('Invalid due time'),
  body('startOn').optional({ values: 'null' }).isString(),
  body('tags').optional().isArray({ max: 10 }).withMessage('A task can have at most 10 tags'),
  body('tags.*').isString().withMessage('Invalid tag'),
  body('archived').optional().isBoolean().withMessage('Invalid archive flag'),
  body('estimateMinutes').optional({ values: 'null' }).isInt({ min: 1, max: 60000 }).withMessage('Enter an estimate between 1 minute and 1000 hours'),
  optionalId('assigneeId'),
  body('assigneeIds').optional().isArray({ min: 1, max: 30 }).withMessage('Keep between 1 and 30 people on a task'),
  body('assigneeIds.*').custom(isObjectId).withMessage('Invalid person'),
  optionalId('orderId'),
  optionalId('listId'),
  optionalId('projectId'),
  optionalId('projectListId'),
  optionalId('stageId'),
];

export const validateTaskFollowers = [
  ...validateTaskId,
  body('add').optional().isArray({ max: 50 }).withMessage('Add at most 50 followers'),
  body('add.*').custom(isObjectId).withMessage('Invalid person'),
  body('remove').optional().isArray({ max: 50 }).withMessage('Remove at most 50 followers'),
  body('remove.*').custom(isObjectId).withMessage('Invalid person'),
];

export const validateTaskBulk = [
  body('items').isArray({ min: 1, max: 50 }).withMessage('Pick between 1 and 50 tasks'),
  body('items.*.id').custom(isObjectId).withMessage('Invalid task id'),
  body('items.*.rev').isInt({ min: 1 }).withMessage('Reload the tasks and try again'),
  body('changes').isObject().withMessage('Pick what to change'),
  body('changes.status').optional().isIn(TASK_PICKABLE_STATUSES).withMessage('Invalid status'),
  body('changes.priority').optional().isIn(TASK_PRIORITIES).withMessage('Invalid priority'),
  body('changes.dueOn').optional({ values: 'null' }).isString(),
  body('changes.assigneeId').optional().custom(isObjectId).withMessage('Invalid person'),
  body('changes.archived').optional().isBoolean().withMessage('Invalid archive flag'),
  body('changes.addTags').optional().isArray({ max: 10 }).withMessage('At most 10 tags'),
  body('changes.addTags.*').isString().withMessage('Invalid tag'),
  body('changes.removeTags').optional().isArray({ max: 10 }).withMessage('At most 10 tags'),
  body('changes.removeTags.*').isString().withMessage('Invalid tag'),
];

export const validateCommentList = [
  ...validateTaskId,
  query('before').optional().custom(isObjectId).withMessage('Invalid page cursor'),
];

// JSON, or multipart when files are attached (then `mentions` is a JSON string).
export const validateCommentCreate = [
  ...validateTaskId,
  body('text').optional().isString().withMessage('Write a comment first'),
  body('clientId').optional().isString().isLength({ max: 64 }),
  body('mentions').optional().custom((v) => Array.isArray(v) || (typeof v === 'string' && v.length <= 2000)).withMessage('Invalid mentions'),
  ...uploadKeys('uploads'),
];

const commentParams = [...validateTaskId, param('commentId').custom(isObjectId).withMessage('Invalid comment')];
export const validateCommentId = commentParams;
export const validateCommentAssign = [
  ...commentParams,
  body('userId').custom((v) => v === null || (typeof v === 'string' && /^[a-f\d]{24}$/i.test(v))).withMessage('Pick who to assign it to'),
];
export const validateCommentResolve = [...commentParams, body('resolved').isBoolean().withMessage('Say whether it is resolved')];
/** GET /staff/tasks/month — the service checks each value; these only bound the input. */
export const validateMonth = [
  query('month').optional().matches(/^\d{4}-\d{2}$/).withMessage('Pick a month'),
  ...['group', 'who', 'status', 'priority', 'timing', 'sort'].map((f) => query(f).optional().isString().isLength({ max: 20 }).withMessage(`Invalid ${f}`)),
  query('place').optional().matches(/^(none|(list|folder|project):[a-f\d]{24})$/i).withMessage('Invalid list or project'),
  query('cursor').optional().isString().isLength({ max: 300 }).withMessage('Invalid page cursor'),
];
export const validateAssignedCommentList = [
  query('state').optional().isIn(['open', 'resolved']).withMessage('Invalid list'),
  query('before').optional().isMongoId().withMessage('Invalid page'),
];
export const validateOverview = [query('team').optional().isString().matches(/^[\w-]{1,40}$/).withMessage('Invalid team')];
export const validateCommentEdit = [...commentParams, body('text').isString().withMessage('Write the comment first')];
export const validateCommentReaction = [
  ...commentParams,
  body('emoji').isString().isLength({ min: 1, max: 32 }).withMessage('Pick an emoji'),
  body('on').optional().isBoolean().withMessage('Invalid reaction'),
];
export const validateTaskFileName = [...validateTaskId, param('name').isString().isLength({ min: 1, max: 120 }).withMessage('File not found')];

const itemParams = [...validateTaskId, param('itemId').custom(isObjectId).withMessage('Invalid step')];

export const validateTaskLinkAdd = [
  ...validateTaskId,
  body('kind').isIn(['waiting_on', 'blocking', 'related']).withMessage('Pick how the tasks are linked'),
  body('taskId').custom(isObjectId).withMessage('Pick a task'),
];
export const validateTaskLinkRemove = [
  ...validateTaskId,
  param('linkId').custom(isObjectId).withMessage('Invalid link'),
];
export const validateTaskLinkOptions = [
  ...validateTaskId,
  query('q').optional().isString().isLength({ max: 100 }).withMessage('Search is too long'),
];

export const validateChecklistAdd = [
  ...validateTaskId,
  body('text').isString().withMessage('Write the step first'),
  body('clientId').optional().isString().isLength({ max: 64 }),
];

export const validateChecklistUpdate = [
  ...itemParams,
  body('done').optional().isBoolean().withMessage('Invalid tick'),
  body('text').optional().isString(),
];

export const validateChecklistRemove = itemParams;

// Required clientId: a retry must find the sub-task its first attempt made.
export const validateStepToSubtask = [
  ...itemParams,
  body('clientId').isString().isLength({ min: 8, max: 64 }).withMessage('Reload the task and try again'),
  body('assigneeIds').optional().isArray({ max: 30 }).withMessage('Pick at most 30 people'),
  body('assigneeIds.*').custom(isObjectId).withMessage('Invalid person'),
];

export const validateInboxList = [
  query('state').optional().isIn(['all', 'unread']).withMessage('Invalid inbox filter'),
  query('cursor').optional().custom(isObjectId).withMessage('Invalid page cursor'),
];

export const validateInboxItem = [
  param('itemId').custom(isObjectId).withMessage('Inbox item not found'),
  body('state').isIn(INBOX_STATES).withMessage('Invalid inbox state'),
];

export const validateInboxReadAll = [
  body('upTo').custom(isObjectId).withMessage('Reload the inbox and try again'),
];

// ── Time ────────────────────────────────────────────────────────────────────

export const validateTimeList = [
  param('id').custom(isObjectId).withMessage('Invalid task id'),
  query('cursor').optional().custom(isObjectId).withMessage('Invalid page cursor'),
];

export const validateTimeAdd = [
  param('id').custom(isObjectId).withMessage('Invalid task id'),
  body('minutes').isInt({ min: 1, max: 24 * 60 }).withMessage('Enter between 1 minute and 24 hours'),
  body('on').isString().withMessage('Pick a date'),
  body('note').optional({ values: 'null' }).isString().isLength({ max: 200 }).withMessage('Keep the note under 200 characters'),
  body('clientId').optional().isString().isLength({ max: 64 }),
];

export const validateTimeEntry = [
  param('id').custom(isObjectId).withMessage('Invalid task id'),
  param('entryId').custom(isObjectId).withMessage('Time entry not found'),
];

export const validateTimeEdit = [
  ...validateTimeEntry,
  body('minutes').optional().isInt({ min: 1, max: 24 * 60 }).withMessage('Enter between 1 minute and 24 hours'),
  body('on').optional().isString().withMessage('Pick a date'),
  body('note').optional({ values: 'null' }).isString().isLength({ max: 200 }).withMessage('Keep the note under 200 characters'),
];

// Folders and lists of a space (services/staffTaskListService.js).
export const validateSpaceRead = [
  query('team').optional().isIn(STAFF_TEAM_VALUES).withMessage('Invalid team'),
];
export const validateListItemCreate = [
  body('team').optional().isIn(STAFF_TEAM_VALUES).withMessage('Invalid team'),
  body('kind').isIn(['folder', 'list']).withMessage('Make a folder or a list'),
  body('name').isString().withMessage('Give it a name'),
  body('colour').optional().isString().isLength({ max: 20 }),
  optionalId('folderId'),
];
export const validateListItemId = [param('itemId').custom(isObjectId).withMessage('Invalid folder or list')];
export const validateListItemUpdate = [
  ...validateListItemId,
  body('rev').isInt({ min: 1 }).withMessage('Reload and try again'),
  body('name').optional().isString(),
  body('colour').optional().isString().isLength({ max: 20 }),
  optionalId('folderId'),
];

// Projects (services/staffProjectService.js cleans and checks every field itself).
export const validateProjectList = [
  query('state').optional().isIn(['active', 'archived']).withMessage('Invalid state'),
  query('cursor').optional().isString().isLength({ max: 200 }).withMessage('Invalid page cursor'),
];
export const validateProjectId = [param('projectId').custom(isObjectId).withMessage('Invalid project')];
const projectFields = [
  body('description').optional().isString().isLength({ max: 20000 }).withMessage('The description is too long — please split it into two.'),
  body('colour').optional().isString().isLength({ max: 20 }),
  body('startOn').optional({ values: 'null' }).isString().isLength({ max: 10 }),
  body('dueOn').optional({ values: 'null' }).isString().isLength({ max: 10 }),
  optionalId('ownerId'),
  body('memberIds').optional().isArray({ max: 60 }).withMessage('Members must be a list'),
  body('memberIds.*').optional().custom(isObjectId).withMessage('Invalid member'),
  // Lists and statuses inside the project; names, kinds and limits are checked by the service.
  body('lists').optional().isArray({ max: 40 }).withMessage('Lists must be a list'),
  body('lists.*.id').optional({ values: 'null' }).custom(isObjectId).withMessage('Invalid list'),
  body('lists.*.name').optional().isString().isLength({ max: 200 }),
  body('statuses').optional().isArray({ max: 40 }).withMessage('Statuses must be a list'),
  body('statuses.*.id').optional({ values: 'null' }).custom(isObjectId).withMessage('Invalid status'),
  body('statuses.*.name').optional().isString().isLength({ max: 200 }),
  body('statuses.*.colour').optional().isString().isLength({ max: 20 }),
  body('statuses.*.type').optional().isIn(['todo', 'in_progress', 'done']).withMessage('Invalid status kind'),
];
export const validateProjectCreate = [
  body('name').isString().withMessage('Give the project a name'),
  body('clientId').optional().isString().isLength({ max: 64 }),
  optionalId('templateId'),
  ...projectFields,
];
export const validateProjectUpdate = [
  ...validateProjectId,
  body('rev').isInt({ min: 1 }).withMessage('Reload and try again'),
  body('name').optional().isString(),
  body('statusOverride').optional({ values: 'null' }).isIn(['auto', 'on_track', 'at_risk', 'late', 'done']).withMessage('Invalid status'),
  body('archived').optional().isBoolean().withMessage('Invalid value'),
  ...projectFields,
];

export const validateJobTemplateId = [param('templateId').custom(isObjectId).withMessage('Invalid template')];
export const validateJobTemplateSave = [
  ...validateProjectId,
  body('name').isString().isLength({ max: 200 }).withMessage('Give the template a name'),
];

export const validateDueApproval = [
  ...validateTaskId,
  body('rev').isInt().withMessage('Reload the task and try again'),
  body('decision').isIn(['approve', 'reject']).withMessage('Pick approve or reject'),
  body('note').optional({ values: 'null' }).isString().isLength({ max: 500 }).withMessage('Keep the note under 500 characters'),
];

const ymd = /^\d{4}-\d{2}-\d{2}$/;
const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;

export const validateAskNewDate = [
  ...validateTaskId,
  body('rev').isInt().withMessage('Reload the task and try again'),
  body('reason').isString().isLength({ min: 1, max: 40 }).withMessage('Pick a reason'),
  body('note').isString().isLength({ max: 500 }).withMessage('Keep it under 500 characters'),
  body('dueOn').isString().matches(ymd).withMessage('Pick the new date'),
  body('dueTime').optional({ values: 'falsy' }).isString().matches(hhmm).withMessage('Pick a valid time'),
];

export const validateDecideNewDate = [
  ...validateTaskId,
  body('rev').isInt().withMessage('Reload the task and try again'),
  body('decision').isIn(['approve', 'reject']).withMessage('Pick approve or reject'),
  body('note').optional({ values: 'null' }).isString().isLength({ max: 500 }).withMessage('Keep the note under 500 characters'),
  body('dueOn').optional({ values: 'falsy' }).isString().matches(ymd).withMessage('Pick a valid date'),
  body('dueTime').optional({ values: 'falsy' }).isString().matches(hhmm).withMessage('Pick a valid time'),
];

export const validateTaskRules = [
  body('approvalAfterDays').optional().isInt({ min: 0, max: 365 }).withMessage('Days must be 0 to 365'),
  body('maxDays').optional().isObject().withMessage('Pick the limits for each priority'),
  ...TASK_PRIORITIES.map((p) => body(`maxDays.${p}`).optional().isInt({ min: 0, max: 365 }).withMessage('Days must be 0 to 365')),
];

// Project updates (services/staffProjectUpdateService.js cleans text and checks files itself).
export const validateProjectUpdateList = [
  ...validateProjectId,
  query('before').optional().custom(isObjectId).withMessage('Invalid page cursor'),
  query('cursor').optional().custom(isObjectId).withMessage('Invalid page cursor'),
  query('sort').optional().isIn(['newest', 'oldest']).withMessage('Invalid sort'),
  query('q').optional().isString().isLength({ max: 100 }).withMessage('Search for at most 100 characters'),
  query('author').optional().custom((v) => v === 'me' || isObjectId(v)).withMessage('Invalid author'),
  query('media').optional().isIn(['0', '1', 'true', 'false']).withMessage('Invalid value'),
  query('from').optional().isDate({ format: 'YYYY-MM-DD', strictMode: true }).withMessage('Pick dates as YYYY-MM-DD'),
  query('to').optional().isDate({ format: 'YYYY-MM-DD', strictMode: true }).withMessage('Pick dates as YYYY-MM-DD'),
];
export const validateProjectUpdateCreate = [
  ...validateProjectId,
  body('text').optional().isString().withMessage('Write an update first'),
  body('clientId').optional().isString().isLength({ max: 64 }),
  ...uploadKeys('uploads'),
];
const uploadTargetFiles = [
  body('files').isArray({ min: 1, max: 10 }).withMessage('Attach 1 to 10 files'),
  body('files.*.name').isString().isLength({ min: 1, max: 200 }).withMessage('Invalid file name'),
  body('files.*.type').optional({ values: 'falsy' }).isString().isLength({ max: 100 }),
  body('files.*.size').isInt({ min: 1 }).withMessage('Invalid file size'),
];
export const validateProjectUploadTargets = [...validateProjectId, ...uploadTargetFiles];
export const validateTaskUploadTargets = [...validateTaskId, ...uploadTargetFiles];
export const validateTaskFilesAdd = [...validateTaskId, ...uploadKeys('uploads')];
export const validateProjectUpdateId = [
  ...validateProjectId,
  param('updateId').custom(isObjectId).withMessage('Invalid update'),
];
export const validateProjectUpdateEdit = [
  ...validateProjectId,
  param('updateId').custom(isObjectId).withMessage('Invalid update'),
  body('rev').isInt({ min: 0 }).withMessage('Reload and try again'),
  body('text').optional().isString(),
  body('keep').optional().isArray({ max: 10 }),
  body('keep.*').optional().isString().isLength({ max: 140 }),
  ...uploadKeys('uploads'),
];
export const validateProjectFileName = [
  ...validateProjectId,
  param('name').isString().isLength({ min: 1, max: 140 }).withMessage('Invalid file'),
];
