/**
 * Resolve / reopen, the same three routes on both lead lists:
 *   GET  /:id/resolve   what the form shows
 *   POST /:id/resolve   { reason, note? }
 *   POST /:id/reopen
 * Rules live in services/leadResolveService.js. A lead that moved on meanwhile → 409
 * with the lead, so the screen shows where it stands.
 */
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { validateLeadResolve, validateTeamLeadId } from '../validators/staffLeads.validator.js';
import { resolveInfo, resolveLead, reopenLead } from '../services/leadResolveService.js';
import { chatResolveInfo, resolveChat, reopenChat } from '../services/chatResolveService.js';

const CONFLICT = {
  sold: 'This lead is already sold.',
  not_following: 'Click Follow up first, then resolve it. Or ask the GTM head.',
  changed: 'Someone changed this lead just now. Check it and try again.',
};

const answer = (res, { outcome, lead }) => (CONFLICT[outcome]
  ? res.status(409).json({ success: false, outcome, message: CONFLICT[outcome], lead })
  : res.json({ success: true, outcome, lead }));

/** @param {'lead' | 'meta'} kind */
export function addResolveRoutes(router, kind) {
  router.get('/:id/resolve', validateTeamLeadId, validateRequest, asyncHandler(async (req, res) => {
    res.json({ success: true, ...(await resolveInfo(kind, req.user, req.params.id)) });
  }));
  router.post('/:id/resolve', validateLeadResolve, validateRequest, asyncHandler(async (req, res) => {
    answer(res, await resolveLead(kind, req.user, req.params.id, req.body));
  }));
  router.post('/:id/reopen', validateTeamLeadId, validateRequest, asyncHandler(async (req, res) => {
    answer(res, await reopenLead(kind, req.user, req.params.id));
  }));
}

const CHAT_CONFLICT = { changed: 'This chat changed just now. The customer may have written. Check it and try again.' };
const chatAnswer = (res, { outcome, chat }) => (CHAT_CONFLICT[outcome]
  ? res.status(409).json({ success: false, outcome, message: CHAT_CONFLICT[outcome], chat })
  : res.json({ success: true, outcome, chat }));

/** The same three routes on customer chats. @param {'whatsapp' | 'instagram'} channel */
export function addChatResolveRoutes(router, channel) {
  router.get('/:id/resolve', asyncHandler(async (req, res) => {
    res.json({ success: true, ...(await chatResolveInfo(channel, req.user, req.params.id)) });
  }));
  router.post('/:id/resolve', asyncHandler(async (req, res) => {
    chatAnswer(res, await resolveChat(channel, req.user, req.params.id, req.body));
  }));
  router.post('/:id/reopen', asyncHandler(async (req, res) => {
    chatAnswer(res, await reopenChat(channel, req.user, req.params.id));
  }));
}
