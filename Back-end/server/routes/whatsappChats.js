import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit, whatsappReplyRateLimit } from '../middleware/rateLimitMiddleware.js';
import {
  canSeeChats, summary, listChats, getChat, pauseChat, resumeChat,
} from '../services/rexa/chatPanelService.js';
import { sendStaffReply, listReplyTemplates } from '../services/rexa/staffReplyService.js';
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

// GET /staff/whatsapp-chats?filter=needs_human|mine&cursor=… — newest first, cursor-paginated
router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listChats({
    filter: req.query.filter, cursor: req.query.cursor, limit: req.query.limit, user: req.user,
  })) });
}));

// GET /staff/whatsapp-chats/templates — approved templates for a chat past 24 hours
// (before /:phone, which would otherwise take "templates" for a number)
router.get('/templates', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listReplyTemplates()) });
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
router.post('/:phone/pause', asyncHandler(async (req, res) => {
  const chat = await pauseChat(req.params.phone, req.user);
  return chat ? res.json({ success: true, chat }) : notFound(res);
}));

// POST /staff/whatsapp-chats/:phone/resume — give it back to the assistant
router.post('/:phone/resume', asyncHandler(async (req, res) => {
  const chat = await resumeChat(req.params.phone, req.user);
  return chat ? res.json({ success: true, chat }) : notFound(res);
}));

// POST /staff/whatsapp-chats/:phone/reply { text } | { template, params[] }, clientKey
// — send to the customer. 200 sent / shadow / duplicate; 502 when WhatsApp refused it
// (the chat comes back with the failed message and why).
router.post('/:phone/reply', whatsappReplyRateLimit, asyncHandler(async (req, res) => {
  const body = req.body || {};
  const result = await sendStaffReply(req.params.phone, req.user, {
    text: body.text, template: body.template, params: body.params, clientKey: body.clientKey,
  });
  if (result.outcome === 'failed') {
    return res.status(502).json({ success: false, message: result.reason, outcome: result.outcome, chat: result.chat });
  }
  return res.json({ success: true, outcome: result.outcome, chat: result.chat });
}));

// POST /staff/whatsapp-chats/:phone/owner { userId } — the GTM head or admin moves a chat
router.post('/:phone/owner', asyncHandler(async (req, res) => {
  const chat = await moveChat(req.params.phone, req.user, req.body?.userId);
  return res.json({ success: true, chat });
}));

export default router;
