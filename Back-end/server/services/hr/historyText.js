/**
 * The HR log in plain words, once, for the website and the app (pure:
 * tests/hrHistory.test.js). The stored action codes and field names never
 * change; only how they read does. An action nobody has worded yet still shows,
 * as its own code in words, rather than being hidden.
 */
const STEP_WORDS = { head: 'by the team head', hr: 'by HR' };

const ACTIONS = {
  'employee.created': 'Employee added',
  'employee.updated': 'Employee details changed',
  'employee.login_linked': 'App login linked',
  'employee.login_unlinked': 'App login removed',
  'login.created': 'Login made',
  'login.edited': 'Login changed',
  'login.password_reset': 'New password set',
  'login.paused': 'Login paused',
  'login.resumed': 'Login switched on again',
  'login.signed_out': 'Signed out of every device',
  'login.removed': 'Access removed',
  'login.restored': 'Access given back',
  'login.admin_given': 'Made an Admin',
  'login.admin_removed': 'Admin access taken away',
  'onboarding.done': 'Joining step ticked',
  'onboarding.undone': 'Joining step unticked',
  'exit.recorded': 'Resignation or exit recorded',
  'exit.updated': 'Exit changed',
  'exit.withdrawn': 'Exit withdrawn',
  'exit.completed': 'Exit completed',
  'document.uploaded': 'Document added',
  'document.deleted': 'Document deleted',
  'salary.added': 'Salary set',
  'payroll.prepared': 'Payroll prepared',
  'payroll.recomputed': 'Payroll worked out again',
  'payroll.locked': 'Payroll locked',
  'payroll.unlocked': 'Payroll unlocked',
  'payroll.approved': 'Payroll approved',
  'payroll.reopened': 'Payroll re-opened',
  'payroll.payout_raised': 'Salary payment request raised',
  'payroll.adjustment_added': 'Extra pay line added',
  'payroll.adjustment_cancelled': 'Extra pay line cancelled',
  'leave.applied': 'Leave asked',
  'leave.applied_on_behalf': 'Leave added for the employee',
  'leave.sent_to_management': 'Leave sent to management (team clash)',
  'leave.cancelled': 'Leave cancelled',
  'leave.certificate_added': 'Medical certificate added',
  'leave.balance_adjusted': 'Leave balance changed',
  'leave.comp_off_granted': 'Comp-off given',
  'leave.comp_off_revoked': 'Comp-off taken back',
  'leave.year_end_closed': 'Leave year closed',
  'leave_type.created': 'Leave type added',
  'leave_type.updated': 'Leave type changed',
  'holiday.created': 'Holiday or home day added',
  'holiday.updated': 'Holiday or home day changed',
  'holiday.deleted': 'Holiday or home day removed',
  'correction.requested': 'Attendance fix asked',
  'correction.cancelled': 'Attendance fix request cancelled',
  'correction.approved': 'Attendance fix approved',
  'correction.rejected': 'Attendance fix rejected',
  'employee.rejoined': 'Came back to work',
  'employee.alerts': 'Notification choices changed',
  'attendance.day_corrected': 'Clock-in times corrected',
  'punch.manual': 'Clock-in or clock-out added by hand',
  'punch.accepted': 'Held clock-in accepted',
  'punch.rejected': 'Held clock-in rejected',
  'punch.review_requested': 'Clock-in sent to HR to check',
  'punch.other_face': 'Clock-in with another face stopped',
  'punch.mocked_location': 'Clock-in with a fake location stopped',
  'punch.auto_close_replaced': 'Automatic clock-out replaced',
  'device.changed': 'New phone used',
  'device.approved': 'Phone approved',
  'device.revoked': 'Phones removed',
  'face.consent': 'Face check accepted',
  'face.enrolled': 'Face check set up',
  'face.enrol_refused': 'Face check set-up refused',
  'face.withdrawn': 'Face data removed by the employee',
  'face.reenrol_allowed': 'New face set-up allowed',
  'face.erased': 'Face data erased',
  'site.created': 'Work site added',
  'site.updated': 'Work site changed',
  'shift.created': 'Shift added',
  'shift.updated': 'Shift changed',
  'settings.updated': 'HR settings changed',
  'announcement.published': 'Announcement posted',
  'announcement.edited': 'Announcement changed',
  'announcement.archived': 'Announcement archived',
  'announcement.restored': 'Announcement put back',
  'careers.job_added': 'Job added',
  'careers.job_updated': 'Job changed',
  'careers.job_deleted': 'Job deleted',
  'careers.category_added': 'Job category added',
  'careers.category_updated': 'Job category changed',
  'careers.category_deleted': 'Job category deleted',
  'careers.categories_reordered': 'Job categories reordered',
  'careers.application_updated': 'Job application changed',
  'careers.reply_sent': 'Reply emailed to an applicant',
};
const REQUESTS = { leave: 'Leave', on_duty: 'On-duty', work_from_home: 'Work from home', early_leave: 'Leave early' };
const REQUEST_STEPS = {
  applied: 'asked', applied_on_behalf: 'added for the employee', added: 'added for the employee', cancelled: 'cancelled',
};

