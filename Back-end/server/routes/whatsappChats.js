import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import {
  canSeeChats, summary, listChats, getChat, pauseChat, resumeChat,
} from '../services/rexa/chatPanelService.js';

/**
 * Customer WhatsApp chats for staff (/api/v1/staff/whatsapp-chats): what customers
 * wrote, what the assistant sent or only drafted, and Pause / Resume.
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

// GET /staff/whatsapp-chats?filter=needs_human&cursor=… — newest first, cursor-paginated
router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listChats({ filter: req.query.filter, cursor: req.query.cursor, limit: req.query.limit })) });
}));

// GET /staff/whatsapp-chats/:phone — one conversation
router.get('/:phone', asyncHandler(async (req, res) => {
  const chat = await getChat(req.params.phone);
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

export default router;
