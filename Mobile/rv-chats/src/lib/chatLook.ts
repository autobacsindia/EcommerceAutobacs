/**
 * The round icon a group, space or team-to-team chat shows instead of a photo.
 * Each one gets its own picture and colour so they can be told apart at a
 * glance (the owner asked for "unique icons" in the chat list). Pure —
 * tests/chatLook.test.ts.
 *
 * - Team Report (the whole company): megaphone, blue.
 * - A team's own space: that team's icon and colour (Accounts = calculator …).
 * - Between two teams: the OTHER team's icon and colour. The server names
 *   these chats with the reader's own team first ("Developer & Accounts"), so
 *   the part after "&" is the other team.
 * - Private spaces: a lock. Groups and topic spaces: an icon picked from the
 *   name (a "website" space gets a globe), else one picked by the name itself.
 * One-to-one chats return null: they show the person's photo or initials.
 */
import type { ComponentProps } from 'react';
import type { Ionicons } from '@expo/vector-icons';
import type { Channel } from '../api/types';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export type ChatLook = { icon: IconName; bg: string; fg: string };

/** Soft background + strong icon colour pairs, readable on white. */
const HUES = {
  blue: { bg: '#E3EEFB', fg: '#1F5FAE' },
  green: { bg: '#E2F3EA', fg: '#0B6B3A' },
  amber: { bg: '#FCEFD9', fg: '#A35F00' },
  violet: { bg: '#EEE6FA', fg: '#6236A8' },
  rose: { bg: '#FBE4EA', fg: '#B02A50' },
  teal: { bg: '#DDF2F1', fg: '#0D6E6A' },
  indigo: { bg: '#E5E8FA', fg: '#3343A3' },
  orange: { bg: '#FDE7DC', fg: '#B5461A' },
  slate: { bg: '#E9EDF1', fg: '#45535F' },
} as const;
type Hue = keyof typeof HUES;
const HUE_LIST: Hue[] = ['blue', 'green', 'amber', 'violet', 'rose', 'teal', 'indigo', 'orange'];

/** Each staff team (config/staff.js on the server): its icon and colour. */
const TEAMS: Record<string, { icon: IconName; hue: Hue; label: string }> = {
  sales: { icon: 'rocket', hue: 'blue', label: 'gtm' },
  procurement: { icon: 'cube', hue: 'amber', label: 'procurement' },
  accounts: { icon: 'calculator', hue: 'violet', label: 'accounts' },
  marketing: { icon: 'sparkles', hue: 'rose', label: 'marketing' },
  operations: { icon: 'car', hue: 'teal', label: 'operations' },
  developer: { icon: 'code-slash', hue: 'indigo', label: 'developer' },
  hr: { icon: 'id-card', hue: 'orange', label: 'hr' },
};
const teamByLabel = (label: string) =>
  Object.keys(TEAMS).find((t) => TEAMS[t].label === label.trim().toLowerCase() || t === label.trim().toLowerCase());

/** Words in a space's name that say what it is about. First match wins. */
const TOPICS: [RegExp, IconName][] = [
  [/website|site|web/, 'globe'],
  [/product|catalog/, 'pricetag'],
  [/order/, 'receipt'],
  [/report/, 'document-text'],
  [/design|creative|brand/, 'color-palette'],
  [/deliver|ship|courier|parcel/, 'bus'],
  [/pay|money|finance|refund/, 'wallet'],
  [/support|help|customer/, 'headset'],
  [/social|insta|reel|video/, 'videocam'],
  [/stock|inventory|warehouse/, 'file-tray-stacked'],
  [/hiring|career|interview/, 'briefcase'],
  [/idea|plan/, 'bulb'],
  [/dev|code|tech|app/, 'code-slash'],
];
/** For names that say nothing: a picture picked by the name, so it stays the same. */
const FALLBACK_ICONS: IconName[] = ['chatbubbles', 'flag', 'star', 'leaf', 'flash', 'planet', 'diamond', 'compass', 'book', 'heart', 'trophy', 'musical-notes'];

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}
const look = (icon: IconName, hue: Hue): ChatLook => ({ icon, ...HUES[hue] });
const hueOf = (s: string): Hue => HUE_LIST[hash(s) % HUE_LIST.length];

function topicIcon(name: string, fallbackSeed: string): IconName {
  const n = name.toLowerCase();
  for (const [re, icon] of TOPICS) if (re.test(n)) return icon;
  return FALLBACK_ICONS[hash(fallbackSeed) % FALLBACK_ICONS.length];
}

/** Which of the four list tabs a chat belongs to (besides All / Unread). */
export function isBetweenTeams(c: Pick<Channel, 'kind' | 'audience' | 'key'>): boolean {
  return c.kind === 'space' && (c.audience === 'teams' || (c.key ?? '').startsWith('pair:'));
}

export function chatLook(c: Pick<Channel, 'kind' | 'group' | 'key' | 'audience' | 'name' | 'team' | 'id' | 'whoJoins'>): ChatLook | null {
  if (c.kind === 'dm' && !c.group) return null;
  const [kind, a, b] = (c.key ?? '').split(':');
  if (c.key === 'company' || c.audience === 'all') return look('megaphone', 'blue');
  if (isBetweenTeams(c)) {
    // "Developer & Accounts": the reader is in Developer, so show Accounts.
    const other = teamByLabel(c.name.split('&')[1] ?? '') ?? (kind === 'pair' ? b : undefined);
    const t = other && TEAMS[other];
    return t ? look(t.icon, t.hue) : look('swap-horizontal', hueOf(c.name));
  }
  if (kind === 'team' && TEAMS[a]) return look(TEAMS[a].icon, TEAMS[a].hue);
  if (c.team && TEAMS[c.team] && c.kind === 'space' && c.audience === 'team') return look(TEAMS[c.team].icon, TEAMS[c.team].hue);
  if (c.kind === 'space' && c.audience === 'members') return look(c.whoJoins && c.whoJoins !== 'invite' ? 'people' : 'lock-closed', hueOf(c.name));
  // Groups of a few people and topic spaces. Seeded by id too, so two groups
  // with similar names still differ.
  return look(topicIcon(c.name, `${c.name}:${c.id}`), hueOf(`${c.name}:${c.id}`));
}

/**
 * The look for the current scheme. On dark, the pale circles glare: the
 * circle becomes a dim wash of the icon colour, and the icon is lifted.
 */
export function lookFor(look: ChatLook, scheme: 'light' | 'dark'): ChatLook {
  if (scheme !== 'dark') return look;
  const hex = look.fg.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lift = (v: number) => Math.round(v + (255 - v) * 0.55);
  const toHex = (v: number) => v.toString(16).padStart(2, '0');
  return { ...look, bg: `rgba(${r},${g},${b},0.32)`, fg: `#${toHex(lift(r))}${toHex(lift(g))}${toHex(lift(b))}` };
}
