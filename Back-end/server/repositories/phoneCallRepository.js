import PhoneCall, { CALL_STATUSES } from '../models/PhoneCall.js';

export { CALL_STATUSES };

/**
 * Data access for the call log (models/PhoneCall.js). Every write is keyed by `_id`
 * (`<provider>:<call id>`), so a replayed webhook updates the same row, and the
 * conditional updates below never move a call backwards: a late "start" report cannot
 * undo the final one, and a replayed "missed" report cannot reopen a call somebody
 * already called back.
 */

/** A ringing row older than this never got its final report: the caller hung up first. */
export const RINGING_STALE_MS = 10 * 60 * 1000;

const LIST_FIELDS = {
  callerPhone: 1, customerName: 1, internal: 1, lead: 1, status: 1, durationSec: 1, startedAt: 1, finalAt: 1,
  agent: 1, agentName: 1, agentPhone: 1, rungCount: 1, usualAgent: 1, usualAgentName: 1, callback: 1, ownership: 1,
  // Only whether there is one — the link itself never leaves the server.
  recordingUrl: 1,
};

const isDuplicateKey = (err) => err?.code === 11000;

/** status filter → query. 'missed' includes rows that rang and never got a final report. */
export function statusClause(status, now = new Date()) {
  const stale = new Date(now.getTime() - RINGING_STALE_MS);
  if (status === CALL_STATUSES.ANSWERED) return { status: CALL_STATUSES.ANSWERED };
  if (status === CALL_STATUSES.MISSED) {
    return { $or: [{ status: CALL_STATUSES.MISSED }, { status: CALL_STATUSES.RINGING, startedAt: { $lt: stale } }] };
  }
  return {};
}

/** Open "to call back" rows, leaving out a call that is still ringing right now. */
export function openCallbackClause(now = new Date()) {
  const stale = new Date(now.getTime() - RINGING_STALE_MS);
  return {
    'callback.needed': true,
    $or: [{ status: { $ne: CALL_STATUSES.RINGING } }, { startedAt: { $lt: stale } }],
  };
}

const and = (...parts) => {
  const list = parts.filter((p) => p && Object.keys(p).length);
  if (!list.length) return {};
  return list.length === 1 ? list[0] : { $and: list };
};

const afterClause = (cursor) => (cursor
  ? { $or: [{ startedAt: { $lt: cursor.at } }, { startedAt: cursor.at, _id: { $lt: cursor.id } }] }
  : {});

class PhoneCallRepository {
  /**
   * Insert the call if it is new; otherwise apply `set` (may be empty). One retry on a
   * duplicate-key race (two reports for the same call arriving at the same instant).
   */
  async upsert(id, { insert, set = {} }) {
    const update = { $setOnInsert: insert };
    if (Object.keys(set).length) update.$set = set;
    // Fields in `set` must not also be in $setOnInsert (MongoDB rejects the conflict).
    for (const k of Object.keys(set)) delete update.$setOnInsert[k];
    try {
      await PhoneCall.updateOne({ _id: id }, update, { upsert: true });
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
      await PhoneCall.updateOne({ _id: id }, update, { upsert: true });
    }
  }

  /**
   * Settle a call as missed — unless a report already said it was answered: a call that
   * was answered never becomes a missed one, in whatever order the reports arrive.
   * @returns {Promise<boolean>} whether the call is (now) missed
   */
  async settleMissed(id, set) {
    const res = await PhoneCall.updateOne({ _id: id, status: { $ne: CALL_STATUSES.ANSWERED } }, { $set: set });
    return res.matchedCount === 1;
  }

  /** Mark a missed call "to call back" — unless someone already did, or it was answered. */
  async openCallback(id, { owner, ownerName, dueAt = null }) {
    await PhoneCall.updateOne(
      { _id: id, 'callback.doneAt': null, status: { $ne: CALL_STATUSES.ANSWERED } },
      { $set: { 'callback.needed': true, 'callback.owner': owner, 'callback.ownerName': ownerName, 'callback.dueAt': dueAt } },
    );
  }

  /** Queue the "we will call you back" message, once per call however often it is reported. */
  async queueText(id) {
    await PhoneCall.updateOne({ _id: id, 'callback.needed': true, 'callback.text': null }, { $set: { 'callback.text': 'due' } });
  }

