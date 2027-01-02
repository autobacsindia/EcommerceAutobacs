import { storefrontOrigin } from '../../utils/storefrontUrl.js';
import { MAX_REPLY_CHARS } from '../../config/whatsappAssistant.js';

/**
 * The last check before a drafted reply may go to a customer. Plain code, no model:
 * the persona TELLS the assistant never to invent a price or a link; this makes sure
 * of it. A reply that fails is not sent — the chat goes to a person instead.
 *
 *   price  every rupee amount in the reply must be a number a tool returned in this
 *          reply, or one already said earlier in this chat (which passed this same
 *          check then). A made-up price, a rounded one or a sum fails.
 *   link   every web address must be one a tool returned in this reply, one already
 *          said earlier in this chat, or the store's own site.
 *   seller to the customer Autobacs is the seller of everything (owner 2026-12-13: "like
 *          Amazon"). A reply that talks about suppliers, vendors, distributors or
 *          sourcing goes to a person instead.
 *
 * "2.6 lakh" / "₹2.6 lakh" / "1 crore" count as amounts too, with or without the ₹.
 *
 * Known limit, stated on purpose: a price written with no currency mark at all
 * ("it is 4500") is not seen as a price. The persona requires the ₹ form.
 */

// ₹12,499 · Rs. 12,499 · INR 12499 · 12,499/- · 12499 rupees · 12,499 രൂപ / रुपये · 2.6 lakh · 1 crore
const LAKH_CRORE = '(lakhs?|lacs?|crores?|ലക്ഷം|കോടി|लाख|करोड़|லட்சம்|கோடி)(?![a-z])';
const AMOUNT_PATTERNS = [
  new RegExp(`(?:₹|\\bRs\\.?|\\bINR)\\s*([0-9][0-9,]*(?:\\.[0-9]+)?)(?:\\s*${LAKH_CRORE})?`, 'gi'),
  /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:\/-|rupees?\b|രൂപ|रुपये|रुपए|ரூபாய்)/gi,
  new RegExp(`([0-9][0-9,]*(?:\\.[0-9]+)?)\\s*${LAKH_CRORE}`, 'gi'),
];
const CRORE = /^(?:crore|കോടി|करोड़|கோடி)/i;
const unitOf = (word) => (!word ? 1 : CRORE.test(word) ? 10_000_000 : 100_000);
const NUMBER = /[0-9][0-9,]*(?:\.[0-9]+)?/g;
// supplier(s) · vendor(s) · distributor(s) · wholesaler(s) · "source it/them/parts" · sourcing
const SELLER_TALK = /\b(?:suppliers?|vendors?|distributors?|wholesalers?|sourcing|source (?:it|them|this|that|parts?|products?|items?))\b/i;
const LINK = /\b(?:https?:\/\/|www\.)[^\s<>()[\]{}"'`]+/gi;

const toNumber = (s) => {
  const n = Number(String(s).replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};

/** Every rupee amount written in a piece of text. */
export function amountsIn(text) {
  const out = new Set();
  for (const re of AMOUNT_PATTERNS) {
    for (const m of String(text ?? '').matchAll(re)) {
      const n = toNumber(m[1]);
      if (n !== null) out.add(Math.round(n * unitOf(m[2]) * 100) / 100);
    }
  }
  return out;
}

/** Every number in a piece of text (tool results are JSON: prices are bare numbers). */
export function numbersIn(text) {
  const out = new Set();
  for (const m of String(text ?? '').matchAll(NUMBER)) {
    const n = toNumber(m[0]);
    if (n !== null) out.add(n);
  }
  return out;
}

const cleanLink = (raw) => String(raw).replace(/[.,;:!?…।*_~]+$/u, '').replace(/\/+$/, '').toLowerCase();

/** Every web address written in a piece of text, normalised for comparing. */
export function linksIn(text) {
  return new Set([...String(text ?? '').matchAll(LINK)].map((m) => cleanLink(m[0])));
}

/**
 * @param {string} reply - the drafted reply
 * @param {object} known
 * @param {string[]} known.toolResults - JSON of every tool result in this reply
 * @param {Iterable<string>} known.toolLinks - links tools returned in this reply
 * @param {string[]} known.earlierReplies - the assistant's earlier replies in this chat
 * @returns {{ ok: true } | { ok: false, problem: 'price'|'link'|'seller', detail: string }}
 */
export function checkReply(reply, { toolResults = [], toolLinks = [], earlierReplies = [] } = {}) {
  const seller = String(reply ?? '').match(SELLER_TALK);
  if (seller) return { ok: false, problem: 'seller', detail: `mentions "${seller[0]}"` };

  const allowedAmounts = new Set();
  for (const r of toolResults) for (const n of numbersIn(r)) allowedAmounts.add(n);
  for (const r of earlierReplies) for (const n of amountsIn(r)) allowedAmounts.add(n);
  for (const n of amountsIn(reply)) {
    if (!allowedAmounts.has(n)) return { ok: false, problem: 'price', detail: `₹${n} did not come from the catalogue` };
  }

  const origin = storefrontOrigin();
  const allowedLinks = new Set([...toolLinks].map(cleanLink));
  for (const r of earlierReplies) for (const l of linksIn(r)) allowedLinks.add(l);
  if (origin) {
    allowedLinks.add(cleanLink(origin));
    allowedLinks.add(cleanLink(origin.replace(/^https?:\/\//, '')));
    allowedLinks.add(cleanLink(origin.replace(/^https?:\/\//, 'www.')));
  }
  for (const l of linksIn(reply)) {
    if (!allowedLinks.has(l)) return { ok: false, problem: 'link', detail: 'a link that no lookup returned' };
  }
  return { ok: true };
}

// The customer asks for a link / the details again: then a repeat is what they want.
const ASKS_AGAIN = /\b(again|resend|re-send|once more|one more time|send (?:the |that |it |me )?(?:link|again)|link)\b|വീണ്ടും|ലിങ്ക്|फिर से|दोबारा|लिंक|மீண்டும்|லிங்க்/i;
const plain = (t) => String(t ?? '').toLowerCase().replace(/https?:\/\/\S+/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Never send the same product twice in a chat (owner 2026-12-16: "if a customer asks
 * for one thing, only one time the product should be sent"). Plain code after the
 * model, so it holds even when the model forgets the rule:
 *
 *   - the whole reply is the same as one already sent → nothing is sent;
 *   - a line with a product link already sent in this chat is removed, and so is the
 *     line just above it when that is the product's name / price (has a ₹ amount, no
 *     link) — unless the customer asked for the link or the details again;
 *   - if what is left is no real message (under MIN_LEFT letters), nothing is sent.
 *
 * @param {string} reply
 * @param {{ earlierReplies?: string[], customerText?: string }} ctx
 * @returns {{ text: string, skipped: boolean, removed: number }}
 */
const MIN_LEFT = 12;
export function dropRepeats(reply, { earlierReplies = [], customerText = '' } = {}) {
  const text = String(reply ?? '');
  const mine = plain(text);
  if (mine && earlierReplies.some((r) => plain(r) === mine)) return { text: '', skipped: true, removed: 0 };
  if (ASKS_AGAIN.test(String(customerText))) return { text, skipped: false, removed: 0 };
  const sent = new Set();
  for (const r of earlierReplies) for (const l of linksIn(r)) sent.add(l);
  if (!sent.size) return { text, skipped: false, removed: 0 };

  const lines = text.split('\n');
  const drop = new Set();
  lines.forEach((line, i) => {
    const links = [...linksIn(line)];
    if (!links.length || !links.every((l) => sent.has(l))) return;
    drop.add(i);
    const prev = i > 0 ? lines[i - 1] : '';
    if (prev && !linksIn(prev).size && amountsIn(prev).size) drop.add(i - 1);
  });
  if (!drop.size) return { text, skipped: false, removed: 0 };
  const left = lines.filter((_, i) => !drop.has(i)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const letters = plain(left).replace(/\s+/g, '').length;
  return { text: letters < MIN_LEFT ? '' : left, skipped: letters < MIN_LEFT, removed: drop.size };
}

// Our own notes on the chat (chatHistory.js), should the model ever copy one.
const SYSTEM_NOTE = /^\[[^\]]*(?:our sales team|our side wrote|you cannot open|not available to you|are not shown|later, )[^\]]*\][ \t]*\n?/gim;

/**
 * WhatsApp text: no markdown, no ref markers, bounded length (cut at a sentence end,
 * never through a link).
 */
export function tidyReply(raw) {
  let text = String(raw ?? '')
    .replace(/\[\[ref_\d+\]\]/g, '')
    .replace(SYSTEM_NOTE, '')
    .replace(/\*\*(.+?)\*\*/g, '$1') // **bold** → plain
    .replace(/^#{1,6}\s+/gm, '') // headings
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1: $2') // [text](url) → text: url
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length > MAX_REPLY_CHARS) {
    const cut = text.slice(0, MAX_REPLY_CHARS);
    const end = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    text = (end > MAX_REPLY_CHARS * 0.5 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(' '))).trim();
  }
  return text;
}

export default { checkReply, tidyReply, dropRepeats, amountsIn, numbersIn, linksIn };
