import mongoose from 'mongoose';
import {
  ALL_KINDS, ANSWERS, AUDIENCES, CANCEL_NOTE_MAX, COMPANY_COLOURS, LOCATION_MAX, REPEATS, REPLY_NOTE_MAX, RULE_FREQS, RULE_MONTH_BY,
} from '../config/companyCalendar.js';
import { DESCRIPTION_MAX, TITLE_MAX } from '../config/salesCalendar.js';
import { STAFF_TEAM_VALUES } from '../config/staff.js';

/**
 * One entry on the company calendar: a meeting, company event, deadline, announcement or HR
 * event. Who sees and changes it: services/companyCalendar/access.js. Kept apart from the
 * sales CalendarEvent, whose queries and reminder sweep assume a GTM audience.
 *
 *   _id        made from who created it + the form's clientId, so a double tap or a retried
 *              request is the same document (services/companyCalendar/events.js).
 *   day,endDay India calendar days as strings. endDay = day unless it runs over several days.
 *   startTime  'HH:mm' India time, '' = all day.
 *   repeat     a rule, never one row per date. `exceptions` hold the single dates that were
 *              cancelled or moved, named by the day the rule gives them.
 *   rule       only with repeat 'custom': every N days / weeks / months / years. `count` is what
 *              the person chose; repeatUntil holds the day it works out to.
 *   firstDay,  the days it can appear on, moved dates included; every list is read by these.
 *   lastDay
 *   ownerTeam  whose event it is: '' = made by an admin, or by anyone for colleagues they
 *              picked (theirs to change, access.js isMakersOwn), else the team whose head (or HR) made
 *              it. The CURRENT head of that team can change it, whoever made it.
 *   calendar   the shared calendar it is in, if any. Then audience, ownerTeam and editors are that
 *              calendar's, kept the same by repositories/companyCalendarRepository.js, and
 *              status 'closed' means the calendar was closed.
 *   reminders  minutes before the start, soonest-to-start first. reminderMin = the first, for app
 *              versions that know only one. Events from before 2027 have reminderMin alone.
 *   remindAt   the next reminder still to send; null = none.
 *   replies    who is coming (services/companyCalendar/replies.js). Written without raising rev.
 *   rev        goes up on every write; an edit names the rev it saw.
 *
 * Never deleted. A cancelled event leaves the calendar but can still be opened.
 * Every change is in models/CompanyEventChange.js.
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(\d{2}:\d{2})?$/;
const { ObjectId } = mongoose.Schema.Types;

const ExceptionSchema = new mongoose.Schema({
  day: { type: String, required: true, match: DAY },
  cancelled: { type: Boolean, default: false },
  toDay: { type: String, default: '', match: /^(\d{4}-\d{2}-\d{2})?$/ },
  startTime: { type: String, default: '', match: TIME },
  endTime: { type: String, default: '', match: TIME },
  // Only when this date has its own; missing = the series'.
  title: { type: String, default: undefined, maxlength: TITLE_MAX },
  description: { type: String, default: undefined, maxlength: DESCRIPTION_MAX },
  location: { type: String, default: undefined, maxlength: LOCATION_MAX },
}, { _id: false });

const RuleSchema = new mongoose.Schema({
  freq: { type: String, enum: RULE_FREQS, required: true },
  every: { type: Number, required: true },
  weekdays: { type: [Number], default: [] }, // 0 = Sunday; for 'week'
  by: { type: String, enum: RULE_MONTH_BY, default: 'date' }, // for 'month'
  count: { type: Number, default: null },
}, { _id: false });

const ReplySchema = new mongoose.Schema({
  user: { type: ObjectId, ref: 'User', required: true },
  name: { type: String, default: '', maxlength: 120 },
  onDay: { type: String, default: '', match: /^(\d{4}-\d{2}-\d{2})?$/ }, // '' = every date
  answer: { type: String, enum: ANSWERS, required: true },
  note: { type: String, default: '', maxlength: REPLY_NOTE_MAX },
  at: { type: Date, required: true },
  when: { type: String, default: '' }, // the time it was given for
}, { _id: false });

const CompanyEventSchema = new mongoose.Schema({
  kind: { type: String, enum: ALL_KINDS, required: true },
  title: { type: String, required: true, maxlength: TITLE_MAX },
  description: { type: String, default: '', maxlength: DESCRIPTION_MAX },
  location: { type: String, default: '', maxlength: LOCATION_MAX },
  colour: { type: String, enum: ['', ...COMPANY_COLOURS], default: '' },
  /** Does not make the people on it busy. */
  free: { type: Boolean, default: false },

  day: { type: String, required: true, match: DAY },
  endDay: { type: String, required: true, match: DAY },
  startTime: { type: String, default: '', match: TIME },
  endTime: { type: String, default: '', match: TIME },

  repeat: { type: String, enum: REPEATS, default: '' },
  rule: { type: RuleSchema, default: null },
  repeatUntil: { type: String, default: '', match: /^(\d{4}-\d{2}-\d{2})?$/ },
  exceptions: { type: [ExceptionSchema], default: [] },
  firstDay: { type: String, required: true, match: DAY },
  lastDay: { type: String, required: true, match: DAY },

  audience: {
    mode: { type: String, enum: AUDIENCES, required: true },
    teams: { type: [{ type: String, enum: STAFF_TEAM_VALUES }], default: [] },
    people: {
      type: [new mongoose.Schema({
        user: { type: ObjectId, ref: 'User', required: true }, name: { type: String, default: '', maxlength: 120 },
      }, { _id: false })],
      default: [],
    },
  },
  ownerTeam: { type: String, enum: ['', ...STAFF_TEAM_VALUES], default: '' },
  calendar: { type: ObjectId, ref: 'CompanyCalendar', default: undefined },
  editors: { type: [new mongoose.Schema({ user: { type: ObjectId, ref: 'User', required: true }, name: { type: String, default: '', maxlength: 120 } }, { _id: false })], default: undefined },

  reminderMin: { type: Number, default: null },
  reminders: { type: [Number], default: undefined },
  remindAt: { type: Date, default: null },
  remindDay: { type: String, default: '' }, // which date (onDay) that reminder is for
  remindMin: { type: Number, default: null }, // and which of its reminders

  replies: { type: [ReplySchema], default: undefined },

  status: { type: String, enum: ['live', 'cancelled', 'closed'], default: 'live', required: true },
  cancelNote: { type: String, default: '', maxlength: CANCEL_NOTE_MAX },
  cancelledAt: { type: Date, default: null },

  createdBy: { type: ObjectId, ref: 'User', required: true },
  createdByName: { type: String, default: '' },
  updatedByName: { type: String, default: '' },
  rev: { type: Number, default: 0, required: true },
}, { timestamps: true, collection: 'companyevents' });

CompanyEventSchema.index({ status: 1, lastDay: 1, firstDay: 1 }, { name: 'company_event_days' });
CompanyEventSchema.index({ remindAt: 1 }, { partialFilterExpression: { remindAt: { $type: 'date' } }, name: 'company_event_remind' });

export default mongoose.models.CompanyEvent || mongoose.model('CompanyEvent', CompanyEventSchema);
