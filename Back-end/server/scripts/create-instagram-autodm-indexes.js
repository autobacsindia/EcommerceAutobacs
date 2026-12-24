/**
 * Build the indexes for the Instagram comment auto-DM and direct messages (prod runs autoIndex off, so a
 * deploy never builds an index). Read from the schemas, so this cannot drift from them:
 *
 *   instagramcommentreplies
 *     igreply_comment_unique  { commentId: 1 } UNIQUE   one DM per comment — REQUIRED
 *     igreply_recent          { createdAt: -1, _id: -1 } the log, newest first
 *     igreply_status_recent   { status: 1, createdAt: -1, _id: -1 } the log by status
 *     igreply_ttl             { createdAt: 1 } TTL 365 days (flat collection, no arrays)
 *   instagramautodmrules
 *     igrule_active_created   { active: 1, createdAt: 1 } active rules, oldest first
 *   instagramconversations    the four indexes WhatsApp chats have: newest first, waiting
 *                             for a person, one person's chats, and the 90-day clean-up
 *                             TTL on the top-level `expiresAt` date (never on an array)
 *
 * The UNIQUE index is the idempotency guarantee: without it two deliveries of one
 * comment could both insert a row and both send. Run this BEFORE switching
 * INSTAGRAM_AUTODM_ENABLED to on. The collections are new and empty, so it is instant.
 * Direct messages do not depend on an index to stay once-only (the chat id is the primary
 * key), but without these the list gets slow and old chats are never cleaned up.
 * Safe to run more than once.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node scripts/create-instagram-autodm-indexes.js           # dry run: prints what it would do
 *   node scripts/create-instagram-autodm-indexes.js --apply   # build
 *
 * Rollback:
 *   db.instagramcommentreplies.dropIndex('<name>') for each name above;
 *   db.instagramautodmrules.dropIndex('igrule_active_created')
 *   db.instagramconversations.dropIndexes()
 *   (switch the feature off first — without the unique index a retry could DM twice).
 */
import mongoose from 'mongoose';
import InstagramAutoDmRule from '../models/InstagramAutoDmRule.js';
import InstagramCommentReply from '../models/InstagramCommentReply.js';
import InstagramConversation from '../models/InstagramConversation.js';

const APPLY = process.argv.includes('--apply');

/** [model, [keys, options][]] — every named index each schema declares. */
export const PLAN = [InstagramCommentReply, InstagramAutoDmRule, InstagramConversation].map((model) => [
  model,
  model.schema.indexes().filter(([, o]) => o?.name),
]);

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const out = [];
  for (const [model, indexes] of PLAN) {
    const coll = model.collection;
    const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
    for (const [keys, options] of indexes) {
      let state;
      if (existing.has(options.name)) state = 'already there';
      else if (apply) {
        await coll.createIndex(keys, options);
        state = 'built';
      } else state = 'would build';
      out.push([coll.collectionName, options.name, state]);
      log(`[instagram-autodm-indexes] ${coll.collectionName}.${options.name}: ${state}`);
    }
  }
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  // autoIndex off: importing the models must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(APPLY ? '[instagram-autodm-indexes] APPLY' : '[instagram-autodm-indexes] dry run (add --apply to build)');
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[instagram-autodm-indexes] failed:', err.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
