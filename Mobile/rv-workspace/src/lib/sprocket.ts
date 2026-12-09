/**
 * Sprocket's pure parts (same rules as RV web's components/sprocket): reading
 * the Server-Sent Events stream, folding events into the conversation, turning
 * an answer into paragraphs / bullets / bold / links, and deciding where a
 * link opens on the phone. Tested in tests/sprocket.test.ts.
 */
import type { SprocketEvent, SprocketMessage, SprocketRef, SprocketUsage } from '../api/sprocket';
import type { Access } from './roles';

/** The same four as RV web (SprocketChat QUICK_ACTIONS). */
export const QUICK_ACTIONS = [
  { label: 'My day', prompt: 'What should I do first today?' },
  { label: 'Hot leads', prompt: 'Which of my leads are hottest right now, and why?' },
  { label: 'Late follow-ups', prompt: 'Show my late follow-ups and what to do about each.' },
  { label: 'Find a product', prompt: 'Help me find a product. What fits a 2022 Mahindra Thar?' },
] as const;

/** The server's own limit (config/sprocket.js MAX_MESSAGE_CHARS). */
export const MAX_MESSAGE_CHARS = 2000;

/**
 * Splits a Server-Sent Events buffer into complete events; returns the
 * unfinished tail to keep for the next chunk. Comment lines (": ping") are skipped.
 */
export function parseSse(buffer: string): { events: SprocketEvent[]; rest: string } {
  const blocks = buffer.replace(/\r\n/g, '\n').split('\n\n');
  const rest = blocks.pop() ?? '';
  const events: SprocketEvent[] = [];
  for (const block of blocks) {
    let name = '';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) name = line.slice(7).trim();
      else if (line.startsWith('data: ')) data += line.slice(6);
    }
    if (!name || !data) continue;
    try {
      events.push({ event: name, data: JSON.parse(data) } as SprocketEvent);
    } catch {
      /* a malformed event is skipped, never fatal */
    }
  }
  return { events, rest };
}

export type Turn = SprocketMessage & { pending?: boolean; activity?: string; failed?: boolean };
export type ChatState = { turns: Turn[]; conversationId: string | null; usage: SprocketUsage | null; off: boolean };

const patchLast = (turns: Turn[], fn: (t: Turn) => Turn): Turn[] => {
  if (!turns.length) return turns;
  const next = turns.slice();
  next[next.length - 1] = fn(next[next.length - 1]);
  return next;
};

/** A question was sent: the person's line, and Sprocket's (still empty) answer under it. */
export function startTurn(state: ChatState, message: string): ChatState {
  return { ...state, turns: [...state.turns, { role: 'user', text: message }, { role: 'assistant', text: '', pending: true, activity: 'Thinking' }] };
}

/** One streamed event folded into the conversation (RV web SprocketChat.send). */
export function applyEvent(state: ChatState, e: SprocketEvent): ChatState {
  switch (e.event) {
    case 'delta':
      return { ...state, turns: patchLast(state.turns, (t) => ({ ...t, text: t.text + e.data.text, activity: undefined })) };
    case 'tool':
      return { ...state, turns: patchLast(state.turns, (t) => ({ ...t, activity: e.data.label })) };
    case 'done':
      return {
        ...state,
        conversationId: e.data.conversationId,
        usage: e.data.usage,
        turns: patchLast(state.turns, (t) => ({
          ...t, pending: false, activity: undefined, id: e.data.messageId, refs: e.data.refs, text: e.data.replaceText ?? t.text,
        })),
      };
    case 'error':
      return {
        ...state,
        off: state.off || e.data.off === true,
        turns: patchLast(state.turns, (t) => ({ ...t, pending: false, activity: undefined, failed: true, text: e.data.message })),
      };
    default:
      return state;
  }
}

/** The stream ended (or broke) with the answer still open: say so instead of spinning for ever. */
export function endTurn(state: ChatState, message = 'The connection dropped. Please try again.'): ChatState {
  return {
    ...state,
    turns: patchLast(state.turns, (t) => (t.pending ? { ...t, pending: false, failed: true, activity: undefined, text: t.text || message } : t)),
  };
}

