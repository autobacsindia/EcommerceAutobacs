import mongoose from 'mongoose';
import { EVENT_CATEGORIES, EVENT_COLOURS, TITLE_MAX, DESCRIPTION_MAX, OUTCOME_NOTE_MAX } from '../config/salesCalendar.js';
import { FOLLOW_UP_STATUS_KEYS } from '../config/leadConstants.js';

/**
 * One entry a person put on the sales calendar: a meeting, a visit, a follow-up with
 * someone who is not in a lead sheet. Who sees and changes it: services/salesCalendar/access.js.
 *
 *   day       the India calendar day, a string, so it never moves with a clock's zone.
 *             It sorts in date order and is what every list is read by.
 *   startTime 'HH:mm' India time, or '' for all day.
 *   rev       goes up on every write; an edit names the rev it saw, so two people
 *             editing at once cannot silently overwrite each other.
 *   remindAt  when the one reminder goes out; null = none, or already sent. The sweep
 *             claims it by setting it to null, so it is sent once.
 *   clientId  made by the browser / phone per form, unique per person: a double tap or
 *             a retried request makes one event.
 *
 * Never hard-deleted: `deletedAt` takes it off the calendar, `history` says who did what.
 */
const PersonSchema = new mongoose.Schema(
  { user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, name: { type: String, default: '', maxlength: 120 } },
  { _id: false },
);

const HistorySchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, default: '' },
    // created | edited | moved | done | reopened | deleted
    action: { type: String, required: true },
    note: { type: String, default: '', maxlength: 300 },
  },
  { _id: false },
);

const CalendarEventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, maxlength: TITLE_MAX },
    description: { type: String, default: '', maxlength: DESCRIPTION_MAX },
    category: { type: String, enum: EVENT_CATEGORIES, required: true },
    colour: { type: String, enum: ['', ...EVENT_COLOURS], default: '' },

    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    startTime: { type: String, default: '', match: /^(\d{2}:\d{2})?$/ },
    endTime: { type: String, default: '', match: /^(\d{2}:\d{2})?$/ },

    assignees: { type: [PersonSchema], default: [] },
    /** For the whole sales (GTM) team, whoever is in it on the day. */
    wholeTeam: { type: Boolean, default: false },

    customer: {
      name: { type: String, default: '', maxlength: 120 },
      phone: { type: String, default: '', maxlength: 20 },
    },

    status: { type: String, enum: ['open', 'done'], default: 'open', required: true },
    /** How a customer follow-up went: the same words as the lead sheets. */
    outcome: { type: String, enum: ['', ...FOLLOW_UP_STATUS_KEYS], default: '' },
    outcomeNote: { type: String, default: '', maxlength: OUTCOME_NOTE_MAX },
    doneAt: { type: Date, default: null },
    doneByName: { type: String, default: '' },

    /** Minutes before the start; null = no reminder. */
    reminderMin: { type: Number, default: null },
    remindAt: { type: Date, default: null },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, default: '' },
    clientId: { type: String, default: undefined, maxlength: 64 },
    rev: { type: Number, default: 0, required: true },
    history: { type: [HistorySchema], default: [] },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'calendarevents' },
);

// Also built at startup by config/db.js ensureCriticalIndexes, same names (autoIndex is off in production).
CalendarEventSchema.index({ day: 1, _id: 1 }, { name: 'calendar_event_day' });
CalendarEventSchema.index(
  { createdBy: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'calendar_event_client' },
);
// The minute sweep: only events with a reminder still to send are in it.
CalendarEventSchema.index({ remindAt: 1 }, { partialFilterExpression: { remindAt: { $type: 'date' } }, name: 'calendar_event_remind' });

export default mongoose.models.CalendarEvent || mongoose.model('CalendarEvent', CalendarEventSchema);
