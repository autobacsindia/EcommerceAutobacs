import FollowUpDelay from '../models/FollowUpDelay.js';

/**
 * Data access for follow-up rows (models/FollowUpDelay.js). Append-only: there is
 * no delete here, past reasons and ladder entries are only ever $push-ed, and
 * every "set once" field is written with a filter that it is still unset.
 * Who/when/why lives in services/followUp/*.
 */
const LIST_MAX = 100;

const followUpDelayRepository = {
  model: FollowUpDelay,

  /**
   * The row for one step, created on first sight. A concurrent creator with the
   * same key loses on the unique index and reads the winner's row instead.
   */
  async ensure(key, fields) {
    try {
      return await FollowUpDelay.findOneAndUpdate(
        { key },
        { $setOnInsert: { key, ...fields } },
        { upsert: true, new: true, lean: true, setDefaultsOnInsert: true },
      );
    } catch (err) {
      if (err?.code !== 11000) throw err;
      return FollowUpDelay.findOne({ key }).lean();
    }
  },

  /** The admin assignments among `keys` (unique key index; only rows that carry one). */
  assignedByKeys: (keys) => (keys.length
    ? FollowUpDelay.find({ key: { $in: keys }, 'assigned.user': { $type: 'objectId' } }).select('key assigned').lean()
    : []),

  /**
   * An admin assigns an open step to a staff member: the holder from now on, and
   * an appended history line. Once late, the frozen `ownerAtLate` is replaced
   * only when it was nobody's (`reassignLate`) — a real person's delay stays theirs.
   * Null when the row has closed meanwhile.
   */
  assign: (id, { assigned, owner, historyEntry, reassignLate }) => FollowUpDelay.findOneAndUpdate(
    { _id: id, open: true },
    {
      $set: { assigned, owner, ...(reassignLate ? { ownerAtLate: owner } : {}) },
      $push: { assignments: { $each: [historyEntry], $slice: -50 } },
    },
    { new: true, lean: true, runValidators: true },
  ),

  /** Keep a not-yet-late row's deadline and owner in step with the order. */
  refreshBeforeLate: (id, { dueAt, remindAt, owner }) => FollowUpDelay.findOneAndUpdate(
    { _id: id, open: true, lateAt: null },
    { $set: { dueAt, remindAt, owner } },
    { new: true, lean: true },
  ),

  /** The step went late: freeze who owned it. Once only. */
  markLate: (id, { lateAt, ownerAtLate }) => FollowUpDelay.findOneAndUpdate(
    { _id: id, open: true, lateAt: null },
    { $set: { lateAt, ownerAtLate } },
    { new: true, lean: true },
  ),

  /** A later deadline (the parcel's date moved): the ladder waits for it. Never earlier. */
  pauseUntilAtLeast: (id, until) => FollowUpDelay.findOneAndUpdate(
    { _id: id, open: true },
    { $max: { pausedUntil: until } },
    { new: true, lean: true },
  ),

  /**
   * Claim one ladder level for one cycle AND record it, in one write.
   * Compare-and-set on the level and on the pause the sweep read, so a reason
   * saved mid-sweep (a new cycle) wins. True when this caller won and must send.
   */
  async claimLevel(id, level, cycle, pausedUntil, entry) {
    const res = await FollowUpDelay.updateOne(
      { _id: id, open: true, pausedUntil: pausedUntil ?? null, [`levels.${level}`]: { $ne: cycle } },
      { $set: { [`levels.${level}`]: cycle }, $push: { levelsReached: entry } },
    );
    return res.modifiedCount === 1;
  },

  /** The rows for a page of step keys — one read on `followup_key`. */
  findByKeys: (keys) => (keys.length ? FollowUpDelay.find({ key: { $in: keys } }).lean() : []),

  /** Append a reason; its next date (if any) becomes the pause. */
  addReason: (id, reason) => FollowUpDelay.findOneAndUpdate(
    { _id: id },
    {
      $push: { reasons: reason },
      ...(reason.nextAt ? { $set: { pausedUntil: reason.nextAt } } : {}),
    },
    { new: true, lean: true },
  ),

  /** Excuse a delay. Once only: an existing excuse is never replaced. */
  excuse: (id, excused) => FollowUpDelay.findOneAndUpdate(
    { _id: id, lateAt: { $type: 'date' }, excused: { $exists: false } },
    { $set: { excused } },
    { new: true, lean: true },
  ),

  resolve: (id, at, how) => FollowUpDelay.findOneAndUpdate(
    { _id: id, open: true },
    { $set: { open: false, resolvedAt: at, resolvedHow: how } },
    { new: true, lean: true },
  ),

  findById: (id) => FollowUpDelay.findById(id).lean(),
  findByKey: (key) => FollowUpDelay.findOne({ key }).lean(),

  /**
   * Open rows after `afterId`, oldest first — keyset on `followup_open`. With
   * `subject`, only that source's rows (rows written before subjects existed are
   * all orders, so 'order' also matches a missing subject).
   */
  openPage: (afterId, limit, subject = null) => FollowUpDelay.find({
    open: true,
    ...(afterId ? { _id: { $gt: afterId } } : {}),
    ...(subject ? { subject: subject === 'order' ? { $in: ['order', null] } : subject } : {}),
  })
    .sort({ open: 1, _id: 1 })
    .limit(limit)
    .select('key subject order ref itemId stage levelsReached open')
    .lean(),

  /**
   * Late rows, newest first, keyset on (lateAt, _id). One of `owner` / `team`
   * picks the index; neither → all teams (admin). `state` open | resolved | all.
   */
  listLate({ owner = null, team = null, from = null, to = null, state = 'all', before = null, limit = 50 } = {}) {
    const q = { lateAt: { $type: 'date' } };
    if (owner) q['ownerAtLate.user'] = owner;
    else if (team) q.team = team;
    if (from || to) {
      q.lateAt = { $type: 'date', ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) };
    }
    if (state === 'open') q.open = true;
    else if (state === 'resolved') q.open = false;
    if (before) {
      q.$or = [
        { lateAt: { $lt: before.lateAt } },
        { lateAt: before.lateAt, _id: { $lt: before.id } },
      ];
    }
    // Equality on owner/team + this sort is one range on its index.
    return FollowUpDelay.find(q).sort({ lateAt: -1, _id: -1 }).limit(Math.min(Math.max(1, limit), LIST_MAX)).lean();
  },

  /**
   * Items that went late per IST day and source since `since` (≤ 30 days) — one
   * range on `followup_late` (or `followup_team_late` with a team). Bounded by the
   * window: a few hundred rows a month.
   */
  lateTrend: ({ since, team = null }) => FollowUpDelay.aggregate([
    { $match: { lateAt: { $type: 'date', $gte: since }, ...(team ? { team } : {}) } },
    {
      $group: {
        _id: { day: { $dateToString: { format: '%Y-%m-%d', date: '$lateAt', timezone: 'Asia/Kolkata' } }, subject: { $ifNull: ['$subject', 'order'] } },
        late: { $sum: 1 },
        stillOpen: { $sum: { $cond: ['$open', 1, 0] } },
        excused: { $sum: { $cond: [{ $ifNull: ['$excused', false] }, 1, 0] } },
      },
    },
    { $sort: { '_id.day': 1, '_id.subject': 1 } },
    { $limit: 31 * 20 },
    { $project: { _id: 0, day: '$_id.day', subject: '$_id.subject', late: 1, stillOpen: 1, excused: 1 } },
  ]),

  forOrder: (orderId) => FollowUpDelay.find({ order: orderId }).sort({ enteredAt: 1 }).limit(200).lean(),
};

export default followUpDelayRepository;
