/**
 * What each notification kind is called on the phone, which mute group it is
 * in, which Android channel it rings on, and which app screen it opens.
 *
 * The kinds are the panel's own Inbox kinds (models/StaffTaskInbox.js
 * INBOX_KINDS) — the phone hears exactly what the panel shows.
 */
import { subjectPath } from './subjectPaths.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
const clip = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * Mute groups, in the order the settings screen lists them. `channel` is the
 * Android notification channel (the app creates the same ids in
 * Mobile/rv-workspace/src/push/channels.ts), so a person can also silence one
 * from Android's own settings.
 */
export const GROUPS = Object.freeze([
  { key: 'assigned', label: 'New work for me', hint: 'A task, job or comment given to you', channel: 'tasks' },
  { key: 'mentions', label: '@Mentions', hint: 'Someone mentions you in a task', channel: 'mentions' },
  { key: 'comments', label: 'Comments', hint: 'New comments on tasks you are on or follow', channel: 'tasks' },
  { key: 'updates', label: 'Status changes', hint: 'A task moved, or got a sub-task', channel: 'tasks' },
  { key: 'due', label: 'Due soon and late', hint: 'Reminders before and after a due date', channel: 'reminders' },
  { key: 'approvals', label: 'Approvals', hint: 'Due dates and discounts asked for and decided', channel: 'approvals' },
  { key: 'followups', label: 'Order follow-ups', hint: 'A step on an order you own is due or late', channel: 'reminders' },
  // The sales calendar's own events (services/salesCalendar/notify.js).
  { key: 'calendar', label: 'Sales calendar', hint: 'Reminders, and events someone adds you to', channel: 'reminders' },
  { key: 'soup', label: 'Hot soup summary', hint: 'The 5:30 pm list of what you still hold', channel: 'reminders' },
  // Sales (services/leadAutoAssign/alerts.js): bundled, at most one per person per minute.
  { key: 'leads', label: 'Leads and customers waiting', hint: 'A lead given to you, a WhatsApp customer waiting, a missed call', channel: 'reminders' },
  { key: 'ringing', label: 'Who is calling', hint: 'A customer is calling right now, and who it is', channel: 'reminders' },
  // Developer team only (services/releaseSlots/alertWatcher.js): a website release needs a person.
  { key: 'releases', label: 'Website releases', hint: 'A release slot needs a person (developer team)', channel: 'reminders' },
]);
export const GROUP_KEYS = Object.freeze(GROUPS.map((g) => g.key));
export const CHANNELS = Object.freeze([...new Set(GROUPS.map((g) => g.channel))]);
const channelOf = new Map(GROUPS.map((g) => [g.key, g.channel]));

const task = (r) => `T-${r.number}`;
const about = (r) => `${task(r)} · ${clip(r.title, 80)}`;
const saidOrAbout = (r) => (r.text ? `${about(r)}: “${clip(r.text, 120)}”` : about(r));
const who = (r, fallback = 'Someone') => clip(r.byName, 40) || fallback;

