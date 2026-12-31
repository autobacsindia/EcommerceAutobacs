import mongoose from 'mongoose';
import CompanyEvent from '../models/CompanyEvent.js';
import CompanyEventChange from '../models/CompanyEventChange.js';
import AppError from '../utils/AppError.js';
import { PERSONAL } from '../config/companyCalendar.js';
import calendarRepo, { sharedFields } from './companyCalendarRepository.js';
import noticeRepo from './companyNoticeRepository.js';

/** Data access for the company calendar. Who may do what: services/companyCalendar/access.js. */
async function inTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => fn(session));
  } finally {
    await session.endSession();
  }
}
const changeRow = (e, log) => ({ _id: `${e._id}:${e.rev}`, event: e._id, rev: e.rev, title: e.title, at: new Date(), ...(e.kind === PERSONAL && { personal: true }), ...log });

async function insert(doc, log, notice, session) {
  const cal = doc.calendar ? await calendarRepo.hold(doc.calendar, session) : null;
  if (doc.calendar && !cal) throw new AppError('This calendar was closed just now.', 409, { expose: true });
  const [row] = await CompanyEvent.create([cal ? { ...doc, ...sharedFields(cal) } : doc], { session });
  const e = row.toObject();
  await CompanyEventChange.create([changeRow(e, log)], { session });
  if (notice) await noticeRepo.add(notice, session);
  return e;
}
async function change({ id, rev, set, log, notice, status }, session) {
  const e = await CompanyEvent.findOneAndUpdate(
    { _id: id, rev, status }, { $set: set, $inc: { rev: 1 } }, { new: true, runValidators: true, session },
  ).lean();
  if (!e) return null;
  await CompanyEventChange.create([changeRow(e, log)], { session });
  if (notice) await noticeRepo.add(notice, session);
  return e;
}

const companyEventRepository = {
  findById: (id) => CompanyEvent.findById(id).lean(),

  /** The event and its first history row together, or neither. A repeated _id throws 11000. */
  create: (doc, log, notice) => inTransaction((session) => insert(doc, log, notice, session)),

  /** Compare-and-set on `rev`; null = someone else saved first. The history row and the waiting notice commit with it. */
  update: (id, rev, set, log, notice, status = 'live') => inTransaction((session) => change({ id, rev, set, log, notice, status }, session)),

  /** End one series and start the next in its place, together or not at all; null = someone else saved first. */
  split: (old, next) => inTransaction(async (session) => {
    if (!(await change({ ...old, status: 'live' }, session))) return null;
    return insert(next.doc, next.log, next.notice, session);
  }),

  /**
   * One person's answer in place of their last one, in one atomic step: two people answering at
   * once both count. Not a change to the event: no rev, no history, updatedAt stays. null = cancelled.
   */
  reply: (id, reply, { forgetBefore, notice }) => inTransaction(async (session) => {
    const isMine = { $and: [{ $eq: ['$$r.user', reply.user] }, ...(reply.onDay ? [{ $eq: ['$$r.onDay', reply.onDay] }] : [])] };
    const isOld = { $and: [{ $ne: ['$$r.onDay', ''] }, { $lt: ['$$r.onDay', forgetBefore] }] };
    const kept = { $filter: { input: { $ifNull: ['$replies', []] }, as: 'r', cond: { $not: [{ $or: [isMine, isOld] }] } } };
    const e = await CompanyEvent.findOneAndUpdate({ _id: id, status: 'live' }, [{ $set: { replies: { $concatArrays: [kept, reply.answer ? [{ $literal: reply }] : []] } } }], { new: true, timestamps: false, updatePipeline: true, session }).lean();
    if (e && notice) await noticeRepo.add(notice, session);
    return e;
  }),

  /** Live events that can fall in [from, to] and match `scope`. */
  inRange: (from, to, scope, limit) => CompanyEvent.find({ status: 'live', lastDay: { $gte: from }, firstDay: { $lte: to }, ...scope }, { description: 0 })
    .sort({ firstDay: 1, _id: 1 }).limit(limit).lean(),

  /** The same, for a search: newest first, so a cut-off list keeps the recent ones. */
  search: (from, to, filter, limit) => CompanyEvent.find({ status: 'live', lastDay: { $gte: from }, firstDay: { $lte: to }, ...filter })
    .sort({ firstDay: -1, _id: -1 }).limit(limit).maxTimeMS(5000).lean(),

  dueReminders: (now, limit) => CompanyEvent.find({ remindAt: { $lte: now }, status: 'live' }).sort({ remindAt: 1 }).limit(limit).lean(),
  /** Take the due reminder by moving to the next; false = another run did, or it was just edited. Not a change people made: no rev, no history. */
  moveReminder: async ({ _id, remindAt, rev }, next) => (await CompanyEvent.updateOne({ _id, remindAt, rev }, { $set: next })).modifiedCount === 1,

  /** One event's history, newest first. `beforeRev`: the last rev already shown. */
  changesOf: (event, beforeRev, limit) => CompanyEventChange.find({ event, ...(beforeRev == null ? {} : { rev: { $lt: beforeRev } }) })
    .sort({ rev: -1 }).limit(limit).lean(),

  /** Ids of the events `scope` matches, newest first: cancelled ones too, their history stays readable. */
  idsIn: async (scope, limit) => (await CompanyEvent.find(scope, { _id: 1 }).sort({ _id: -1 }).limit(limit).lean()).map((e) => e._id),
  /** Changes to every event (`events` null; never someone's personal ones) or to these, newest first, after `at` / `id`. */
  changesAcross: (events, after, limit) => CompanyEventChange.find({
    ...(events ? { event: { $in: events } } : { personal: { $ne: true } }),
    ...(after ? { $or: [{ at: { $lt: after.at } }, { at: after.at, _id: { $lt: after.id } }] } : {}),
  }).sort({ at: -1, _id: -1 }).limit(limit).lean(),
};

export default companyEventRepository;