/** While streaming, hide half-typed markers ("[[ref_" at the end) so they don't flash. */
export const streamingText = (text: string): string => text.replace(/\[\[[^\]]*$/, '');

export type Inline = { kind: 'text'; text: string; bold: boolean } | { kind: 'ref'; ref: SprocketRef };
export type Block = { kind: 'p'; parts: Inline[] } | { kind: 'ul'; items: Inline[][] };

const MARKER = /\[\[(ref_\d+)\]\]/g;
const BOLD = /\*\*([^*]+)\*\*/g;
const BULLET = /^\s*(?:[•\-*]|\d+[.)])\s+/;

function bold(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(BOLD)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ kind: 'text', text: text.slice(last, at), bold: false });
    out.push({ kind: 'text', text: m[1], bold: true });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last), bold: false });
  return out;
}

/** Markers the server did not return with this answer (the model made them up) vanish. */
function inline(text: string, refs: Map<string, SprocketRef>): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(MARKER)) {
    const at = m.index ?? 0;
    out.push(...bold(text.slice(last, at)));
    const ref = refs.get(m[1]);
    if (ref) out.push({ kind: 'ref', ref });
    last = at + m[0].length;
  }
  out.push(...bold(text.slice(last)));
  return out;
}

/** An answer as paragraphs and bullet lists; never HTML. */
export function toBlocks(text: string, refs: SprocketRef[] = []): Block[] {
  const byKey = new Map(refs.map((r) => [r.key, r]));
  return text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p): Block => {
    const lines = p.split('\n');
    if (lines.every((l) => BULLET.test(l))) return { kind: 'ul', items: lines.map((l) => inline(l.replace(BULLET, ''), byKey)) };
    return { kind: 'p', parts: inline(p.replace(/^#+\s*/gm, ''), byKey) };
  });
}

export type RefTarget =
  | { kind: 'screen'; pathname: '/tasks/[id]' | '/leads/[id]'; id: string }
  /** `list` picks the order screen's view: the work view ('processing') or a seller's own order ('mine'). */
  | { kind: 'order'; id: string; list: 'processing' | 'mine' }
  | { kind: 'tab'; pathname: '/leads' }
  | { kind: 'web'; url: string };

const APP_ID = /^[A-Za-z0-9_-]{1,40}$/;
const PRODUCT = /^\/products\/[A-Za-z0-9\-._~%]+$/;
const META_LEADS = /^\/(admin|team)\/meta-leads$/;

type RefAccess = Pick<Access, 'tasks' | 'orderLists' | 'workQueues' | 'websiteLeads' | 'metaLeads'>;

/**
 * Where a link in an answer opens on the phone, or null (then no link is drawn —
 * never one that ends on a screen this person does not have). `webBase` is the
 * website's address from the app's config; without it product links are not drawn.
 */
export function refTarget(ref: SprocketRef, access: RefAccess, webBase: string | null): RefTarget | null {
  const id = (ref.id ?? '').trim();
  if (ref.type) {
    if (!APP_ID.test(id)) return null;
    if (ref.type === 'order') {
      if (!access.orderLists.length && !access.workQueues.length) return null;
      // Same split as RV web's entityLinks: the work view where this person has it, else a seller's own order page.
      const work = access.orderLists.includes('processing') || !access.orderLists.includes('mine');
      return { kind: 'order', id, list: work ? 'processing' : 'mine' };
    }
    if (ref.type === 'task') return access.tasks ? { kind: 'screen', pathname: '/tasks/[id]', id } : null;
    return access.websiteLeads ? { kind: 'screen', pathname: '/leads/[id]', id } : null;
  }
  const href = ref.href ?? '';
  if (href.includes('..')) return null;
  if (META_LEADS.test(href)) return access.metaLeads ? { kind: 'tab', pathname: '/leads' } : null;
  if (PRODUCT.test(href) && webBase && /^https:\/\//.test(webBase)) return { kind: 'web', url: `${webBase.replace(/\/+$/, '')}${href}` };
  return null;
}
