import LeadAutoAssignState from '../models/LeadAutoAssignState.js';

const STATE_ID = 'state';

/** When automatic lead hand-out started (models/LeadAutoAssignState.js). */
const leadAutoAssignStateRepository = {
  /** The start, written by the first caller only. Every later call reads the same date. */
  async since(now) {
    const doc = await LeadAutoAssignState.findOneAndUpdate(
      { _id: STATE_ID },
      { $setOnInsert: { since: now } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    ).lean();
    return doc.since;
  },
};

export default leadAutoAssignStateRepository;
