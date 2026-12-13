/**
 * Rexa's pure rules, ported from the website (Front-end/web/src/components/rexa/
 * and lib/festival/festivalTheme.ts) so the app's Rexa behaves the same:
 * which outfit she wears, how the server's answer is read, where her links go,
 * and what is sent back as history. No React Native here, so `npm test` runs it.
 *
 * Money: prices come only from `cards` events, which the server builds from the
 * catalogue. Nothing here reads a price out of her text.
 */

export type RexaMood =
  | 'greeting' | 'idle' | 'thinking' | 'looking' | 'happy' | 'sorry' | 'oh' | 'cool' | 'laugh'
  | 'wow' | 'sass' | 'meh' | 'mad';

export type RexaLook = 'regular' | 'christmas';

// ── outfit (festival switch) ─────────────────────────────────────────────────

export type PublicFestivalTheme = { themeKey: string; startsAt: string | null; endsAt: string | null; live?: boolean };

/** Inside the admin's dates (an open end counts as live). Same rule as the website. */
export function isFestivalLive(theme: PublicFestivalTheme | null | undefined, now: number = Date.now()): boolean {
  if (!theme) return false;
  const start = theme.startsAt ? Date.parse(theme.startsAt) : NaN;
  const end = theme.endsAt ? Date.parse(theme.endsAt) : NaN;
  if (!Number.isNaN(start) && start > now) return false;
  if (!Number.isNaN(end) && end <= now) return false;
  return true;
}

/** Santa hat while the store's Christmas theme is live, else her jacket. */
export function lookFor(theme: PublicFestivalTheme | null | undefined, now: number = Date.now()): RexaLook {
  return theme?.themeKey === 'christmas' && isFestivalLive(theme, now) ? 'christmas' : 'regular';
}

// ── the answer stream ────────────────────────────────────────────────────────

export type RexaCard = {
  id: string;
  name: string;
  brand: string | null;
  price: number;
  mrp: number | null;
  stock: 'in' | 'low' | 'out' | 'backorder' | null;
  href: string;
  image: string | null;
};
export type RexaMore = { href: string; total: number | null };
export type RexaOrderLink = { ref: string; href: string };
export type RexaStatus = { enabled: boolean; signedIn: boolean; firstName?: string | null };

export type RexaEvent =
  | { event: 'status'; data: { phase: 'thinking' | 'looking'; tool?: string } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'replace'; data: { text: string } }
  | { event: 'cards'; data: { products: RexaCard[]; more?: RexaMore } }
  | { event: 'orders'; data: { orders: RexaOrderLink[] } }
  | { event: 'actions'; data: { team: boolean; signIn: boolean } }
  | { event: 'done'; data: { mood: 'happy' | 'sorry'; remaining?: number } }
  | { event: 'error'; data: { code: string; message: string } };

/** Splits SSE text into events. Comments (": ping") and malformed events are skipped. */
export function parseSse(text: string): RexaEvent[] {
  const events: RexaEvent[] = [];
  for (const block of text.replace(/\r\n/g, '\n').split('\n\n')) {
    let name = '';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) name = line.slice(7).trim();
      else if (line.startsWith('data: ')) data += line.slice(6);
    }
    if (!name || !data) continue;
    try {
      events.push({ event: name, data: JSON.parse(data) } as RexaEvent);
    } catch {
      /* a malformed event is skipped, never fatal */
    }
  }
  return events;
}

/** "See all" — only ever the store's own search. */
export function safeMore(more: unknown): RexaMore | null {
  const m = more as Partial<RexaMore> | null | undefined;
  if (!m || typeof m.href !== 'string' || !m.href.startsWith('/products/search?q=')) return null;
  const total = typeof m.total === 'number' && Number.isFinite(m.total) && m.total > 0 ? Math.floor(m.total) : null;
  return { href: m.href, total };
}

/** One Rexa reply, folded from the events the way the website's panel folds them. */
export type Reply = {
  text: string;
  cards: RexaCard[];
  more: RexaMore | null;
  orders: RexaOrderLink[];
  team: boolean;
  signIn: boolean;
  sorry: boolean;
  error: boolean;
  looked: boolean;
};

