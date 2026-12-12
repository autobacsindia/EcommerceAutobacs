import type { RexaMood } from './rexaMoods';

/**
 * Who is behind the chat: greeting, starters, ride chips and how her face reacts
 * while the shopper types. One object per character, so a second character
 * (different mindset, faces and sound) is a new object, not a new widget.
 *
 * The model's voice lives on the server (services/rexaWeb/persona.js); keep the
 * two in step. Nothing here states a price, stock or fitment: starters only ask.
 */
export type ChatCharacter = {
  name: string;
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
  name: 'Rexa',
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
