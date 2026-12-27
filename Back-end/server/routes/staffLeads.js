/**
 * The GTM leads sheet — /api/v1/staff/leads. Mounted inside routes/staff.js, behind
 * its protect + staffOrAdmin gate and authenticated rate limit. Thin shell over
 * services/teamLeadService.js, which owns who may do what.
 *
 *   see the sheet + history     everyone in GTM, admin
 *   follow up                   GTM head, GTM leads, admin
 *   stop following up           the person following up, GTM head, admin
 *   reassign                    GTM head, admin
 *   resolve / reopen            the person following up, GTM head, admin
 *   record a follow-up status   the person following up, GTM head, admin
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  validateTeamLeadList, validateTeamLeadId, validateTeamLeadReassign, validateTeamLeadFollowUp,
} from '../validators/staffLeads.validator.js';
import {
  listTeamLeads, teamLeadPeople, getTeamLead, followUp, releaseLead, reassignLead, recordFollowUp, updateLeadDetails, rescheduleLead,
} from '../services/teamLeadService.js';
import { addResolveRoutes } from './leadResolve.js';

const router = express.Router();
addResolveRoutes(router, 'lead'); // GET/POST /:id/resolve, POST /:id/reopen

// @route  GET /staff/leads?view=all|free|mine|person&rep=&status=&q=&sort=&cursor=
router.get('/', validateTeamLeadList, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listTeamLeads(req.user, req.query)) });
}));

// @route  GET /staff/leads/people
router.get('/people', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await teamLeadPeople(req.user)) });
}));

// @route  GET /staff/leads/:id
router.get('/:id', validateTeamLeadId, validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await getTeamLead(req.user, req.params.id)) });
}));

// @route  POST /staff/leads/:id/follow-up
// Someone else got there first → 409 with the lead, so the screen shows who has it.
router.post('/:id/follow-up', validateTeamLeadId, validateRequest, asyncHandler(async (req, res) => {
  const { outcome, lead } = await followUp(req.user, req.params.id);
  if (outcome === 'taken') {
    return res.status(409).json({ success: false, outcome, message: `${lead.followingUp.name} is already following up on this lead.`, lead });
  }
  if (outcome === 'closed') {
    return res.status(409).json({ success: false, outcome, message: 'This lead is closed.', lead });
  }
  res.json({ success: true, outcome, lead });
}));

// @route  POST /staff/leads/:id/release
router.post('/:id/release', validateTeamLeadId, validateRequest, asyncHandler(async (req, res) => {
  const { outcome, lead } = await releaseLead(req.user, req.params.id);
  if (outcome === 'changed') {
    return res.status(409).json({ success: false, outcome, message: 'Someone changed this lead just now.', lead });
  }
  res.json({ success: true, outcome, lead });
}));

// @route  POST /staff/leads/:id/reassign { userId }
router.post('/:id/reassign', validateTeamLeadReassign, validateRequest, asyncHandler(async (req, res) => {
  const { outcome, lead } = await reassignLead(req.user, req.params.id, req.body.userId);
  if (outcome === 'changed') {
    return res.status(409).json({ success: false, outcome, message: 'Someone changed this lead just now.', lead });
  }
  res.json({ success: true, outcome, lead });
}));

// @route  POST /staff/leads/:id/follow-ups { status, note }
// Not saved because the lead moved on (closed / nobody following / changed) → 409
// with the lead, so the card shows where it stands now.
const FOLLOW_UP_CONFLICT = {
  closed: 'This lead is closed.',
  not_following: 'Click Follow up first, then record how it went.',
  changed: 'Someone changed this lead just now. Check it and try again.',
};
router.post('/:id/follow-ups', validateTeamLeadFollowUp, validateRequest, asyncHandler(async (req, res) => {
  const { outcome, lead, warning } = await recordFollowUp(req.user, req.params.id, req.body);
  if (FOLLOW_UP_CONFLICT[outcome]) {
    return res.status(409).json({ success: false, outcome, message: FOLLOW_UP_CONFLICT[outcome], lead });
  }
  res.json({ success: true, outcome, lead, ...(warning && { warning }) });
}));

// @route  POST /staff/leads/:id/next-follow-up { nextAt, reason }
router.post('/:id/next-follow-up', validateTeamLeadId, validateRequest, asyncHandler(async (req, res) => {
  const { outcome, lead } = await rescheduleLead(req.user, req.params.id, req.body || {});
  if (FOLLOW_UP_CONFLICT[outcome]) {
    const message = outcome === 'not_following' ? 'Nobody is following up on this lead.' : FOLLOW_UP_CONFLICT[outcome];
    return res.status(409).json({ success: false, outcome, message, lead });
  }
  res.json({ success: true, outcome, lead });
}));

// @route  PATCH /staff/leads/:id { name?, phone?, email?, seen? }
// The person following up, the GTM head or admin. Someone saved in between → 409 with their version.
router.patch('/:id', validateTeamLeadId, validateRequest, asyncHandler(async (req, res) => {
  const { outcome, lead } = await updateLeadDetails(req.user, req.params.id, req.body || {});
  if (outcome === 'changed') {
    return res.status(409).json({ success: false, outcome, message: 'Someone changed this lead just now. Check it and try again.', lead });
  }
  res.json({ success: true, outcome, lead });
}));

export default router;
