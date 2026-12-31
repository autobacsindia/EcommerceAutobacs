import mongoose from 'mongoose';
import { AUDIENCES, CALENDAR_NAME_MAX, COMPANY_COLOURS } from '../config/companyCalendar.js';
import { STAFF_TEAM_VALUES } from '../config/staff.js';

/**
 * A shared calendar with a name: "Training", "Showroom events". Who sees it (`audience`) and who
 * else adds to it (`editors`) is set once here; every event in it carries a copy of both, which
 * changes together with this row (repositories/companyCalendarRepository.js). So everything that
 * reads events, reminders and messages included, needs no second lookup.
 *
 *   ownerTeam  as on CompanyEvent: '' = an admin's, else the team whose current head (or HR) runs it
 *   log        who changed the name, the sharing, or closed it; the last CALENDAR_LOG_MAX
 *
 * Never deleted. Closing one hides its events; opening it again brings them back.
 */
const { ObjectId } = mongoose.Schema.Types;
const Person = new mongoose.Schema({ user: { type: ObjectId, ref: 'User', required: true }, name: { type: String, default: '', maxlength: 120 } }, { _id: false });

const CompanyCalendarSchema = new mongoose.Schema({
  name: { type: String, required: true, maxlength: CALENDAR_NAME_MAX },
  colour: { type: String, enum: COMPANY_COLOURS, required: true },
  audience: {
    mode: { type: String, enum: AUDIENCES, required: true },
    teams: { type: [{ type: String, enum: STAFF_TEAM_VALUES }], default: [] },
    people: { type: [Person], default: [] },
  },
  editors: { type: [Person], default: [] },
  ownerTeam: { type: String, enum: ['', ...STAFF_TEAM_VALUES], default: '' },
  closedAt: { type: Date, default: null },
  usedAt: { type: Date, default: null },
  log: { type: [new mongoose.Schema({ at: Date, by: ObjectId, byName: String, what: String }, { _id: false })], default: [] },
  createdBy: { type: ObjectId, ref: 'User', required: true },
  createdByName: { type: String, default: '' },
  rev: { type: Number, default: 0, required: true },
}, { timestamps: true, collection: 'companycalendars' });

export default mongoose.models.CompanyCalendar || mongoose.model('CompanyCalendar', CompanyCalendarSchema);
