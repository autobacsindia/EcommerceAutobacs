/**
 * Writes the staff catch-up ("What happened so far?") for the invented chats with the
 * REAL model and prints it, to read. Sends nothing, touches no database.
 *
 *   ANTHROPIC_API_KEY=… node scripts/rexa-eval/catchUp.js
 */
import { SCENARIOS } from './scenarios.js';

// Keep only what Node needs and the model key: no live service can be reached.
const KEEP = new Set(['PATH', 'HOME', 'TMPDIR', 'ANTHROPIC_API_KEY']);
for (const k of Object.keys(process.env)) if (!KEEP.has(k)) delete process.env[k];
process.env.NODE_ENV = 'test';
if (!process.env.ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY is not set'); process.exit(1); }

const { chatLines } = await import('../../services/rexa/catchUpService.js');
const { callCatchUp } = await import('../../services/rexa/catchUpClient.js');

const NEWEST = Date.parse('2027-01-04T06:00:00Z');
const messagesOf = (chat) => chat.map(([min, who, text, opt = {}], i) => ({
  _id: `m${i}`,
  text,
  at: new Date(NEWEST - min * 60_000 + i),
  type: opt.type || 'text',
  ...(who === 'c' ? { dir: 'in', by: 'customer' } : { dir: 'out', state: 'sent', by: who === 'ai' ? 'assistant' : 'staff', staffName: who }),
}));

const results = await Promise.all(SCENARIOS.map(async (s) => {
  try {
    return { s, out: await callCatchUp(chatLines(messagesOf(s.chat))) };
  } catch (e) {
    return { s, out: { error: e.reason || e.message } };
  }
}));
let cost = 0;
for (const { s, out } of results) {
  cost += out.costUsd || 0;
  console.log(`\n## ${s.id}`);
  for (const [part, value] of Object.entries(out.summary || { error: out.error })) {
    console.log(`${part}: ${Array.isArray(value) ? value.map((v) => `\n   - ${v}`).join('') : value}`);
  }
}
console.log(`\nCost $${cost.toFixed(4)} for ${results.length}`);
process.exit(0);
