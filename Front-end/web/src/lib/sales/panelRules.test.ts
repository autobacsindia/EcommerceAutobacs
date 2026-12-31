/**
 * The Sales playbook quotes the panel's limits; the server owns them. This compares
 * the two so a changed rule cannot leave the playbook teaching the old one. The
 * mirrored guard is Back-end/server/tests/unit/config/salesPlaybookRules.test.js:
 * both exist because each app's CI runs only on its own folder.
 */
import fs from 'fs';
import path from 'path';
import { PANEL_RULES } from './panelRules';
import { nextChoices } from '@/components/staff/leads/nextFollowUp';
import { FOLLOW_UP, JOURNEY, PANEL_STEPS } from './salesPlaybook';

const SERVER = path.join(__dirname, '../../../../../Back-end/server');
/** The value of `name` in a server file: digits joined by `*`, multiplied out. */
function serverValue(file: string, name: string): number {
  const src = fs.readFileSync(path.join(SERVER, file), 'utf8');
  const m = new RegExp(`\\b${name}\\s*[=:]\\s*(?:Number\\([^)]*\\)\\s*\\|\\|\\s*)?([\\d_]+(?:\\s*\\*\\s*[\\d_]+)*)`).exec(src);
  if (!m) throw new Error(`${name} not found in ${file}`);
  return m[1].split('*').reduce((a, n) => a * Number(n.replace(/_/g, '')), 1);
}
const HOUR_MS = 3_600_000;

test('every limit in the playbook is the one the server uses', () => {
  expect(PANEL_RULES).toEqual({
    leadTouchMinutes: serverValue('config/leadConstants.js', 'touchMin'),
    leadOvernightTouchMinutes: serverValue('config/leadConstants.js', 'overnightTouchMin'),
    overdueHeadHours: serverValue('config/leadConstants.js', 'META_LEAD_ESCALATE_HEAD_MIN') / 60,
    overdueAdminHours: serverValue('config/leadConstants.js', 'META_LEAD_ESCALATE_MANAGERS_MIN') / 60,
    approvalAbovePercent: serverValue('utils/discountApproval.js', 'APPROVAL_THRESHOLD_PERCENT'),
    quotationValidDays: serverValue('config/quotation.js', 'QUOTATION_VALID_DAYS'),
    quoteChaseDays: serverValue('services/salesQuotationService.js', 'CHASE_AFTER_DAYS'),
    paymentLinkHours: serverValue('services/offlineOrderService.js', 'PAYMENT_LINK_TTL_MS') / HOUR_MS,
    rescueGapDays: serverValue('services/checkoutRescueService.js', 'RESCUE_GAP_DAYS'),
    whatsappFreeReplyHours: serverValue('services/rexa/chatPanelService.js', 'WINDOW_MS') / HOUR_MS,
    noSaleDays: serverValue('services/gtmSales/progress.js', 'NO_SALE_DAYS'),
    monthEndDays: serverValue('services/gtmSales/calendar.js', 'COUNTDOWN_DAYS'),
  });
});

test('one move, then the GTM head: the hand-out still has two rounds', () => {
  expect(serverValue('config/leadConstants.js', 'maxRounds')).toBe(2);
});

test('the follow-up days are the quick choices on a lead', () => {
  const labels = nextChoices(new Date('2026-12-21T05:30:00Z'), '18:00').map((c) => c.label);
  expect(labels).toEqual(['In 1 hour', 'This evening (5 pm)', 'Tomorrow 11 am', 'In 3 days', 'In 7 days', 'In 15 days']);
  expect(FOLLOW_UP.map((f) => f.when)).toEqual(['In 1 hour', 'Next day', 'Day 3', 'Day 7', 'Day 15']);
  expect(JOURNEY[5].actions[0]).toContain('1 hour, the next day, day 3, day 7 and day 15');
});

test('the follow-up results named are the ones a lead offers', () => {
  const src = fs.readFileSync(path.join(SERVER, 'config/leadConstants.js'), 'utf8');
  const block = /FOLLOW_UP_STATUSES = Object\.freeze\(\{([\s\S]*?)\}\)/.exec(src)![1];
  const labels = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  expect(labels).toHaveLength(6);
  const step = PANEL_STEPS.find((s) => s.title === 'Save every follow-up')!.points[0];
  for (const l of labels) expect(step).toContain(l);
});
