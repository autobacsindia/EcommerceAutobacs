/**
 * Build the RV Chats phone-notification indexes (prod runs autoIndex off, so a
 * deploy never builds them). The collection is new and starts empty, so this is
 * instant and safe while the site is live. Safe to run more than once.
 *
 *   chatpushdevices.chat_push_token  unique — one row per phone; a phone that signs in
 *                                    as someone else moves to them (no notifications
 *                                    for the previous person on a shared phone)
 *   chatpushdevices.chat_push_user   a person's phones, newest first
 *
 * Run AFTER the code is deployed (old code ignores this collection). Until it is
 * run, everything still works; two app launches racing on one new token could
 * leave a duplicate row (that phone would get a notification twice).
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node --import=dotenv/config scripts/create-chat-push-indexes.js           # dry run
 *   node --import=dotenv/config scripts/create-chat-push-indexes.js --apply   # build
 *
 * Rollback: db.chatpushdevices.dropIndex('chat_push_token') / dropIndex('chat_push_user').
 */
import mongoose from 'mongoose';
import ChatPushDevice from '../models/ChatPushDevice.js';

const APPLY = process.argv.includes('--apply');

export const INDEXES = [
  [{ token: 1 }, { unique: true, name: 'chat_push_token' }],
  [{ user: 1, updatedAt: -1 }, { name: 'chat_push_user' }],
];

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const coll = ChatPushDevice.collection;
  const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
  const out = [];
  for (const [keys, options] of INDEXES) {
    const label = `${coll.collectionName}.${options.name}`;
    if (existing.has(options.name)) out.push([label, 'already there']);
    else if (apply) {
      await coll.createIndex(keys, options);
      out.push([label, 'built']);
    } else out.push([label, 'would build']);
  }
  for (const [name, state] of out) log(`[chat-push-indexes] ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the model must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[chat-push-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[chat-push-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
