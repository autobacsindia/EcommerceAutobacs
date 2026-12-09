/**
 * Build the indexes the customer WhatsApp assistant (Rexa) reads through. Prod runs
 * autoIndex off, so a deploy never builds them. Safe to run more than once.
 *
 * whatsappconversations (new collection, starts empty — instant):
 *   wa_conversation_recent        the panel list, newest first
 *   wa_conversation_needs_human   the "Needs a person" list
 *   wa_conversation_owner         a salesperson's own chats ("Mine")
 *   wa_conversation_ttl           deletes a chat 90 days after its last message.
 *                                 WITHOUT IT old chats are never removed.
 * orders (existing collection — built in the background, the site stays up):
 *   order_shipping_phone          "where is my order?" — orders by delivery phone.
 *                                 Without it the assistant's order lookup scans the
 *                                 whole orders collection on every question.
 *
 * The specs are read from the models themselves, so this script cannot drift from
 * the schemas. Only the names listed below are touched — no other Order index.
 *
 * Run AFTER the code is deployed, and BEFORE AI_REPLY_MODE leaves `off`.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node --import=dotenv/config scripts/create-whatsapp-assistant-indexes.js           # dry run
 *   node --import=dotenv/config scripts/create-whatsapp-assistant-indexes.js --apply   # build
 *
 * Rollback: db.whatsappconversations.dropIndex('<name>') / db.orders.dropIndex('order_shipping_phone').
 */
import mongoose from 'mongoose';
import WhatsAppConversation from '../models/WhatsAppConversation.js';
import Order from '../models/Order.js';

const APPLY = process.argv.includes('--apply');

const named = (model, names) => model.schema.indexes()
  .filter(([, o]) => o?.name && (!names || names.includes(o.name)))
  .map(([keys, options]) => ({ model, keys, options }));

/** Every index this script owns. */
export const INDEXES = [
  ...named(WhatsAppConversation),
  ...named(Order, ['order_shipping_phone']),
];

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const out = [];
  for (const { model, keys, options } of INDEXES) {
    const coll = model.collection;
    const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
    let state;
    if (existing.has(options.name)) state = 'already there';
    else if (apply) {
      await coll.createIndex(keys, options);
      state = 'built';
    } else state = 'would build';
    out.push([`${coll.collectionName}.${options.name}`, state]);
  }
  for (const [name, state] of out) log(`[whatsapp-assistant-indexes] ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the models must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[whatsapp-assistant-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[whatsapp-assistant-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
