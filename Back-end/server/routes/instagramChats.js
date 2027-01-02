import express from 'express';
import { addChatResolveRoutes } from './leadResolve.js';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit, whatsappReplyRateLimit, whatsappTranslateRateLimit } from '../middleware/rateLimitMiddleware.js';
import { canSeeChats } from '../services/rexa/chatPanelService.js';
import { catchUp } from '../services/rexa/catchUpService.js';
import { TranslateRefused } from '../services/rexa/translateService.js';
import conversations from '../repositories/instagramConversationRepository.js';
import { chatPeople } from '../services/rexa/chatOwnerService.js';
import {
  chatIdFromParam, dmSummary, getDm, moveDm, pauseDm, resumeDm, sendDmReply, setDmHidden,
} from '../services/instagram/dmPanelService.js';

/**
 * Instagram chats for staff (/api/v1/staff/instagram-chats). The list is the sales inbox
 * (/staff/sales-inbox?tab=instagram). The admin and the GTM team only, like WhatsApp.
 * Mounted BEFORE the /staff router, so it carries its own gate.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
router.use((req, res, next) => {
  if (!canSeeChats(req.user)) {
    return res.status(403).json({ success: false, message: 'Instagram chats are for the GTM team and the admin' });
  }
  res.set('Cache-Control', 'private, no-store');
  return next();
});

// GET …/summary — is the AI on, and its waits
router.get('/summary', (req, res) => res.json({ success: true, ...dmSummary() }));

// GET …/people — who the GTM head / admin can move a chat to
router.get('/people', asyncHandler(async (req, res) => {
  res.json({ success: true, people: await chatPeople(req.user) });
}));

// GET …/:id — one chat
router.get('/:id', asyncHandler(async (req, res) => {
  const id = chatIdFromParam(req.params.id);
  const chat = id ? await getDm(id, { user: req.user }) : null;
  return chat ? res.json({ success: true, chat }) : res.status(404).json({ success: false, message: 'Chat not found' });
}));

// POST …/:id/pause | resume | hide | unhide | owner { userId }
const ACTIONS = {
  pause: (id, user) => pauseDm(id, user),
  resume: (id, user) => resumeDm(id, user),
  hide: (id, user) => setDmHidden(id, true, user),
  unhide: (id, user) => setDmHidden(id, false, user),
  owner: (id, user, body) => moveDm(id, user, body?.userId),
};
for (const [name, act] of Object.entries(ACTIONS)) {
  router.post(`/:id/${name}`, asyncHandler(async (req, res) => {
    res.json({ success: true, chat: await act(chatIdFromParam(req.params.id), req.user, req.body) });
  }));
}

// POST …/:id/catch-up — what was discussed, promised and is pending. Sends NOTHING.
router.post('/:id/catch-up', whatsappTranslateRateLimit, asyncHandler(async (req, res) => {
  try {
    const result = await catchUp(conversations, chatIdFromParam(req.params.id), req.user);
    return result ? res.json({ success: true, catchUp: result }) : res.status(404).json({ success: false, message: 'Chat not found' });
  } catch (err) {
    if (err instanceof TranslateRefused) return res.status(err.status).json({ success: false, message: err.message });
    throw err;
  }
}));

// POST …/:id/reply { text, clientKey } — 200 sent / duplicate; 502 when Instagram refused it
router.post('/:id/reply', whatsappReplyRateLimit, asyncHandler(async (req, res) => {
  const { outcome, reason, checking, chat } = await sendDmReply(chatIdFromParam(req.params.id), req.user, {
    text: req.body?.text, clientKey: req.body?.clientKey,
  });
  if (outcome === 'failed') return res.status(502).json({ success: false, message: reason, outcome, checking: !!checking, chat });
  return res.json({ success: true, outcome, chat });
}));

// GET/POST …/:id/resolve { reason, note?, lastInboundAt? } | POST …/:id/reopen
addChatResolveRoutes(router, 'instagram');

export default router;
