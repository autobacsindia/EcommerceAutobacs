import crypto from 'crypto';
import helpfulFeedbackRepository from '../repositories/helpfulFeedbackRepository.js';
import { HELPFUL_COMMENT_MAX, HELPFUL_ITEMS } from '../config/helpfulFeedback.js';
import { cleanText } from '../utils/htmlSanitizer.js';
import { scrubContactDetails } from '../utils/clientErrorScrub.js';
import { keysetPage } from '../utils/listQuery.js';

const PAGE_SIZE = 20;
// `_id` holds the time it was made, so it is the newest-first order and is already indexed.
const NEWEST = { newest: { field: '_id', dir: -1, type: 'objectId', unique: true } };

const voteId = (item, voter) => crypto.createHash('sha256').update(`${item}:${voter}`).digest('hex');
const side = (helpful) => (helpful ? 'yes' : 'no');

async function swapVote(id, vote) {
  try {
    return await helpfulFeedbackRepository.swapVote(id, vote);
  } catch (err) {
    // Two first votes at the same moment (a double tap): the other one created the record.
    if (err?.code !== 11000) throw err;
    return helpfulFeedbackRepository.swapVote(id, vote);
  }
}

/**
 * Records one answer. Sending the same answer again changes nothing; sending the other
 * answer moves the vote from one total to the other. One comment is kept per vote.
 */
export async function recordHelpfulVote({ item, helpful, voter, comment }) {
  const id = voteId(item, voter);
  const before = await swapVote(id, { item, helpful });
  if (!before) await helpfulFeedbackRepository.addToTally(item, { [side(helpful)]: 1 });
  else if (before.helpful !== helpful) {
    await helpfulFeedbackRepository.addToTally(item, { [side(helpful)]: 1, [side(before.helpful)]: -1 });
  }

  const text = scrubContactDetails(cleanText(comment)).slice(0, HELPFUL_COMMENT_MAX).trim();
  if (!text || !(await helpfulFeedbackRepository.claimComment(id))) return;
  try {
    await helpfulFeedbackRepository.createComment({ item, helpful, comment: text });
  } catch (err) {
    await helpfulFeedbackRepository.releaseComment(id); // so a retry can still save it
    throw err;
  }
}

/** Yes / No totals for everything that has votes, the most "No" answers first. */
export async function helpfulSummary() {
  const rows = await helpfulFeedbackRepository.tallies([...HELPFUL_ITEMS]);
  return rows
    .map((r) => ({ item: r._id, yes: Math.max(0, r.yes), no: Math.max(0, r.no) }))
    .filter((r) => r.yes + r.no > 0)
    .sort((a, b) => b.no - a.no || b.yes - a.yes || a.item.localeCompare(b.item));
}

/** Comments, newest first, one page at a time. */
export const helpfulComments = (cursor) => keysetPage({
  query: {},
  sorts: NEWEST,
  sortName: 'newest',
  cursor: typeof cursor === 'string' && cursor ? cursor : null,
  pageSize: PAGE_SIZE,
  find: (query, options) => helpfulFeedbackRepository.comments(query, options),
});
