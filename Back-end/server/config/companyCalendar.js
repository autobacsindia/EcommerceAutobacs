/**
 * The company calendar (/api/v1/staff/company-calendar): limits and choices in one place.
 *
 * A CompanyEvent is only for what has no record of its own. Holidays, leave, home days and
 * the salary date are HR records; follow-ups, dues and tasks are sales / task records. All of
 * those are READ from where they live, never copied: services/companyCalendar/feed.js.
 */
export const COMPANY_KINDS = Object.freeze(['meeting', 'event', 'deadline', 'announcement', 'hr_event']);
export const COMPANY_KIND_LABELS = Object.freeze({
  meeting: 'Meeting', event: 'Event', deadline: 'Deadline', announcement: 'Announcement', hr_event: 'HR event',
});
/** What a team head may put on their own team's calendar. */
export const HEAD_KINDS = Object.freeze(['meeting', 'event', 'deadline']);

/** 'workdays' = Monday to Saturday, the office week. */
export const REPEATS = Object.freeze(['', 'workdays', 'weekly', 'fortnightly', 'monthly']);
export const AUDIENCES = Object.freeze(['all', 'teams', 'people']);

export const PEOPLE_MAX = 100;
/** Longest single event, and how far one date of a repeating event may be moved. */
export const SPAN_DAYS_MAX = 31;
export const EXCEPTIONS_MAX = 200;
export const CANCEL_NOTE_MAX = 300;
/** `lastDay` of a repeating event with no end: sorts after every real day. */
export const NO_END = '9999-12-31';
/** Most events read for one view; past it the answer says `capped`. */
export const EVENTS_CAP = 1000;
/** How far ahead the next reminder of a repeating event is looked for. */
export const NEXT_LOOKAHEAD_DAYS = 400;

/** Edits within this many minutes are one message. */
export const NOTICE_WAIT_MIN = 5;
export const NOTICE_RETRY_MIN = 10;
export const NOTICE_TRIES_MAX = 5;
export const NOTICE_BATCH = 50;
/** No messages in these hours, unless the event starts within QUIET_EARLY_HOURS of the morning. */
export const QUIET_FROM = '20:00';
export const QUIET_TO = '08:00';
export const QUIET_EARLY_HOURS = 2;