export function foldReply(events: RexaEvent[]): Reply {
  const r: Reply = { text: '', cards: [], more: null, orders: [], team: false, signIn: false, sorry: false, error: false, looked: false };
  for (const e of events) {
    switch (e.event) {
      case 'status': if (e.data?.phase === 'looking') r.looked = true; break;
      case 'delta': r.text += String(e.data?.text ?? ''); break;
      case 'replace': r.text = String(e.data?.text ?? ''); break;
      case 'cards':
        r.cards = Array.isArray(e.data?.products) ? e.data.products.filter(validCard) : [];
        r.more = safeMore(e.data?.more);
        break;
      case 'orders': r.orders = Array.isArray(e.data?.orders) ? e.data.orders.filter((o) => typeof o?.href === 'string') : []; break;
      case 'actions': r.team = r.team || !!e.data?.team; r.signIn = r.signIn || !!e.data?.signIn; break;
      case 'done': r.sorry = e.data?.mood === 'sorry'; break;
      case 'error': r.error = true; r.text = String(e.data?.message || FALLBACK_ERROR); break;
      default: break;
    }
  }
  r.text = r.text.trim();
  if (!r.text && !r.cards.length && !r.error) { r.error = true; r.text = FALLBACK_ERROR; }
  return r;
}

function validCard(c: unknown): c is RexaCard {
  const x = c as Partial<RexaCard> | null;
  return !!x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.href === 'string'
    && typeof x.price === 'number' && Number.isFinite(x.price);
}

export const FALLBACK_ERROR = 'Rexa could not answer just now. Please try again.';
export const BUSY_ERROR = 'Rexa needs a short breather. Try again in a minute.';

// ── links: website paths → app routes ────────────────────────────────────────

