/**
 * List — and with --apply, repair — WhatsApp chats whose owner in the sales panel is not
 * the person the chat is assigned to in Waplify.
 *
 * Why they differ: until the owner sync (services/rexa/chatOwnerService.js), the panel
 * ran its own round-robin while Waplify ran another, and assignments made in Waplify
 * never reached the panel. New changes stay in step; this fixes the chats from before.
 *
 * For each chat with a message in the last --days (default 90, the chats' lifetime):
 *   same owner on both sides            → nothing.
 *   Waplify has someone                 → the panel follows Waplify (Waplify is where the
 *                                         salesperson calls and where the customer was
 *                                         first assigned).
 *   Waplify has nobody, panel has one   → the panel's owner is assigned in Waplify
 *                                         (only with WHATSAPP_MODE=live).
 * First it lists who is NOT linked: GTM members with no Waplify agent, and Waplify agents
 * no GTM member is linked to. Link them in the team screen (Waplify agent column) BEFORE
 * --apply — a chat whose Waplify agent has no panel login stays "Waplify only", unless
 * --keep-panel-owner: then the panel's owner keeps it and is assigned in Waplify (for chats
 * parked on a shared company agent such as "Autobacs India").
 *
 * One Waplify call per chat, spaced out (--delay-ms, default 250) to stay under its rate
 * limit. Read-only without --apply.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv — needs the owner's yes
 * before --apply, it changes prod data AND Waplify assignments):
 *   node --import=dotenv/config scripts/repair-whatsapp-chat-owners.js            # list only
 *   node --import=dotenv/config scripts/repair-whatsapp-chat-owners.js --apply    # repair
 *
 * Rollback: --apply writes every chat's previous owner to a JSON file in the OS temp
 * folder and prints its path; set those `owner` / `ownerName` / `waplifyOwnerId` values
 * back with a mongosh updateOne per row (Waplify-side moves: reassign in Waplify).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import conversations from '../repositories/whatsappConversationRepository.js';
import userRepository from '../repositories/userRepository.js';
import { waplifyOwnerOf, syncOwnerToWaplify, assignSyncOn, agentLinkReport } from '../services/rexa/chatOwnerService.js';

const argv = process.argv.slice(2);
const argOf = (name, dflt) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  const n = hit ? Number(hit.split('=')[1]) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : dflt;
};

const PAGE = 200;
const tail = (phone) => `…${String(phone).slice(-4)}`;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const defaultSleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Who still needs linking, printed before the chat list. */
export async function unlinkedReport({ fetchImpl, now = new Date(), log = console.log } = {}) {
  const { configured, agents, people } = await agentLinkReport({ fetchImpl, now });
  if (!configured) throw new Error('Waplify is not configured (WHATSAPP_PROVIDER=waplify and its API key)');
  const people0 = people.filter((p) => !p.agentId);
  const agents0 = agents.filter((a) => !a.linkedTo);
  log(`GTM members not linked to a Waplify agent: ${people0.length ? people0.map((p) => p.name + (p.how === 'missing' ? ' (linked agent gone)' : '')).join(', ') : 'none'}`);
  log(`Waplify agents no GTM member is linked to: ${agents0.length ? agents0.map((a) => a.name || a.agentId).join(', ') : 'none'}`);
  return { people: people0, agents: agents0 };
}

/**
 * @returns {Promise<{checked: number, rows: object[], failed: number}>} rows = the mismatches
 */
export async function repairOwners({
  apply = false, keepPanelOwner = false, days = 90, delayMs = 250, now = new Date(), fetchImpl, sleep = defaultSleep, log = console.log,
} = {}) {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const rows = [];
  let checked = 0;
  let failed = 0;
  let afterId = null;
  for (;;) {
    const page = await conversations.ownersPage({ since, afterId, limit: PAGE });
    if (!page.length) break;
    for (const c of page) {
      afterId = c._id;
      checked += 1;
      let w;
      try {
        w = await waplifyOwnerOf(c._id, { fetchImpl, now });
      } catch (err) {
        failed += 1;
        log(`  ${tail(c._id)}  could not read Waplify: ${err.message}`);
        continue;
      } finally {
        if (delayMs) await sleep(delayMs);
      }
      const panelId = idOf(c.owner);
      const sameAgent = (c.waplifyOwnerId || null) === (w.assignedTo || null);
      const samePerson = w.assignedTo ? (w.user ? idOf(w.user) === panelId : !panelId) : !panelId;
      if (samePerson && sameAgent) continue;

      const row = {
        phone: c._id,
        panel: c.ownerName || (panelId ? panelId : '(nobody)'),
        waplify: w.assignedTo ? (w.assignedToName || w.assignedTo) : '(nobody)',
        waplifyHasPanelLogin: w.assignedTo ? !!w.user : null,
        action: '',
        before: { owner: panelId || null, ownerName: c.ownerName || '', waplifyOwnerId: c.waplifyOwnerId || null },
      };
      const keepPanel = keepPanelOwner && w.assignedTo && !w.user && panelId;
      if (w.assignedTo && !keepPanel) {
        row.action = w.user ? `panel → ${w.user.name}` : 'panel → (Waplify only: no panel login with that e-mail/name)';
        if (samePerson) row.action = 'record Waplify agent id';
        if (apply) {
          await conversations.applyWaplifyOwner(c._id, {
            user: w.user, agentId: w.assignedTo, agentName: w.assignedToName, at: new Date(),
          });
        }
      } else if (panelId) {
        row.action = assignSyncOn() ? `Waplify → ${c.ownerName}` : 'Waplify → (skipped: WHATSAPP_MODE is not live)';
        if (apply && assignSyncOn()) {
          // The owner's e-mail, for the Waplify agent match.
          const user = (await userRepository.findLoginSummary(c.owner)) || { _id: c.owner, name: c.ownerName };
          const sync = await syncOwnerToWaplify(c._id, user, { fetchImpl, now: new Date() });
          row.action += ` [${sync.result}]`;
          if (sync.agentId) await conversations.setOwner(c._id, user, new Date(), sync.agentId);
        }
      } else {
        row.action = 'clear stale Waplify agent id';
        if (apply) await conversations.applyWaplifyOwner(c._id, { user: null, agentId: null, at: new Date() });
      }
      rows.push(row);
      log(`  ${tail(c._id)}  panel: ${row.panel}  |  Waplify: ${row.waplify}  →  ${row.action}`);
    }
    if (page.length < PAGE) break;
  }
  return { checked, rows, failed };
}

async function main() {
  const apply = argv.includes('--apply');
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the models must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[repair-whatsapp-chat-owners] ${apply ? 'APPLY' : 'DRY RUN (add --apply to repair)'}`);
  await unlinkedReport();
  const { checked, rows, failed } = await repairOwners({
    apply, keepPanelOwner: argv.includes('--keep-panel-owner'), days: argOf('days', 90), delayMs: argOf('delay-ms', 250),
  });
  console.log(`[repair-whatsapp-chat-owners] checked ${checked} chats: ${rows.length} differ, ${failed} could not be read`);
  if (apply && rows.length) {
    const file = path.join(os.tmpdir(), `repair-whatsapp-chat-owners-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(rows.map(({ phone, before }) => ({ phone, before })), null, 2));
    console.log(`[repair-whatsapp-chat-owners] previous owners saved for rollback: ${file}`);
  }
  await mongoose.disconnect();
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[repair-whatsapp-chat-owners] failed:', err.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