  /** Messages to send for calls still to call back. Rides phone_call_status. */
  async findTextsDue(since, limit) {
    return PhoneCall.find({
      status: CALL_STATUSES.MISSED, startedAt: { $gte: since }, 'callback.needed': true, 'callback.text': 'due',
    }).sort({ startedAt: -1 }).limit(limit).select({ _id: 1 }).lean();
  }

  /** Compare-and-set on the message's state: the call, or null when another server has it. */
  async moveText(id, from, to) {
    return PhoneCall.findOneAndUpdate(
      { _id: id, 'callback.text': from }, { $set: { 'callback.text': to } }, { returnDocument: 'after' },
    ).select({ callerPhone: 1, customerName: 1, 'callback.ownerName': 1 }).lean();
  }

  /** Whether this customer already got the message for another call. Rides phone_call_caller. */
  async textedSince(callerPhone, since, exceptId) {
    return !!(await PhoneCall.exists({
      callerPhone, startedAt: { $gte: since }, _id: { $ne: exceptId }, 'callback.text': { $in: ['sending', 'sent'] },
    }));
  }

  /**
   * One open call back per customer: of their open missed calls only the newest stays
   * open, with how many times they have tried. Computed from the rows, not counted up,
   * so replays and calls recorded in any order end in the same place.
   */
  async mergeCallbacks(callerPhone, at) {
    if (!callerPhone) return;
    const open = { callerPhone, status: CALL_STATUSES.MISSED, 'callback.needed': true };
    const newest = await PhoneCall.findOne(open).sort({ startedAt: -1, _id: -1 }).select({ startedAt: 1 }).lean();
    if (!newest) return;
    await PhoneCall.updateMany(
      { ...open, _id: { $ne: newest._id }, startedAt: { $lte: newest.startedAt } },
      { $set: { 'callback.needed': false, 'callback.doneAt': at, 'callback.how': 'called_again' } },
    );
    const spoke = await PhoneCall.findOne({
      callerPhone, startedAt: { $lt: newest.startedAt },
      $or: [{ status: CALL_STATUSES.ANSWERED }, { 'callback.how': { $in: ['button', 'answered_later'] } }],
    }).sort({ startedAt: -1 }).select({ startedAt: 1 }).lean();
    const attempts = await PhoneCall.countDocuments({
      callerPhone, status: CALL_STATUSES.MISSED,
      startedAt: { $lte: newest.startedAt, ...(spoke ? { $gt: spoke.startedAt } : {}) },
    }, { limit: 99 });
    await PhoneCall.updateOne({ _id: newest._id, 'callback.needed': true }, { $set: { 'callback.attempts': Math.max(1, attempts) } });
  }

  /** Call backs past their time that the head was not told about. Rides phone_call_status. */
  async findCallbacksToEscalate(since, now, limit) {
    return PhoneCall.find({
      status: CALL_STATUSES.MISSED, startedAt: { $gte: since },
      'callback.needed': true, 'callback.dueAt': { $lte: now }, 'callback.escalatedAt': null,
    }).sort({ startedAt: -1 }).limit(limit).select({ _id: 1, 'callback.ownerName': 1 }).lean();
  }

  /** true once: a second sweep or replica gets false. */
  async claimEscalation(id, at) {
    const res = await PhoneCall.updateOne(
      { _id: id, 'callback.needed': true, 'callback.escalatedAt': null }, { $set: { 'callback.escalatedAt': at } },
    );
    return res.modifiedCount === 1;
  }

  /** The ringing call to announce, or null: already announced, over, too old, or one of us. */
  async claimRingAlert(id, since, at) {
    return PhoneCall.findOneAndUpdate(
      { _id: id, status: CALL_STATUSES.RINGING, internal: { $ne: true }, ringAlertAt: null, startedAt: { $gte: since } },
      { $set: { ringAlertAt: at } },
      { returnDocument: 'after' },
    ).lean();
  }

