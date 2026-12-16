import express from "express";
import { asyncHandler } from "../middleware/errorMiddleware.js";
import {
  validatePartnerApplication,
  submitPartnerApplication,
} from "../services/partnerApplicationService.js";

/**
 * POST /api/v1/partnership — a garage / workshop / dealer applies to partner.
 *
 * Public on purpose (a prospect has no account). Mounted behind
 * partnershipRateLimit (routes/index.js), keyed on the real client IP.
 * The application becomes a lead on the GTM leads sheet; see
 * services/partnerApplicationService.js.
 *
 * 201 created · 200 duplicate (same submissionId again) · 400 { errors } · 429 limiter
 */
const router = express.Router();

const RECEIVED = "Thank you — your application is in. Our team will call you on the number you gave us.";

router.post("/", asyncHandler(async (req, res) => {
  const result = validatePartnerApplication(req.body);

  if (!result.ok) {
    return res.status(400).json({
      success: false,
      message: "Please check the highlighted fields.",
      errors: result.errors,
    });
  }

  // Honeypot tripped: look identical to success, store nothing.
  if (result.spam) {
    return res.status(201).json({ success: true, message: RECEIVED });
  }

  const { status } = await submitPartnerApplication(result.value);
  return res.status(status === "created" ? 201 : 200).json({
    success: true,
    duplicate: status === "duplicate",
    message: RECEIVED,
  });
}));

export default router;
