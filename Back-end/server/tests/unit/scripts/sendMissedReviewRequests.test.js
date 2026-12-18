/**
 * The catch-up script's pure helpers: argument parsing, the backlog query and the
 * dry-run "what will happen" label. The send itself is emailReviewRequest, which
 * has its own tests (tests/unit/services/reviewRequestService.test.js).
 */
import { parseArgs, backlogFilter, plannedAction } from '../../../scripts/send-missed-review-requests.js';

describe('send-missed-review-requests', () => {
  test('dry run by default; --apply must be explicit', () => {
    expect(parseArgs([])).toEqual({ apply: false, days: 30, minAgeHours: 24 });
    expect(parseArgs(['--apply', '--days=7', '--min-age-hours=48'])).toEqual({ apply: true, days: 7, minAgeHours: 48 });
  });

  test('refuses nonsense windows', () => {
    expect(() => parseArgs(['--days=0'])).toThrow();
    expect(() => parseArgs(['--days=abc'])).toThrow();
    expect(() => parseArgs(['--min-age-hours=-1'])).toThrow();
  });

  test('selects delivered orders in the window with no review request yet', () => {
    const now = Date.parse('2026-12-18T12:00:00Z');
    const f = backlogFilter({ days: 30, minAgeHours: 24 }, now);
    expect(f.status).toBe('delivered');
    expect(f.reviewRequestedAt).toBeNull();
    expect(f.deliveredAt.$gte.toISOString()).toBe('2026-11-18T12:00:00.000Z');
    // Orders delivered in the last 24h still have their own delayed job coming.
    expect(f.deliveredAt.$lte.toISOString()).toBe('2026-12-17T12:00:00.000Z');
  });

  const product = { _id: 'p1', name: 'Wax', slug: 'wax' };

  test('labels a real address as a send', () => {
    expect(plannedAction({ user: { email: 'a@gmail.com' }, items: [{ product }] })).toBe('SEND review email');
  });

  test('labels a phone-only placeholder as no-email, never a send', () => {
    const order = { user: { email: 'm9845012345@phone.autobacs.invalid' }, guestEmail: 'm9845012345@phone.autobacs.invalid', items: [{ product }] };
    expect(plannedAction(order)).toMatch(/^mark no-email/);
  });

  test('labels opted-out and nothing-to-review', () => {
    expect(plannedAction({ emailUpdatesOptIn: false, user: { email: 'a@gmail.com' }, items: [{ product }] })).toMatch(/^mark opted-out/);
    expect(plannedAction({ user: { email: 'a@gmail.com' }, items: [{ product: null }] })).toMatch(/^mark nothing-to-review/);
  });
});
