/**
 * The company calendar (/api/v1/staff/company-calendar): limits and choices in one place.
 *
 * A CompanyEvent is only for what has no record of its own. Holidays, leave, home days and
 * the salary date are HR records; follow-ups, dues and tasks are sales / task records. All of
 * those are READ from where they live, never copied: services/companyCalendar/feed.js.
 */
export const COMPANY_KINDS = Object.freeze(['meeting', 'event', 'deadline', 'announcement', 'hr_event']);
export const COMPANY_KIND_LABELS = Object.freeze({
  meeting: 'Meeting', event: 'Event', deadline: 'Deadline', announcement: 'Announcement', hr_event: 'HR event', personal: 'Personal',
});
/** Somebody's own entry: only they see it, not even an admin does. Everyone on the staff may make one. */
export const PERSONAL = 'personal';
export const ALL_KINDS = Object.freeze([...COMPANY_KINDS, PERSONAL]);
/** What a team head may put on their own team's calendar. */
export const HEAD_KINDS = Object.freeze(['meeting', 'event', 'deadline']);
/** What anyone on the staff may make for colleagues they pick by name (owner decision 2027-01-01). */
export const INVITE_KINDS = Object.freeze(['meeting', 'event']);
/** Most colleagues on one of those. More than this is a team or the company, which a head, HR or an admin invites. */
export const INVITE_MAX = 30;

/** 'workdays' = Monday to Saturday, the office week. 'custom' = the event's own `rule`. */
export const REPEATS = Object.freeze(['', 'workdays', 'weekly', 'fortnightly', 'monthly', 'custom']);
export const RULE_FREQS = Object.freeze(['day', 'week', 'month', 'year']);
/** A month by its date (the 14th), by its weekday (the 2nd Monday), or by the last such weekday. */
export const RULE_MONTH_BY = Object.freeze(['date', 'nth', 'last']);
export const RULE_EVERY_MAX = 99;
export const RULE_COUNT_MAX = 365;
/** No repeat is worked out past this day. */
export const RULE_END = '2099-12-31';

export const LOCATION_MAX = 200;
/** Colour names, drawn by each app in its own theme. '' = the type's own colour. */
export const COMPANY_COLOURS = Object.freeze(['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown', 'grey']);
/** Minutes before the start. */
export const COMPANY_REMINDERS = Object.freeze([0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080]);
export const REMINDERS_MAX = 5;
export const AUDIENCES = Object.freeze(['all', 'teams', 'people']);

/** Shared calendars with a name (models/CompanyCalendar.js). */
export const CALENDARS_MAX = 100;
export const CALENDAR_NAME_MAX = 60;
export const CALENDAR_LOG_MAX = 100;

export const PEOPLE_MAX = 100;
/** Longest single event, and how far one date of a repeating event may be moved. */
export const SPAN_DAYS_MAX = 31;
export const EXCEPTIONS_MAX = 200;
export const CANCEL_NOTE_MAX = 300;
/** `lastDay` of a repeating event with no end: sorts after every real day. */
export const NO_END = '9999-12-31';
/** Most events read for one view; past it the answer says `capped`. */
export const EVENTS_CAP = 1000;
/** The kinds people say yes or no to. A deadline and an announcement are only told. */
export const REPLY_KINDS = Object.freeze(['meeting', 'event', 'hr_event']);
export const ANSWERS = Object.freeze(['yes', 'no', 'maybe']);
export const REPLY_NOTE_MAX = 200;
/** An answer for one date of a repeating event is dropped this long after it. */
export const REPLIES_KEPT_DAYS = 60;

/** What makes somebody busy when it has a time. */
export const BUSY_KINDS = Object.freeze([...REPLY_KINDS, PERSONAL]);
export const AVAILABILITY_DAYS_MAX = 14;
export const SUGGEST_MAX = 6;
export const SUGGEST_PER_DAY = 2;

/** Search looks a year back and as far ahead as an event can be made. */
export const SEARCH_BACK_DAYS = 365;
export const SEARCH_AHEAD_DAYS = 730;
export const SEARCH_MAX = 50;
export const SEARCH_WORDS_MAX = 6;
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