/** kind → { group, title(row), body(row) }. */
const KINDS = Object.freeze({
  assigned: { group: 'assigned', title: (r) => `${who(r, 'Your team')} gave you a task`, body: (r) => (r.text ? `${about(r)} · ${r.text}` : about(r)) },
  comment_assigned: { group: 'assigned', title: (r) => `${who(r)} asked you to handle a comment`, body: saidOrAbout },
  project_added: { group: 'assigned', title: (r) => `${who(r)} added you to a job`, body: (r) => clip([r.title, r.text].filter(Boolean).join(' · '), 200) },
  mention: { group: 'mentions', title: (r) => `${who(r)} mentioned you`, body: saidOrAbout },
  comment: { group: 'comments', title: (r) => `${who(r)} commented on ${task(r)}`, body: (r) => (r.text ? clip(r.text, 200) : clip(r.title, 120)) },
  comment_resolved: { group: 'comments', title: (r) => `${who(r)} resolved a comment on ${task(r)}`, body: (r) => clip(r.title, 120) },
  status: { group: 'updates', title: (r) => `${task(r)} is now ${clip(r.text, 30) || 'updated'}`, body: (r) => `${who(r)} · ${clip(r.title, 120)}` },
  subtask: { group: 'updates', title: (r) => `New sub-task on ${task(r)}`, body: (r) => clip(r.text || r.title, 200) },
  due_soon: { group: 'due', title: () => 'Due soon', body: (r) => `${about(r)} — ${clip(r.text, 100)}` },
  due_late: { group: 'due', title: () => 'Task is late', body: (r) => `${about(r)} — ${clip(r.text, 100)}` },
  due_escalated: { group: 'due', title: () => 'A task in your team is late', body: (r) => `${about(r)} — ${clip(r.text, 100)}` },
  approval_requested: { group: 'approvals', title: (r) => `${who(r)} asks you to approve a due date`, body: saidOrAbout },
  approval_decided: { group: 'approvals', title: () => 'Due date decided', body: saidOrAbout },
  late_requested: { group: 'approvals', title: (r) => `${who(r)} asks for a new date`, body: saidOrAbout },
  late_decided: { group: 'approvals', title: () => 'New date decided', body: saidOrAbout },
  // Quotations above 10% off (services/quotationApprovalService.js). No customer name, no amount.
  discount_requested: { group: 'approvals', title: (r) => clip(r.title, 100) || 'A discount needs approval', body: (r) => clip(r.text, 200) },
  discount_decided: { group: 'approvals', title: (r) => clip(r.title, 100) || 'Discount decided', body: (r) => clip(r.text, 200) },
  // An order request from the Carkart app, free for any seller (services/partnerQuotationService.js).
  carkart_request: { group: 'leads', title: () => 'New Carkart order request', body: (r) => clip(r.text, 200) },
  // Training given to a person, or its buddy (services/staffTrainingService.js).
  training_assigned: { group: 'assigned', title: (r) => clip(r.title, 100) || 'You have new training', body: (r) => clip(r.text, 200) },
  // The installer journey (services/installerJourney/alerts.js). No customer name, number or place.
  installer_step: { group: 'followups', title: (r) => clip(r.title, 100) || 'Installer', body: (r) => clip(r.text, 200) },
  followup_due: { group: 'followups', title: (r) => clip(r.title, 100) || 'A follow-up is due', body: (r) => clip(r.text, 200) },
  followup_escalated: { group: 'followups', title: (r) => clip(r.title, 100) || 'A follow-up is late', body: (r) => clip(r.text, 200) },
  release_alert: { group: 'releases', title: (r) => clip(r.title, 100) || 'Website release needs you', body: (r) => clip(r.text, 300) },
  // Admins only (services/googleConnections/alerts.js): a department's Google account stopped working.
  // In 'approvals' because an admin's phone stays quiet for 'updates', and only an admin can fix this.
  google_connection: { group: 'approvals', title: (r) => clip(r.title, 100) || 'A Google account needs you', body: (r) => clip(r.text, 300) },
  // Sales: the title and text are written by services/leadAutoAssign/alerts.js (no customer name or number).
  lead_assigned: { group: 'leads', title: (r) => clip(r.title, 100) || 'New lead for you', body: (r) => clip(r.text, 300) },
  lead_missed: { group: 'leads', title: (r) => clip(r.title, 100) || 'A lead was not touched', body: (r) => clip(r.text, 300) },
  chat_waiting: { group: 'leads', title: (r) => clip(r.title, 100) || 'A WhatsApp customer is waiting', body: (r) => clip(r.text, 300) },
  dm_waiting: { group: 'leads', title: (r) => clip(r.title, 100) || 'An Instagram customer is waiting', body: (r) => clip(r.text, 300) },
  // Sales reminders to the seller themself (services/gtmSales/nudges.js).
  sales_none: { group: 'leads', title: (r) => clip(r.title, 100) || 'No sale closed lately', body: (r) => clip(r.text, 300) },
  sales_month: { group: 'leads', title: (r) => clip(r.title, 100) || 'The month is ending', body: (r) => clip(r.text, 300) },
  call_missed: { group: 'leads', title: (r) => clip(r.title, 100) || 'Missed call', body: (r) => clip(r.text, 300) },
  call_ringing: { group: 'ringing', title: (r) => clip(r.title, 100) || 'A customer is calling', body: (r) => clip(r.text, 300) },
  call_answered: { group: 'leads', title: (r) => clip(r.title, 100) || 'Your customer called', body: (r) => clip(r.text, 300) },
  call_overdue: { group: 'leads', title: (r) => clip(r.title, 100) || 'A call back is late', body: (r) => clip(r.text, 300) },
  calendar_reminder: { group: 'calendar', title: (r) => clip(r.title, 100) || 'Calendar reminder', body: (r) => clip(r.text, 200) },
  calendar_assigned: { group: 'calendar', title: (r) => clip(r.title, 100) || 'New on your calendar', body: (r) => clip(r.text, 200) },
  calendar_moved: { group: 'calendar', title: (r) => clip(r.title, 100) || 'A calendar event moved', body: (r) => clip(r.text, 200) },
  soup_summary: { group: 'soup', title: (r) => clip(r.title, 100) || 'Your hot soup today', body: (r) => clip(r.text, 200) || 'Open your list.' },
});
export const KNOWN_KINDS = Object.freeze(Object.keys(KINDS));

