/**
 * The GTM Sales playbook (Front-end/web/src/lib/sales/panelRules.ts) quotes these
 * limits to the team. A rule changed here must be changed there too. The mirrored
 * guard is panelRules.test.ts beside that file: ci.yml runs only on
 * `Back-end/server/**` and ci-frontend.yml only on `Front-end/web/**`.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  LEAD_AUTO_ASSIGN, META_LEAD_ESCALATE_HEAD_MIN, META_LEAD_ESCALATE_MANAGERS_MIN,
} from '../../../config/leadConstants.js';
import { QUOTATION_VALID_DAYS } from '../../../config/quotation.js';
import { APPROVAL_THRESHOLD_PERCENT } from '../../../utils/discountApproval.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** A constant read from a service's source: importing these services loads the whole app. */
function serviceConst(file, name) {
  const src = fs.readFileSync(path.join(HERE, '../../..', file), 'utf8');
  const m = new RegExp(`export const ${name} = ([\\d_]+(?: \\* [\\d_]+)*);`).exec(src);
  if (!m) throw new Error(`${name} not found in ${file}`);
  return m[1].split('*').reduce((a, n) => a * Number(n.trim().replace(/_/g, '')), 1);
}
const FILE = path.join(HERE, '../../../../../Front-end/web/src/lib/sales/panelRules.ts');
const HOUR_MS = 3_600_000;

test('the Sales playbook quotes the limits the server enforces', () => {
  const src = fs.readFileSync(FILE, 'utf8');
  const quoted = Object.fromEntries([...src.matchAll(/^ {2}(\w+): (\d+),/gm)].map((m) => [m[1], Number(m[2])]));
  expect(quoted).toEqual({
    leadTouchMinutes: LEAD_AUTO_ASSIGN.touchMin,
    leadOvernightTouchMinutes: LEAD_AUTO_ASSIGN.overnightTouchMin,
    overdueHeadHours: META_LEAD_ESCALATE_HEAD_MIN / 60,
    overdueAdminHours: META_LEAD_ESCALATE_MANAGERS_MIN / 60,
    approvalAbovePercent: APPROVAL_THRESHOLD_PERCENT,
    quotationValidDays: QUOTATION_VALID_DAYS,
    quoteChaseDays: serviceConst('services/salesQuotationService.js', 'CHASE_AFTER_DAYS'),
    paymentLinkHours: serviceConst('services/offlineOrderService.js', 'PAYMENT_LINK_TTL_MS') / HOUR_MS,
    rescueGapDays: serviceConst('services/checkoutRescueService.js', 'RESCUE_GAP_DAYS'),
    whatsappFreeReplyHours: serviceConst('services/rexa/chatPanelService.js', 'WINDOW_MS') / HOUR_MS,
    noSaleDays: serviceConst('services/gtmSales/progress.js', 'NO_SALE_DAYS'),
    monthEndDays: serviceConst('services/gtmSales/calendar.js', 'COUNTDOWN_DAYS'),
  });
});