  /**
   * Counts for the calls report, for calls started in [from, to). One pass over the range
   * (phone_call_recent), which the service keeps to about a quarter.
   */
  async report(from, to, now = new Date()) {
    const missed = { $match: statusClause(CALL_STATUSES.MISSED, now) };
    const done = { $in: ['$callback.how', ['button', 'answered_later']] };
    // Judged by the FIRST try: "no answer" moves the due time on, which must not hide a late start.
    const late = { $ifNull: [{ $first: '$callback.tries.late' }, { $gt: ['$callback.doneAt', '$callback.dueAt'] }] };
    const [out] = await PhoneCall.aggregate([
      { $match: { startedAt: { $gte: from, $lt: to }, internal: { $ne: true } } },
      { $project: { status: 1, startedAt: 1, agent: 1, agentName: 1, durationSec: 1, callback: 1 } },
      { $facet: {
        answered: [
          { $match: { status: CALL_STATUSES.ANSWERED } },
          { $group: { _id: '$agent', name: { $last: '$agentName' }, calls: { $sum: 1 }, talkSec: { $sum: '$durationSec' } } },
        ],
        totals: [missed, { $group: {
          _id: null,
          missed: { $sum: 1 },
          waiting: { $sum: { $cond: ['$callback.needed', 1, 0] } },
          inTime: { $sum: { $cond: [{ $and: [done, { $not: [late] }] }, 1, 0] } },
          late: { $sum: { $cond: [{ $and: [done, late] }, 1, 0] } },
        } }],
        calledBack: [
          { $match: { 'callback.how': 'button' } },
          { $group: { _id: '$callback.doneBy', name: { $last: '$callback.doneByName' }, calls: { $sum: 1 } } },
        ],
        noAnswer: [
          { $match: { 'callback.tries.0': { $exists: true } } },
          { $unwind: '$callback.tries' },
          { $group: { _id: '$callback.tries.by', name: { $last: '$callback.tries.byName' }, calls: { $sum: 1 } } },
        ],
        missedByHour: [
          missed,
          { $group: { _id: { $hour: { date: '$startedAt', timezone: 'Asia/Kolkata' } }, calls: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ],
      } },
    ]);
    return { ...out, totals: out.totals[0] || null };
  }

  /** Calls ringing now. Rides phone_call_status. */
  async findRinging(since, limit) {
    return PhoneCall.find({ status: CALL_STATUSES.RINGING, startedAt: { $gte: since }, internal: { $ne: true } })
      .sort({ startedAt: -1 }).limit(limit)
      .select({ callerPhone: 1, customerName: 1, startedAt: 1, usualAgentName: 1 }).lean();
  }

  /**
   * Take an answered call whose customer's owner is not settled yet. Compare-and-set: one
   * worker gets the row, everyone else null. A claim older than `holdMs` was abandoned.
   */
  async claimOwnership(id, now, holdMs) {
    return PhoneCall.findOneAndUpdate(
      {
        _id: id, status: CALL_STATUSES.ANSWERED, 'ownership.outcome': null,
        $or: [{ 'ownership.claimedAt': null }, { 'ownership.claimedAt': { $lt: new Date(now.getTime() - holdMs) } }],
      },
      { $set: { 'ownership.claimedAt': now } },
      { returnDocument: 'after' },
    ).lean();
  }

  async settleOwnership(id, { outcome, lead, owner, ownerName, at }) {
    await PhoneCall.updateOne({ _id: id, 'ownership.outcome': null }, {
      $set: {
        'ownership.outcome': outcome, 'ownership.lead': lead, 'ownership.owner': owner,
        'ownership.ownerName': ownerName, 'ownership.at': at, ...(lead ? { lead } : {}),
      },
    });
  }

  /** Answered calls left unsettled. Rides phone_call_status. */
  async findOwnershipToSettle(since, finalBefore, limit) {
    return PhoneCall.find({
      status: CALL_STATUSES.ANSWERED, startedAt: { $gte: since }, finalAt: { $lt: finalBefore }, 'ownership.outcome': null,
    }).sort({ startedAt: -1 }).limit(limit).select({ _id: 1 }).lean();
  }

  /** An answered call needs no call back. */
  async clearCallback(id) {
    await PhoneCall.updateOne(
      { _id: id, 'callback.doneAt': null },
      { $set: { 'callback.needed': false } },
    );
  }

  /**
   * This caller got through to someone: their earlier missed calls are done. Only
   * calls BEFORE the answered one, so an old answered report cannot close a newer miss.
   */
  async closeCallbacksAnswered(callerPhone, before, { by, byName, at }) {
    if (!callerPhone) return 0;
    const res = await PhoneCall.updateMany(
      { callerPhone, 'callback.needed': true, startedAt: { $lt: before } },
      { $set: {
        'callback.needed': false, 'callback.doneAt': at, 'callback.doneBy': by,
        'callback.doneByName': byName, 'callback.how': 'answered_later',
      } },
    );
    return res.modifiedCount;
  }

  /** "Called back" by a person. Returns true if this click closed it. */
  async markCalledBack(id, { by, byName, at }) {
    const res = await PhoneCall.updateOne(
      { _id: id, 'callback.needed': true },
      { $set: {
        'callback.needed': false, 'callback.doneAt': at, 'callback.doneBy': by,
        'callback.doneByName': byName, 'callback.how': 'button',
      } },
    );
    return res.modifiedCount === 1;
  }

  /**
   * "I called, no answer": noted, and due again later. A second click by the same person
   * inside `quietMs` is the same try. Returns true if this click was counted.
   */
  async noteNoAnswer(id, { by, byName, at, late, dueAt, quietMs, keep }) {
    const res = await PhoneCall.updateOne(
      {
        _id: id, 'callback.needed': true,
        'callback.tries': { $not: { $elemMatch: { by, at: { $gt: new Date(at.getTime() - quietMs) } } } },
      },
      {
        $push: { 'callback.tries': { $each: [{ by, byName, at, late }], $slice: -keep } },
        $set: { 'callback.dueAt': dueAt, 'callback.escalatedAt': null },
      },
    );
    return res.modifiedCount === 1;
  }

  /** The salesperson who answered this caller last, before `before`. */
  async lastAnsweredBefore(callerPhone, before) {
    if (!callerPhone) return null;
    return PhoneCall.findOne({
      callerPhone, status: CALL_STATUSES.ANSWERED, agent: { $ne: null }, startedAt: { $lt: before },
    })
      .sort({ startedAt: -1 })
      .select({ agent: 1, agentName: 1 })
      .lean();
  }

  /**
   * Missed calls still to call back that nobody was told about, since `since` — with the
   * callers who hung up before anyone was rung (no final report). Rides phone_call_status.
   */
  async findMissedToAlert(since, limit, now = new Date()) {
    return PhoneCall.find({
      ...statusClause(CALL_STATUSES.MISSED, now), startedAt: { $gte: since },
      'callback.needed': true, 'callback.doneAt': null, 'callback.alertedAt': null,
    })
      .sort({ startedAt: -1 })
      .limit(limit)
      .select({ _id: 1, startedAt: 1, lead: 1, 'callback.owner': 1, 'callback.ownerName': 1 })
      .lean();
  }

  /** Mark a missed call as told. true once: a second sweep or replica gets false. */
  async claimMissedAlert(id, at) {
    const res = await PhoneCall.updateOne({ _id: id, 'callback.alertedAt': null }, { $set: { 'callback.alertedAt': at } });
    return res.modifiedCount === 1;
  }

  async findById(id) {
    return PhoneCall.findById(String(id)).lean();
  }

  /** One page, newest first. Returns up to limit + 1 rows (the extra one = there is more). */
  async list({ query, cursor, limit }) {
    return PhoneCall.find(and(query, afterClause(cursor)))
      .sort({ startedAt: -1, _id: -1 })
      .limit(limit + 1)
      .select(LIST_FIELDS)
      .maxTimeMS(5000)
      .lean();
  }

  /** A caller's latest calls (lead page). */
  async forCaller(callerPhone, limit = 10) {
    if (!callerPhone) return [];
    return PhoneCall.find({ callerPhone })
      .sort({ startedAt: -1, _id: -1 })
      .limit(Math.min(Math.max(limit, 1), 20))
      .select(LIST_FIELDS)
      .lean();
  }

  /** Counted up to `cap` (a badge, not a report), on the indexes. */
  async count(query, cap = 999) {
    return PhoneCall.countDocuments(query, { limit: cap }).maxTimeMS(5000);
  }
}

export default new PhoneCallRepository();
