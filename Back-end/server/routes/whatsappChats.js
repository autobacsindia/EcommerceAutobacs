import express from 'express';
import { addChatResolveRoutes } from './leadResolve.js';
import multer from 'multer';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit, whatsappReplyRateLimit, whatsappTranslateRateLimit } from '../middleware/rateLimitMiddleware.js';
import {
  canSeeChats, canHideChats, summary, listChats, getChat, pauseChat, resumeChat, setChatHidden, mayReply,
} from '../services/rexa/chatPanelService.js';
import { sendStaffReply, listReplyTemplates, PHOTO_MAX_BYTES } from '../services/rexa/staffReplyService.js';
import { getMessageMedia, MediaUnavailable } from '../services/rexa/chatMediaService.js';
import { translateMessage, translateReply, TranslateRefused } from '../services/rexa/translateService.js';
import { catchUp } from '../services/rexa/catchUpService.js';
import conversations from '../repositories/whatsappConversationRepository.js';
import { toE164India } from '../utils/identity.js';
import { moveChat, chatPeople, waplifyAgentLinks, linkWaplifyAgent } from '../services/rexa/chatOwnerService.js';

/**
 * Customer WhatsApp chats for staff (/api/v1/staff/whatsapp-chats): what customers
 * wrote, what the assistant sent or only drafted, Pause / Resume, and the salesperson's
 * own reply (free text inside 24 hours, an approved template after).
 *
 * Mounted in routes/index.js BEFORE the /staff router, so it carries its own gate:
 * a valid session (401), active staff or the admin (403), and then the admin or the
 * GTM team only (403) — these chats hold customers' phone numbers.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
router.use((req, res, next) => {
  if (!canSeeChats(req.user)) {
    return res.status(403).json({ success: false, message: 'WhatsApp chats are for the GTM team and the admin' });
  }
  // Customer conversations: never cached by a browser or the edge.
  res.set('Cache-Control', 'private, no-store');
  return next();
});

const notFound = (res) => res.status(404).json({ success: false, message: 'Chat not found' });

// GET /staff/whatsapp-chats/summary — is the assistant on, how many chats need a person
router.get('/summary', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await summary()) });
}));

// GET /staff/whatsapp-chats?filter=needs_human|mine|hidden&q=…&cursor=… — newest first, cursor-paginated
// (q: the search box — a full number, or part of a name / number)
// (hidden: the admin and the GTM head only)
router.get('/', asyncHandler(async (req, res) => {
  if (req.query.filter === 'hidden' && !canHideChats(req.user)) {
    return res.status(403).json({ success: false, message: 'Only the GTM head or the admin can see hidden chats' });
  }
  res.json({ success: true, ...(await listChats({
    filter: req.query.filter, cursor: req.query.cursor, limit: req.query.limit, user: req.user,
    q: typeof req.query.q === 'string' ? req.query.q : '',
  })) });
  return undefined;
}));

// GET /staff/whatsapp-chats/templates[?fresh=1] — approved templates for a chat past
// 24 hours, and the ones that exist but cannot be sent here (with why). fresh=1 is the
// "Refresh list" button: re-reads Waplify (at most every 15 s).
// (before /:phone, which would otherwise take "templates" for a number)
router.get('/templates', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listReplyTemplates({ fresh: req.query.fresh === '1' })) });
}));

// GET /staff/whatsapp-chats/people — who the GTM head / admin can move a chat to
router.get('/people', asyncHandler(async (req, res) => {
  res.json({ success: true, people: await chatPeople(req.user) });
}));

// GET /staff/whatsapp-chats/waplify-agents — GTM head / admin: Waplify agents and who is linked
router.get('/waplify-agents', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await waplifyAgentLinks(req.user)) });
}));

// PUT /staff/whatsapp-chats/waplify-agents/:userId { agentId | null } — link / unlink (409 if taken)
router.put('/waplify-agents/:userId', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await linkWaplifyAgent(req.user, req.params.userId, req.body?.agentId ?? null)) });
}));

// GET /staff/whatsapp-chats/:phone — one conversation
router.get('/:phone', asyncHandler(async (req, res) => {
  const chat = await getChat(req.params.phone, { user: req.user });
  return chat ? res.json({ success: true, chat }) : notFound(res);
}));

// POST /staff/whatsapp-chats/:phone/pause — a person takes the chat
// Only someone who may reply on it: its owner, the GTM head, the admin (or anyone in
// GTM while nobody owns it) — so a colleague cannot hand someone else's chat to the AI.
const mayActOn = async (req, res) => {
  const allowed = await mayReply(req.params.phone, req.user);
  if (allowed === null) { notFound(res); return false; }
  if (!allowed) {
    res.status(403).json({ success: false, message: 'Only the person handling this chat, the GTM head or the admin can do this' });
    return false;
  }
  return true;
};

router.post('/:phone/pause', asyncHandler(async (req, res) => {
  if (!(await mayActOn(req, res))) return undefined;
  const chat = await pauseChat(req.params.phone, req.user);
  return chat ? res.json({ success: true, chat }) : notFound(res);
}));

// POST /staff/whatsapp-chats/:phone/resume — give it back to the assistant
router.post('/:phone/resume', asyncHandler(async (req, res) => {
  if (!(await mayActOn(req, res))) return undefined;
  const chat = await resumeChat(req.params.phone, req.user);
  return chat ? res.json({ success: true, chat }) : notFound(res);
}));

// POST /staff/whatsapp-chats/:phone/hide | /unhide — off the list until the customer
// writes again (nothing is deleted). Admin and the GTM head only.
for (const [path, hidden] of [['hide', true], ['unhide', false]]) {
  router.post(`/:phone/${path}`, asyncHandler(async (req, res) => {
    if (!canHideChats(req.user)) {
      return res.status(403).json({ success: false, message: 'Only the GTM head or the admin can hide a chat' });
    }
    const chat = await setChatHidden(req.params.phone, hidden, req.user);
    return chat ? res.json({ success: true, chat }) : notFound(res);
  }));
}

// POST /staff/whatsapp-chats/:phone/reply { text } | { template, params[] }, clientKey
// — send to the customer. 200 sent / shadow / duplicate; 502 when WhatsApp refused it
// (the chat comes back with the failed message and why).
router.post('/:phone/reply', whatsappReplyRateLimit, asyncHandler(async (req, res) => {
  const body = req.body || {};
  const result = await sendStaffReply(req.params.phone, req.user, {
    text: body.text, template: body.template, params: body.params, clientKey: body.clientKey,
  });
  if (result.outcome === 'failed') {
    return res.status(502).json({ success: false, message: result.reason, outcome: result.outcome, checking: !!result.checking, chat: result.chat });
  }
  return res.json({ success: true, outcome: result.outcome, chat: result.chat });
}));

// One photo per send, in memory (5 MB). The bytes are checked again in the service
// (JPEG/PNG by their first bytes), so this only turns multer's errors into plain 400s.
const uploadPhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PHOTO_MAX_BYTES, files: 1, fields: 5, fieldSize: 8 * 1024 },
}).single('photo');
const readPhoto = (req, res, next) => uploadPhoto(req, res, (err) => {
  if (!err) return next();
  if (!(err instanceof multer.MulterError)) return next(err);
  const message = err.code === 'LIMIT_FILE_SIZE' ? 'The photo is too large (5 MB at most).' : 'Attach one photo.';
  return res.status(400).json({ success: false, message });
});

// POST /staff/whatsapp-chats/:phone/reply-photo — multipart: photo (JPEG/PNG ≤ 5 MB),
// caption?, clientKey. Same rules and answers as /reply (24-hour window, STOP, send once).
router.post('/:phone/reply-photo', whatsappReplyRateLimit, readPhoto, asyncHandler(async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: 'Attach one photo.' });
  const result = await sendStaffReply(req.params.phone, req.user, {
    text: req.body?.caption, clientKey: req.body?.clientKey, photo: { buffer: req.file.buffer },
  });
  if (result.outcome === 'failed') {
    return res.status(502).json({ success: false, message: result.reason, outcome: result.outcome, checking: !!result.checking, chat: result.chat });
  }
  return res.json({ success: true, outcome: result.outcome, chat: result.chat });
}));

// GET /staff/whatsapp-chats/:phone/messages/:messageId/media — the photo / voice note /
// file on that message. 404 none; 410 Waplify's link no longer works (open it there).
router.get('/:phone/messages/:messageId/media', asyncHandler(async (req, res) => {
  let media;
  try {
    media = await getMessageMedia(req.params.phone, req.params.messageId);
  } catch (err) {
    if (err instanceof MediaUnavailable) {
      return res.status(410).json({ success: false, message: 'This file is no longer available here. Open the chat in Waplify to see it.' });
    }
    throw err;
  }
  if (!media) return res.status(404).json({ success: false, message: 'No photo or file on this message' });
  res.set({
    'Content-Type': media.contentType,
    'Content-Length': String(media.buffer.length),
    // Private to this browser for an hour (the chat polls; never re-download a photo
    // on every poll). Never on a shared cache.
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${media.inline ? 'inline' : 'attachment'}; filename="${media.filename}"`,
    'Content-Security-Policy': "default-src 'none'; sandbox",
  });
  return res.send(media.buffer);
}));

const translated = (handler) => asyncHandler(async (req, res) => {
  try {
    return await handler(req, res);
  } catch (err) {
    if (err instanceof TranslateRefused) return res.status(err.status).json({ success: false, message: err.message });
    throw err;
  }
});

// POST /staff/whatsapp-chats/:phone/messages/:messageId/translate — that message in
// English (kept on the message, so a second press costs nothing)
router.post('/:phone/messages/:messageId/translate', whatsappTranslateRateLimit, translated(async (req, res) => {
  const result = await translateMessage(req.params.phone, req.params.messageId, req.user);
  if (!result) return res.status(404).json({ success: false, message: 'Message not found' });
  return res.json({ success: true, ...result });
}));

// POST /staff/whatsapp-chats/:phone/translate-reply { text, language } — the reply in
// the customer's language, for the salesperson to check. Sends NOTHING.
router.post('/:phone/translate-reply', whatsappTranslateRateLimit, translated(async (req, res) => {
  const may = await mayReply(req.params.phone, req.user);
  if (may === null) return notFound(res);
  if (!may) return res.status(403).json({ success: false, message: 'Only the chat\'s owner, the GTM head or the admin can reply here' });
  return res.json({ success: true, ...(await translateReply(req.body?.text, req.body?.language, req.user)) });
}));

// POST /staff/whatsapp-chats/:phone/catch-up — what was discussed, promised and is pending
// (kept on the chat, so a second press with nothing new costs nothing). Sends NOTHING.
router.post('/:phone/catch-up', whatsappTranslateRateLimit, translated(async (req, res) => {
  const result = await catchUp(conversations, toE164India(req.params.phone), req.user);
  return result ? res.json({ success: true, catchUp: result }) : notFound(res);
}));

// POST /staff/whatsapp-chats/:phone/owner { userId } — the GTM head or admin moves a chat
router.post('/:phone/owner', asyncHandler(async (req, res) => {
  const chat = await moveChat(req.params.phone, req.user, req.body?.userId);
  return res.json({ success: true, chat });
}));

// GET/POST …/:id/resolve { reason, note?, lastInboundAt? } | POST …/:id/reopen
addChatResolveRoutes(router, 'whatsapp');

export default router;
