import { MOOD_IMAGE, MOOD_LABEL, XMAS_MOOD_IMAGE, REXA_FULL_IMAGE, type RexaLook, type RexaMood } from './rexaMoods';

/**
 * Who is behind the chat: greeting, starters, ride chips and how her face reacts
 * while the shopper types. One object per character, so a second character
 * (different mindset, faces and sound) is a new object, not a new widget.
 *
 * The model's voice lives on the server (services/rexaWeb/persona.js); keep the
 * two in step. Nothing here states a price, stock or fitment: starters only ask.
 */
/** The server's allowlist (services/rexaWeb/persona.js PERSONA_IDS). Order = picker order. */
export const PERSONA_IDS = ['rexa', 'brian'] as const;
export type PersonaId = (typeof PERSONA_IDS)[number];
export const DEFAULT_PERSONA: PersonaId = 'rexa';
export const isPersonaId = (v: unknown): v is PersonaId => typeof v === 'string' && (PERSONA_IDS as readonly string[]).includes(v);

export type ChatCharacter = {
  id: PersonaId;
  name: string;
  /** One line on the picker card. */
  pickLine: string;
  /** Upper body on the picker card and welcome screen. */
  fullImage: string;
  fullAlt: string;
  /** A face for every mood, per look (a character without a Christmas look reuses its regular faces). */
  faces: Record<RexaLook, Record<RexaMood, string>>;
  moodLabel: (mood: RexaMood) => string;
  /** Header line while answering / while the shopper types. */
  phases: { thinking: string; looking: string; typing: string };
  /** Says a hello line out loud on open (Rexa only: Brian has no voice). */
  speaks: boolean;
  tagline: string;
  greeting: (firstName?: string) => string;
  intro: (signedIn: boolean) => string;
  placeholder: string;
  /** Big tappable questions on the welcome screen. */
  starters: string[];
  /** "Pick your ride" chips: label shown, question asked. */
  rides: { label: string; ask: string }[];
  /** Her face while the shopper is typing (first match wins). */
  typingMoods: { pattern: RegExp; mood: RexaMood }[];
  typingMood: RexaMood;
  /** Words she uses while the Christmas theme is live (same rules: no prices, no offers). */
  christmas: {
    tagline: string;
    greeting: (firstName?: string) => string;
    intro: (signedIn: boolean) => string;
    placeholder: string;
    starters: string[];
  };
};

export const REXA: ChatCharacter = {
  id: 'rexa',
  name: 'Rexa',
  pickLine: 'Cheeky, sarcastic and fun. She’ll roast your stock bumper.',
  fullImage: REXA_FULL_IMAGE,
  fullAlt: 'Rexa, the Autobacs shopping assistant',
  faces: { regular: MOOD_IMAGE, christmas: XMAS_MOOD_IMAGE },
  moodLabel: (mood) => MOOD_LABEL[mood],
  phases: { thinking: 'Cooking something spicy…', looking: 'Raiding the warehouse…', typing: 'Ooh, typing… I’m watching 👀' },
  speaks: true,
  tagline: 'Rider girl · zero chill · online',
  greeting: (firstName) => (firstName ? `Yo ${firstName}, missed me? 😏` : 'Yo rider, I’m Rexa 😎'),
  intro: (signedIn) =>
    `Part shopping assistant, part hype girl, 100% judging your stock bumper. Tell me what you ride and I’ll make it look expensive${
      signedIn ? ', or I’ll go hunt down your order' : ''
    } 💅`,
  placeholder: 'Spill it, what do you ride?',
  starters: [
    'Make my Hilux a beast 🔥',
    'Thar off-road glow-up',
    'Where’s my order at?',
  ],
  rides: [
    { label: 'Hilux', ask: 'What fits my Toyota Hilux?' },
    { label: 'Fortuner', ask: 'What fits my Toyota Fortuner?' },
    { label: 'Endeavour', ask: 'What fits my Ford Endeavour?' },
    { label: 'Defender', ask: 'What fits my Land Rover Defender?' },
    { label: 'BMW', ask: 'Upgrades for my BMW' },
    { label: 'Thar', ask: 'What fits my Mahindra Thar?' },
    { label: 'Jimny', ask: 'What fits my Maruti Jimny?' },
  ],
  typingMoods: [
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
  ],
  typingMood: 'thinking',
  christmas: {
    tagline: 'Santa’s favourite rider · online 🎄',
    greeting: (firstName) => (firstName ? `Ho ho ho, ${firstName}! Missed me? 🎅` : 'Ho ho ho, rider! I’m Rexa 🎅'),
    intro: (signedIn) =>
      `Santa’s sleigh? Stock. Your ride? Not on my watch. Tell me what you drive and I’ll make it the main character this Christmas${
        signedIn ? ', or I’ll track down your order faster than a reindeer' : ''
      } 💅`,
    placeholder: 'Dear Rexa, all I want for Christmas is…',
    starters: [
      'Sleigh my Hilux 🎄🔥',
      'Thar glow-up for the holidays',
      'Where’s my order at?',
    ],
  },
};

