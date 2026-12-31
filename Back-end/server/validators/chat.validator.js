import { body, param, query } from 'express-validator';
import { MESSAGE_MAX_LENGTH, SPACE_DESCRIPTION_MAX, messageTooLong } from '../config/chatLimits.js';

const isObjectId = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);

export const validateChannelIdParam = [
  param('id').custom(isObjectId).withMessage('Invalid channel id'),
];

export const validateMessageIdParam = [
  param('id').custom(isObjectId).withMessage('Invalid message id'),
];

/** Editing your own message: the new text only. The service rejects an empty one. */
export const validateEditMessage = [
  param('id').custom(isObjectId).withMessage('Invalid message id'),
  body('text').exists().withMessage('Text is required')
    .bail().isString().withMessage('Text must be text')
    .bail().isLength({ max: MESSAGE_MAX_LENGTH }).withMessage(messageTooLong()),
];

/** A reaction: which emoji, and whether it should be on. The service checks it is one emoji. */
export const validateReaction = [
  param('id').custom(isObjectId).withMessage('Invalid message id'),
  body('emoji').isString().withMessage('Pick an emoji')
    .bail().isLength({ min: 1, max: 32 }).withMessage('Pick an emoji'),
  body('on').optional().isBoolean({ strict: true }).withMessage('on must be true or false'),
];

/** A new poll. Shape only here — chatService.cleanPoll owns the real rules (2–12 options, no duplicates). */
export const validateCreatePoll = [
  param('id').custom(isObjectId).withMessage('Invalid channel id'),
  body('question').isString().withMessage('Type a question for the poll')
    .bail().isLength({ min: 1, max: 300 }).withMessage('A poll question can be up to 300 characters'),
  body('options').isArray({ min: 2, max: 12 }).withMessage('A poll needs 2 to 12 options'),
  body('options.*').isString().isLength({ max: 100 }).withMessage('Each option can be up to 100 characters'),
  body('multiple').optional().isBoolean({ strict: true }).withMessage('multiple must be true or false'),
  body('clientId').optional().isString().matches(/^[A-Za-z0-9_-]{8,64}$/).withMessage('Invalid client id'),
];

/** A vote: the caller's whole choice. An empty list takes the vote back. */
export const validatePollVote = [
  param('id').custom(isObjectId).withMessage('Invalid message id'),
  body('optionIds').isArray({ max: 12 }).withMessage('Pick options from the poll'),
  body('optionIds.*').isString().isLength({ min: 1, max: 4 }).withMessage('Pick options from the poll'),
];

/** A conversation's notification setting, for the signed-in person. */
export const validateNotify = [
  param('id').custom(isObjectId).withMessage('Invalid channel id'),
  body('notify').isIn(['all', 'mentions', 'off']).withMessage('Choose all, mentions or off'),
];

/** Mute a conversation until a time; null un-mutes. */
export const validateMute = [
  param('id').custom(isObjectId).withMessage('Invalid channel id'),
  body('until').custom((v) => v === null || (typeof v === 'string' && !Number.isNaN(Date.parse(v)))).withMessage('Choose until when'),
];

/** Star or un-star a message, for me. */
export const validateStar = [
  param('id').custom(isObjectId).withMessage('Invalid message id'),
  body('on').optional().isBoolean({ strict: true }).withMessage('on must be true or false'),
];

/** A page of my starred messages. */
export const validateStarredPage = [
  query('before').optional().custom(isObjectId).withMessage('Invalid cursor'),
  query('limit').optional().isInt({ min: 1, max: 50 }).withMessage('Limit must be 1–50'),
];
// The Mentions view pages the same way (id cursor, at most 50).
export const validateMentionsPage = validateStarredPage;

// The Threads list: cursor is "<lastActivityAt ms>_<id>".
export const validateThreadsPage = [
  query('before').optional().matches(/^\d{1,15}_[a-f0-9]{24}$/).withMessage('Invalid cursor'),
  query('limit').optional().isInt({ min: 1, max: 50 }).withMessage('Limit must be 1–50'),
];