/** /products/<slug> → /product/<slug>; anything else → null (no link). */
export function productRoute(href: string): string | null {
  const m = /^\/products\/([^/?#]+)$/.exec(href);
  return m && m[1] !== 'search' ? `/product/${m[1]}` : null;
}

/** /orders/<id> → /order/<id>. */
export function orderRoute(href: string): string | null {
  const m = /^\/orders\/([A-Za-z0-9_-]+)$/.exec(href);
  return m ? `/order/${m[1]}` : null;
}

/** /products/search?q=… → the app's /search?q=… */
export function searchRoute(more: RexaMore): string {
  const q = new URLSearchParams(more.href.split('?')[1] ?? '').get('q') ?? '';
  return `/search?q=${encodeURIComponent(q)}`;
}

export function percentOff(card: Pick<RexaCard, 'price' | 'mrp'>): number | null {
  if (!card.mrp || card.mrp <= card.price) return null;
  const pct = Math.round(((card.mrp - card.price) / card.mrp) * 100);
  return pct > 0 ? pct : null;
}

// ── conversation ─────────────────────────────────────────────────────────────

export type Turn = {
  id: number;
  from: 'you' | 'rexa';
  text: string;
  mood?: RexaMood;
  cards?: RexaCard[];
  more?: RexaMore | null;
  orders?: RexaOrderLink[];
  team?: boolean;
  signIn?: boolean;
  pending?: boolean;
  error?: boolean;
};
export type HistoryTurn = { role: 'user' | 'assistant'; text: string };

export const MAX_KEPT_TURNS = 30;
export const MAX_CHARS = 500;
export const HISTORY_SENT = 8;

export function historyFrom(turns: Turn[]): HistoryTurn[] {
  return turns
    .filter((t) => !t.pending && !t.error && t.text.trim())
    .slice(-HISTORY_SENT)
    .map((t) => ({ role: t.from === 'you' ? 'user' : 'assistant', text: t.text.slice(0, 800) }));
}

const CHEER: RexaMood[] = ['happy', 'sass', 'laugh', 'cool', 'greeting'];
export function moodAfterReply({ sorry, cards, id }: { sorry: boolean; cards: number; id: number }): RexaMood {
  if (sorry) return 'sorry';
  if (cards > 0) return 'wow';
  return CHEER[Math.abs(id) % CHEER.length];
}

// ── her words (same as rexaCharacter.ts on the website) ──────────────────────

export const REXA = {
  name: 'Rexa',
  tagline: 'Rider girl · zero chill · online',
  greeting: (firstName?: string | null) => (firstName ? `Yo ${firstName}, missed me? 😏` : 'Yo rider, I’m Rexa 😎'),
  intro: (signedIn: boolean) =>
    `Part shopping assistant, part hype girl, 100% judging your stock bumper. Tell me what you ride and I’ll make it look expensive${
      signedIn ? ', or I’ll go hunt down your order' : ''
    } 💅`,
  placeholder: 'Spill it, what do you ride?',
  starters: ['Make my Hilux a beast 🔥', 'Thar off-road glow-up', 'Where’s my order at?'],
  rides: [
    { label: 'Hilux', ask: 'What fits my Toyota Hilux?' },
    { label: 'Fortuner', ask: 'What fits my Toyota Fortuner?' },
    { label: 'Endeavour', ask: 'What fits my Ford Endeavour?' },
    { label: 'Defender', ask: 'What fits my Land Rover Defender?' },
    { label: 'BMW', ask: 'Upgrades for my BMW' },
    { label: 'Thar', ask: 'What fits my Mahindra Thar?' },
    { label: 'Jimny', ask: 'What fits my Maruti Jimny?' },
  ],
  christmas: {
    tagline: 'Santa’s favourite rider · online 🎄',
    greeting: (firstName?: string | null) => (firstName ? `Ho ho ho, ${firstName}! Missed me? 🎅` : 'Ho ho ho, rider! I’m Rexa 🎅'),
    intro: (signedIn: boolean) =>
      `Santa’s sleigh? Stock. Your ride? Not on my watch. Tell me what you drive and I’ll make it the main character this Christmas${
        signedIn ? ', or I’ll track down your order faster than a reindeer' : ''
      } 💅`,
    placeholder: 'Dear Rexa, all I want for Christmas is…',
    starters: ['Sleigh my Hilux 🎄🔥', 'Thar glow-up for the holidays', 'Where’s my order at?'],
  },
};

export function wordsFor(look: RexaLook) {
  return look === 'christmas' ? REXA.christmas : REXA;
}

const TYPING_MOODS: { pattern: RegExp; mood: RexaMood }[] = [
  { pattern: /\b(damag|broken|wrong item|refund|cancel|late|not (received|delivered)|complain|worst|angry)/i, mood: 'sorry' },
  { pattern: /\b(lol|haha+|hehe|lmao)\b|😂|🤣/i, mood: 'laugh' },
  { pattern: /\b(amazon|flipkart|other (shop|store|site)|cheaper (elsewhere|somewhere))\b/i, mood: 'mad' },
  { pattern: /\b(wow|omg|awesome|amazing|insane|crazy|love (it|this|you)|beast)\b|🔥|😍|🤩/i, mood: 'wow' },
  { pattern: /\b(stock (bumper|lights?|tyres?|wheels?|look|grille)|basic|boring|plain|rusty)\b/i, mood: 'sass' },
  { pattern: /^\s*(ok+|k|hmm+|fine|nvm|meh|whatever)\s*[.!]*\s*$/i, mood: 'meh' },
  { pattern: /\b(christmas|xmas|santa|gift|jingle|merry)\b|🎅|🎄/i, mood: 'greeting' },
  { pattern: /\b(hilux|fortuner|endeavour|defender|land ?cruiser|raptor|f-?150|bmw|mercedes|benz|audi|porsche|wrangler|gurkha|lexus|range ?rover)\b/i, mood: 'oh' },
  { pattern: /\b(thar|jimny|scorpio|off-?road|lift|bull ?bar|snorkel|winch|tyres?|wheels?|alloys?)\b/i, mood: 'cool' },
  { pattern: /\b(price|cost|how much|rate|cheap|offer|discount|emi)\b/i, mood: 'sass' },
  { pattern: /\b(order|track|deliver|shipping|where is|where’s)/i, mood: 'looking' },
  { pattern: /^\s*(hi|hey|hello|yo|hai|namaste)\b/i, mood: 'happy' },
];

/** Her face for what the shopper has typed (null = leave her as she is). */
export function moodForDraft(draft: string): RexaMood | null {
  const text = draft.trim();
  if (!text) return null;
  for (const { pattern, mood } of TYPING_MOODS) if (pattern.test(text)) return mood;
  return 'thinking';
}

/** The status line under her name. */
export function phaseText(phase: 'online' | 'thinking' | 'looking', typing: boolean, tagline: string): string {
  if (phase === 'looking') return 'Raiding the warehouse…';
  if (phase === 'thinking') return 'Cooking something spicy…';
  return typing ? 'Ooh, typing… I’m watching 👀' : tagline;
}
