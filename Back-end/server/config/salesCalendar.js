/**
 * The sales calendar (/api/v1/staff/calendar): limits and choices in one place.
 *
 * A CalendarEvent is only for what has no record of its own (a meeting, a visit, a
 * call to someone who is not in a lead sheet). Lead follow-ups, pay-later dues and
 * tasks are READ from their own records: services/salesCalendar/feed.js.
 */
export const EVENT_CATEGORIES = Object.freeze(['follow_up', 'lead', 'due', 'meeting', 'other']);
/** Colour names, not hexes: the panel and the app each draw them in their own theme. '' = the category's own. */
export const EVENT_COLOURS = Object.freeze(['green', 'orange', 'blue', 'purple', 'teal', 'grey']);
/** "Remind me": minutes before the start (an all-day event counts from ALL_DAY_REMIND_HOUR). */
export const REMINDER_MINUTES = Object.freeze([0, 10, 30, 60, 1440]);
export const DEFAULT_REMINDER_MIN = 10;
export const ALL_DAY_REMIND_TIME = '10:00';

export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 2000;
export const OUTCOME_NOTE_MAX = 500;
export const ASSIGNEES_MAX = 30;
export const HISTORY_KEPT = 50;
/** Six weeks: the largest month grid. */
export const RANGE_DAYS_MAX = 42;
/** Most rows read from one source for one month view; past it the answer says `capped`. */
export const SOURCE_CAP = 2000;
/** How far from today an event may be placed. */
export const DAYS_BACK_MAX = 366;
export const DAYS_AHEAD_MAX = 731;
/** A reminder missed for longer than this (server down) is dropped, not sent late. */
export const REMINDER_LATE_MAX_MIN = 60;
export const REMINDER_BATCH = 200;
