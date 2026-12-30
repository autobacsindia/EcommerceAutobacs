import HelpfulVote from '../models/HelpfulVote.js';
import HelpfulTally from '../models/HelpfulTally.js';
import HelpfulComment from '../models/HelpfulComment.js';

/** "Was this helpful?" data access. The service holds the rules. */
const helpfulFeedbackRepository = {
  /** Saves the vote and returns the one it replaced (null for a first vote), in one step. */
  swapVote: (id, { item, helpful }) => HelpfulVote.findOneAndUpdate(
    { _id: id }, { $set: { item, helpful } }, { upsert: true, returnDocument: 'before' },
  ).lean(),
  addToTally: (item, inc) => HelpfulTally.updateOne({ _id: item }, { $inc: inc }, { upsert: true }),
  /** True for exactly one caller per vote. */
  claimComment: async (id) => (await HelpfulVote.updateOne(
    { _id: id, commented: { $ne: true } }, { $set: { commented: true } },
  )).modifiedCount === 1,
  releaseComment: (id) => HelpfulVote.updateOne({ _id: id }, { $unset: { commented: 1 } }),
  createComment: (doc) => HelpfulComment.create(doc),
  tallies: (items) => HelpfulTally.find({ _id: { $in: items } }).select('yes no').lean(),
  comments: (query, { sort, limit }) => HelpfulComment.find(query)
    .select('item helpful comment createdAt').sort(sort).limit(limit).lean(),
};

export default helpfulFeedbackRepository;
