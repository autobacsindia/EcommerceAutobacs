/**
 * What the calendar tells people, on the panel pop-up and the RV Workspace app. Only
 * about its own events: leads, dues and tasks keep the reminders they already have.
 * Best effort: the event is saved first, and nothing here ever throws. Never carries
 * the customer's name or number.
 */
import { sendToUsers } from '../pushService.js';
import { notifyWorkspace } from '../workspacePush/index.js';
import { formatDayMonthIST } from './format.js';
import { idOf } from './access.js';
import { audienceOf } from './people.js';

const PAGE = '/team/calendar';

async function tell(ids, event, { kind, key, title, body, byName = '' }) {
  if (!ids.length) return;
  await Promise.all([
    sendToUsers(ids.map((userId) => ({ userId, url: `${PAGE}?event=${idOf(event._id)}` })), { title, body, tag: `calendar-${idOf(event._id)}` }),
    notifyWorkspace(ids.map((user) => ({ user, key, kind, title, text: body, byName, event: event._id }))),
  ]);
}

export const whenText = (e) => `${formatDayMonthIST(e.day)}${e.startTime ? `, ${clock(e.startTime)}` : ', all day'}`;
export const clock = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'pm' : 'am'}`;
};

const inFlight = new Set();
function track(run) {
  const p = run().catch((err) => console.error('[Calendar] notify failed (ignored):', err?.message));
  inFlight.add(p);
  p.finally(() => inFlight.delete(p));
  return p;
}
/** Every message started so far has gone (tests). */
export const whenIdle = () => Promise.allSettled([...inFlight]);

/** People put on it by someone else: only those who were not on it before. */
export const tellAssigned = (e, actor, before) => track(async () => {
  const had = new Set(before ? await audienceOf(before) : []);
  const ids = (await audienceOf(e)).filter((id) => id !== idOf(actor._id) && !had.has(id));
  await tell(ids, e, {
    kind: 'calendar_assigned', key: `cal:${idOf(e._id)}:r${e.rev}:on`, byName: actor.name,
    title: `${actor.name || 'Someone'} added you to: ${e.title}`, body: whenText(e),
  });
});

/** The people already on it hear about a new day or time. */
export const tellMoved = (e, actor, before) => track(async () => {
  const had = new Set(await audienceOf(before));
  const ids = (await audienceOf(e)).filter((id) => id !== idOf(actor._id) && had.has(id));
  await tell(ids, e, {
    kind: 'calendar_moved', key: `cal:${idOf(e._id)}:r${e.rev}:moved`, byName: actor.name,
    title: `New time: ${e.title}`, body: `Now ${whenText(e)}`,
  });
});

export async function tellReminder(e) {
  const ids = await audienceOf(e);
  await tell(ids, e, {
    kind: 'calendar_reminder', key: `cal:${idOf(e._id)}:${new Date(e.remindAt).getTime()}`,
    title: `Reminder: ${e.title}`, body: whenText(e),
  });
  return ids.length;
}