/** Forward a message into a conversation. */
export const validateForward = [
  param('id').custom(isObjectId).withMessage('Invalid message id'),
  body('channelId').custom(isObjectId).withMessage('Choose a conversation'),
  body('clientId').optional().isString().matches(/^[A-Za-z0-9_-]{8,64}$/).withMessage('Invalid client id'),
];

/** Pin or unpin a message in its conversation. */
export const validatePin = [
  param('id').custom(isObjectId).withMessage('Invalid message id'),
  body('on').optional().isBoolean({ strict: true }).withMessage('on must be true or false'),
];

/** My chat status: a short line, optionally until a time. */
export const validateStatus = [
  body('text').isString().withMessage('Write a status').bail().isLength({ max: 200 }).withMessage('Status is too long'),
  body('until').optional({ values: 'null' }).isISO8601().withMessage('Invalid date'),
];

/** A conversation's Google Meet link (null clears it). The service checks it is a Meet link. */
export const validateMeet = [
  param('id').custom(isObjectId).withMessage('Invalid channel id'),
  body('url').optional({ values: 'null' }).isString().isLength({ max: 120 }).withMessage('Invalid link'),
];

export const validateMessagePage = [
  query('before').optional().isInt({ min: 1 }).withMessage('Invalid cursor'),
  query('after').optional().isInt({ min: 0 }).withMessage('Invalid cursor'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be 1-100'),
];

export const validateSendMessage = [
  // A message may be text, files, or both — the service rejects a truly empty one.
  body('text').optional({ values: 'falsy' }).isString().isLength({ max: MESSAGE_MAX_LENGTH }).withMessage(messageTooLong()),
  body('clientId').optional().isString().matches(/^[A-Za-z0-9_-]{8,64}$/).withMessage('Invalid client id'),
  body('threadRoot').optional({ values: 'falsy' }).custom(isObjectId).withMessage('Invalid thread'),
  body('quoteId').optional({ values: 'falsy' }).custom(isObjectId).withMessage('Invalid quoted message'),
  // Keys of files the browser uploaded straight to storage (POST /chat/channels/:id/uploads).
  body('uploads').optional().isArray({ max: 20 }).withMessage('Attach at most 20 files'),
  body('uploads.*').optional().isString().isLength({ max: 300 }).withMessage('Invalid file'),
];

export const validateChatUploadTargets = [
  param('id').custom(isObjectId).withMessage('Invalid conversation'),
  body('files').isArray({ min: 1, max: 20 }).withMessage('Attach 1 to 20 files'),
  body('files.*.name').isString().isLength({ min: 1, max: 255 }).withMessage('Invalid file name'),
  body('files.*.type').optional({ values: 'falsy' }).isString().isLength({ max: 255 }),
  body('files.*.size').isInt({ min: 1 }).withMessage('Invalid file size'),
];

export const validateThreadPage = [
  param('id').custom(isObjectId).withMessage('Invalid thread id'),
  query('after').optional().isInt({ min: 0 }).withMessage('Invalid cursor'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be 1-100'),
];

export const validateFilePage = [
  query('before').optional().isISO8601().withMessage('Invalid cursor'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be 1-100'),
];

export const validateOrderPick = [
  query('q').optional().isString().isLength({ max: 80 }),
];

export const validateMarkRead = [
  body('seq').isInt({ min: 0 }).withMessage('Invalid position'),
  body('part').optional().isIn(['chat', 'updates', 'all']).withMessage('Invalid part'),
];

export const validateCreateSpace = [
  body('name').isString().isLength({ min: 2, max: 60 }).withMessage('Space name must be 2-60 characters'),
  body('description').optional().isString().isLength({ max: SPACE_DESCRIPTION_MAX })
    .withMessage(`The description is too long (max ${SPACE_DESCRIPTION_MAX.toLocaleString('en-IN')} characters).`),
  body('whoJoins').optional().isIn(['invite', 'ask', 'open']).withMessage('Choose who can join'),
  body('memberIds').optional().isArray({ max: 200 }),
  body('memberIds.*').optional().custom(isObjectId).withMessage('Invalid member id'),
];

/** Rename or describe a group, or change who may post / edit: at least one. */
export const validateUpdateSpace = [
  param('id').custom(isObjectId).withMessage('Invalid channel id'),
  body('name').optional().isString().isLength({ min: 2, max: 60 }).withMessage('Group name must be 2-60 characters'),
  body('description').optional().isString().isLength({ max: SPACE_DESCRIPTION_MAX })
    .withMessage(`The description is too long (max ${SPACE_DESCRIPTION_MAX.toLocaleString('en-IN')} characters).`),
  body('whoPosts').optional().isIn(['everyone', 'admins']).withMessage('Choose everyone or admins'),
  body('whoEdits').optional().isIn(['everyone', 'admins']).withMessage('Choose everyone or admins'),
  body('whoJoins').optional().isIn(['invite', 'ask', 'open']).withMessage('Choose who can join'),
  body().custom((b) => ['name', 'description', 'whoPosts', 'whoEdits', 'whoJoins'].some((k) => b?.[k] !== undefined)).withMessage('Nothing to change'),
];

/** Make a member a group admin (default), or with on: false step them down. */
export const validateGroupAdmin = [
  param('id').custom(isObjectId).withMessage('Invalid channel id'),
  param('userId').custom(isObjectId).withMessage('Invalid person'),
  body('on').optional().isBoolean({ strict: true }).withMessage('on must be true or false'),
];

/** Let someone who asked into the group, or not. */
export const validateJoinAnswer = [
  param('id').custom(isObjectId).withMessage('Invalid channel id'),
  param('userId').custom(isObjectId).withMessage('Invalid person'),
  body('accept').isBoolean({ strict: true }).withMessage('accept must be true or false'),
];

export const validateHandOver = [
  param('id').custom(isObjectId).withMessage('Invalid channel id'),
  body('userId').custom(isObjectId).withMessage('Choose who to hand over to'),
];

/** One person (a DM) or a few (a group conversation, up to 7 others). */
export const validateOpenDm = [
  body('userId').optional().custom(isObjectId).withMessage('Invalid person'),
  body('userIds').optional().isArray({ min: 1, max: 7 }).withMessage('Choose 1 to 7 people'),
  body('userIds.*').optional().custom(isObjectId).withMessage('Invalid person'),
  body().custom((b) => !!(b?.userId || (Array.isArray(b?.userIds) && b.userIds.length))).withMessage('Choose who to message'),
];

// POST /chat/channels/:id/typing { threadRoot? }
export const validateTyping = [
  ...validateChannelIdParam,
  body('threadRoot').optional({ values: 'null' }).custom(isObjectId).withMessage('Invalid thread'),
];

// ── calls (services/chatCallService.js checks membership and state) ─────────
const deviceId = () => body('deviceId').isString().matches(/^[A-Za-z0-9_-]{8,64}$/).withMessage('Invalid device');

export const validateStartCall = [
  ...validateChannelIdParam,
  deviceId(),
  body('media').optional().isIn(['audio', 'video']).withMessage('Invalid call type'),
];

export const validateCallIdParam = [
  param('id').custom(isObjectId).withMessage('Invalid call id'),
];

export const validateCallDevice = [...validateCallIdParam, deviceId()];

export const validateCallHistory = [
  query('before').optional().custom(isObjectId).withMessage('Invalid cursor'),
  query('limit').optional().isInt({ min: 1, max: 50 }).withMessage('limit must be 1–50').toInt(),
];

export const validateCallSignal = [
  ...validateCallIdParam,
  deviceId(),
  body('kind').isIn(['offer', 'answer', 'candidates']).withMessage('Invalid signal'),
  body('data').exists({ values: 'null' }).withMessage('Invalid signal'),
];
