/**
 * "Customer needs an installer" — /api/v1/staff/order-installers. Mounted inside
 * routes/staff.js, behind its protect + staffOrAdmin gate and authenticated rate
 * limit. Thin shell over services/orderInstallerService.js, which owns who may do what.
 *
 *   GET  /?status=needed|found|done&q=&cursor=   Operations' list (and the admin's)
 *   GET  /:id                 one order's mark, details, history and what I may do
 *   POST /:id                 { note } → mark it (anyone who can open the order)
 *   PUT  /:id/note            { note, rev } → correct the note
 *   POST /:id/remove          { rev, reason? } → take the mark off
 *   PUT  /:id/details         { status, name, phone, place, date, note, installerId, rev } → Operations
 *
 * `:id` is the order's id.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import * as installers from '../services/orderInstallerService.js';

const router = express.Router();

// Customer names, phones and installers' phones: never cached by a browser or a proxy.
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

const answer = (fn) => asyncHandler(async (req, res) => {
  res.json({ success: true, installer: await fn(req.user, req.params.id, req.body || {}, req) });
});

router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await installers.listRequests(req.user, req.query)) });
}));
router.get('/:id', answer((user, id) => installers.getForOrder(user, id)));
router.post('/:id', answer(installers.markNeeded));
router.put('/:id/note', answer(installers.editNote));
router.post('/:id/remove', answer(installers.removeMark));
router.put('/:id/details', answer(installers.recordInstaller));

export default router;
