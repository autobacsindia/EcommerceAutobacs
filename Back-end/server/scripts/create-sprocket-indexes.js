/**
 * Build the SprocketConversation indexes on a cluster (prod runs autoIndex off,
 * so a deploy never builds them). The collection is new and starts empty, so
 * this is instant and safe while the site is live. Safe to run more than once.
 *
 *   user_lastMessageAt          "my latest conversation"
 *   sprocket_conversation_ttl   deletes a conversation 30 days after its last
 *                               message. WITHOUT IT old chats are never removed.
 *
 * The specs are read from models/SprocketConversation.js itself, so this
 * script cannot drift from the schema.
 *
 * Run AFTER the code is deployed.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node --import=dotenv/config scripts/create-sprocket-indexes.js           # dry run
 *   node --import=dotenv/config scripts/create-sprocket-indexes.js --apply   # build
 *
 * Rollback: db.sprocketconversations.dropIndex('<name>') for each name above.
 */
import mongoose from 'mongoose';
import SprocketConversation from '../models/SprocketConversation.js';

const APPLY = process.argv.includes('--apply');

/** [keys, options] for every named index the schema declares. */
export const INDEXES = SprocketConversation.schema.indexes().filter(([, o]) => o?.name);

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const coll = SprocketConversation.collection;
  const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
  const out = [];
  for (const [keys, options] of INDEXES) {
    if (existing.has(options.name)) {
      out.push([options.name, 'already there']);
    } else if (apply) {
      await coll.createIndex(keys, options);
      out.push([options.name, 'built']);
    } else {
      out.push([options.name, 'would build']);
    }
  }
  for (const [name, state] of out) log(`[sprocket-indexes] ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the model must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[sprocket-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[sprocket-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