/** Brian's faces, cropped from his character sheet. He is never drawn angry: a gentleman stays calm. */
const B = '/images/brian';
export const BRIAN_MOOD_IMAGE: Record<RexaMood, string> = {
  greeting: `${B}/smile.webp`,
  idle: `${B}/neutral.webp`,
  thinking: `${B}/thinking.webp`,
  looking: `${B}/thinking.webp`,
  happy: `${B}/happy.webp`,
  sorry: `${B}/sad.webp`,
  oh: `${B}/surprised.webp`,
  cool: `${B}/smile.webp`,
  laugh: `${B}/laugh.webp`,
  wow: `${B}/excited.webp`,
  sass: `${B}/wink.webp`,
  meh: `${B}/neutral.webp`,
  mad: `${B}/neutral.webp`,
};
const BRIAN_MOOD_LABEL: Record<RexaMood, string> = {
  greeting: 'Brian smiling hello',
  idle: 'Brian',
  thinking: 'Brian thinking',
  looking: 'Brian looking it up',
  happy: 'Brian smiling',
  sorry: 'Brian concerned',
  oh: 'Brian surprised',
  cool: 'Brian smiling',
  laugh: 'Brian laughing',
  wow: 'Brian delighted',
  sass: 'Brian winking',
  meh: 'Brian',
  mad: 'Brian',
};

const BRIAN_STARTERS = [
  'Recommend upgrades for my car',
  'Which LED headlights suit my car?',
  'Where is my order?',
];

export const BRIAN: ChatCharacter = {
  id: 'brian',
  name: 'Brian',
  pickLine: 'Polite, calm and professional. Clear answers, no fuss.',
  fullImage: `${B}/full.webp`,
  fullAlt: 'Brian, the Autobacs shopping assistant',
  faces: { regular: BRIAN_MOOD_IMAGE, christmas: BRIAN_MOOD_IMAGE },
  moodLabel: (mood) => BRIAN_MOOD_LABEL[mood],
  phases: { thinking: 'Thinking it through…', looking: 'Checking the catalogue…', typing: 'Listening…' },
  speaks: false,
  tagline: 'Your car accessories consultant · online',
  greeting: (firstName) => (firstName ? `Good to see you, ${firstName}.` : 'Hello, I’m Brian.'),
  intro: (signedIn) =>
    `I can help you choose the right accessories for your car and check what fits${
      signedIn ? ', or look up your orders' : ''
    }. May I know what you drive?`,
  placeholder: 'Ask me anything about your car…',
  starters: BRIAN_STARTERS,
  rides: REXA.rides,
  typingMoods: [
    { pattern: /\b(damag|broken|wrong item|refund|cancel|late|not (received|delivered)|complain|worst|angry)/i, mood: 'sorry' },
    { pattern: /\b(lol|haha+|hehe|lmao)\b|😂|🤣/i, mood: 'laugh' },
    { pattern: /\b(wow|awesome|amazing|love (it|this))\b|😍|🤩/i, mood: 'wow' },
    { pattern: /\b(order|track|deliver|shipping|where is|where’s)/i, mood: 'looking' },
    { pattern: /^\s*(hi|hey|hello|hai|namaste|good (morning|afternoon|evening))\b/i, mood: 'greeting' },
    { pattern: /\b(thanks|thank you|great|perfect)\b/i, mood: 'happy' },
  ],
  typingMood: 'idle',
  christmas: {
    tagline: 'Season’s greetings · online',
    greeting: (firstName) => (firstName ? `Season’s greetings, ${firstName}.` : 'Season’s greetings, I’m Brian.'),
    intro: (signedIn) =>
      `I’d be glad to help you find the right accessories for your car this Christmas${
        signedIn ? ', or check on your orders' : ''
      }. May I know what you drive?`,
    placeholder: 'Ask me anything about your car…',
    starters: BRIAN_STARTERS,
  },
};

export const CHARACTERS: Record<PersonaId, ChatCharacter> = { rexa: REXA, brian: BRIAN };
export const characterFor = (id: unknown): ChatCharacter => CHARACTERS[isPersonaId(id) ? id : DEFAULT_PERSONA];

/** Her words for this look (Christmas while the theme is live, else regular). */
export function wordsFor(look: 'regular' | 'christmas', character: ChatCharacter = REXA) {
  return look === 'christmas' ? character.christmas : character;
}

/** The face for what the shopper has typed so far (null = leave her as she is). */
export function moodForDraft(draft: string, character: ChatCharacter = REXA): RexaMood | null {
  const text = draft.trim();
  if (!text) return null;
  for (const { pattern, mood } of character.typingMoods) if (pattern.test(text)) return mood;
  return character.typingMood;
}
