/**
 * /api/v1/hr/team/* — team views for the app and the HR panel.
 * `protect` + hrRateLimit are applied by routes/hr/index.js; WHO may see whom
 * is decided in services/hr/team/scope.js (403 for someone who may not).
 *
 *   GET /team/today                 counts: present / late / on leave / not in / clocked out / off
 *   GET /team/today/people?group=   one group's names, cursor-paginated (≤ 100)
 *   GET /team/calendar?from&to      approved leave + holidays (≤ 62 days); never the reason
 */
import express from 'express';
import { asyncHandler } from '../../middleware/errorMiddleware.js';
import { todaySummary, todayPeople } from '../../services/hr/team/today.js';
import { teamCalendar } from '../../services/hr/team/calendar.js';

const router = express.Router();

// Per-person attendance/leave: never cached anywhere.
const noStore = (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };
const str = (v) => (typeof v === 'string' ? v : undefined);

router.get('/team/today', noStore, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await todaySummary(req.user, { team: str(req.query.team) })) });
}));

router.get('/team/today/people', noStore, asyncHandler(async (req, res) => {
  const q = req.query;
  res.json({
    success: true,
    ...(await todayPeople(req.user, {
      group: str(q.group), team: str(q.team), cursor: str(q.cursor), limit: str(q.limit),
    })),
  });
}));

router.get('/team/calendar', noStore, asyncHandler(async (req, res) => {
  const q = req.query;
  res.json({ success: true, ...(await teamCalendar(req.user, { from: str(q.from), to: str(q.to), team: str(q.team) })) });
}));

export default router;
