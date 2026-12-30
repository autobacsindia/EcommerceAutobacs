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
 *   POST /:id/journey/:step   the installer journey (services/installerJourney/): { rev, requestId, … },
 *                             multipart with photo[] for before | after | problem
 *   GET  /:id/journey/photos/:photoId   one condition photo (private)
 *
 *   GET|PUT /message         the installation-date email's wording (admin only)
 *
 * `:id` is the order's id.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { admin } from '../middleware/authMiddleware.js';
import * as installers from '../services/orderInstallerService.js';
import { getWording, saveWording } from '../services/installerJourney/customerMessage.js';
import { getPhoto, takeStep } from '../services/installerJourney/service.js';
import { attachmentSizeGuard, concurrentUploadGuard, handleAttachmentError, uploadProofPhotos } from '../middleware/uploadMiddleware.js';

const router = express.Router();

// Customer names, phones and installers' phones: never cached by a browser or a proxy.
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

const answer = (fn) => asyncHandler(async (req, res) => {
  res.json({ success: true, installer: await fn(req.user, req.params.id, req.body || {}, req) });
});

router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await installers.listRequests(req.user, req.query)) });
}));
router.get('/message', admin, asyncHandler(async (_req, res) => { res.json({ success: true, message: await getWording() }); }));
router.put('/message', admin, asyncHandler(async (req, res) => { res.json({ success: true, message: await saveWording(req.user, req.body || {}, req) }); }));
router.get('/:id', answer((user, id) => installers.getForOrder(user, id)));
router.post('/:id', answer(installers.markNeeded));
router.put('/:id/note', answer(installers.editNote));
router.post('/:id/remove', answer(installers.removeMark));
router.put('/:id/details', answer(installers.recordInstaller));
router.post('/:id/journey/:step', concurrentUploadGuard, attachmentSizeGuard, uploadProofPhotos, handleAttachmentError, asyncHandler(async (req, res) => {
  res.json({ success: true, installer: await takeStep(req.user, req.params.id, req.params.step, req.body || {}, req.files || [], req) });
}));
router.get('/:id/journey/photos/:photoId', asyncHandler(async (req, res) => {
  const { buffer, contentType } = await getPhoto(req.user, req.params.id, req.params.photoId);
  res.set({ 'Content-Type': contentType, 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff' });
  res.send(buffer);
}));

export default router;