const QUOTATION_KINDS = new Set(['discount_requested', 'discount_decided', 'carkart_request']);
const SALES_KINDS = new Set(['lead_assigned', 'lead_missed', 'chat_waiting', 'dm_waiting', 'call_missed', 'call_ringing', 'call_answered', 'call_overdue', 'sales_none', 'sales_month']);
const SALES_PATH_RE = /^\/(?:(?:leads|meta-leads)(?:\/[a-f\d]{24})?|calls|whatsapp-chats|sales-inbox|roav-points|instagram-chat\/\d{3,32})$/i;

/** The app screen a line opens. Unknown or unsafe → home. */
export function pathFor(r) {
  // Sales alerts carry their own app path: a lead's screen, or the leads tab.
  if (SALES_KINDS.has(r.kind)) return SALES_PATH_RE.test(String(r.path || '')) ? r.path : '/leads';
  if (QUOTATION_KINDS.has(r.kind)) return subjectPath('quotation', r.ref);
  if (r.kind === 'training_assigned') {
    const a = idOf(r.ref);
    return OBJECT_ID_RE.test(a) ? `/training/${a}` : '/';
  }
  if (r.kind === 'soup_summary') return '/hot-soup';
  // Fixed in the Admin Panel, which the app has no screen for: opens as the full notification.
  if (r.kind === 'google_connection') return '/';
  if (r.kind.startsWith('calendar_')) {
    const e = idOf(r.event);
    return OBJECT_ID_RE.test(e) ? `/calendar/event/${e}` : '/calendar';
  }
  if (r.kind === 'installer_step') return subjectPath('order_installer', r.order);
  if (r.kind === 'followup_due' || r.kind === 'followup_escalated') {
    // An order step carries `order`; every other source its `subject` and `ref`.
    return r.order ? subjectPath('order', r.order) : subjectPath(r.subject, r.ref);
  }
  if (r.kind === 'project_added') {
    const p = idOf(r.project);
    return OBJECT_ID_RE.test(p) ? `/jobs/${p}` : '/tasks';
  }
  const t = idOf(r.task);
  return OBJECT_ID_RE.test(t) ? `/tasks/${t}` : '/';
}

/**
 * An Inbox-shaped row → the phone's line, or null for a kind the phone does
 * not know (a new panel kind stays panel-only until it is added here).
 */
export function describe(r) {
  const k = KINDS[r?.kind];
  if (!k) return null;
  return {
    kind: r.kind,
    group: k.group,
    channel: channelOf.get(k.group) || 'tasks',
    title: clip(k.title(r), 120) || 'RV Workspace',
    body: clip(k.body(r), 300),
    path: pathFor(r),
    by: clip(r.byName, 80),
  };
}