const inWords = (code) => {
  const s = String(code || '').replace(/[._]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().trim();
  return s ? s[0].toUpperCase() + s.slice(1) : 'Change';
};

/** 'leave.hr_approved' by an admin → "Leave approved" (the HR step, whoever gave it). */
export function actionText(action) {
  if (Object.hasOwn(ACTIONS, action)) return ACTIONS[action];
  const [kind, rest = ''] = String(action).split('.');
  if (!Object.hasOwn(REQUESTS, kind)) return inWords(action);
  if (Object.hasOwn(REQUEST_STEPS, rest)) return `${REQUESTS[kind]} ${REQUEST_STEPS[rest]}`;
  const m = /^(head|hr)_(approved|rejected)$/.exec(rest);
  if (!m) return inWords(action);
  return `${REQUESTS[kind]} ${m[2]}${m[1] === 'head' ? ` ${STEP_WORDS.head}` : ''}`;
}

const ROLES = { admin: 'Admin', hr: 'HR', head: 'Team head', employee: 'Employee', system: 'Automatic' };
export const roleText = (role) => (Object.hasOwn(ROLES, role) ? ROLES[role] : '');

const MAX_VALUE = 120;
const ID = /^[a-f\d]{24}$/i;
const whenText = (iso) => new Date(iso).toLocaleString('en-IN', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata',
});
/** One value, short; an id or a structure says nothing to a person, so null. */
function valueText(field, v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (/Paise$/.test(field) && Number.isFinite(Number(v))) return `₹${(Number(v) / 100).toLocaleString('en-IN')}`;
  if (typeof v === 'number') return String(v);
  if (typeof v !== 'string' || ID.test(v)) return null;
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(v)) return whenText(v);
  const s = /^[a-z]+(_[a-z]+)+$/.test(v) ? v.replace(/_/g, ' ') : v;
  return s.length > MAX_VALUE ? `${s.slice(0, MAX_VALUE)}…` : s;
}

const FIELDS = {
  shift: 'Shift', clockNeeded: 'Must clock in', 'alerts.clock': 'Own clock-in reminders', 'alerts.team': 'Alerts about unanswered alarms', 'alerts.tasks': 'Task alerts', 'alerts.news': 'Announcement alerts',
  in: 'Clock in', out: 'Clock out', break_start: 'Break start', break_end: 'Break end',
  name: 'Name', isHead: 'Team head', subRole: 'GTM role', status: 'Status', teamClash: 'Team clash', components: 'Salary parts', effectiveFrom: 'From', lastDay: 'Last day', joinDate: 'Joining date', anywhereAllowed: 'May clock in anywhere', manualAttendance: 'Attendance by hand', uan: 'UAN (PF)', pan: 'PAN', bank: 'Bank details', dob: 'Date of birth',
};

/** ["Status: pending hr → approved", "Bank details changed"] */
export function changeLines(changes = []) {
  return changes.map(({ field, from, to }) => {
    const label = Object.hasOwn(FIELDS, field) ? FIELDS[field] : inWords(field.replace(/Paise$/, ''));
    const a = valueText(field, from);
    const b = valueText(field, to);
    // Ids, lists and masked values: say that it changed, never half of it.
    if (a === null || b === null || a === '••••' || b === '••••') return `${label} changed`;
    if (a && a === b) return null; // recorded, but nothing moved ("Employee count: 4 → 4")
    if (a && b) return `${label}: ${a} → ${b}`;
    if (b) return `${label}: ${b}`;
    return a ? `${label} removed (was ${a})` : `${label} changed`;
  }).filter(Boolean);
}
