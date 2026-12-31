'use client';

import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { ArrowLeftRight, Building2, FileSpreadsheet, FileText, File as FileIcon, Film, Hash, Image as ImageIcon, Lock, Users, X } from 'lucide-react';
import type { ChatChannel, ChatPerson } from '@/hooks/queries/useTeamChat';
import PersonFace from '@/components/profile/PersonFace';

/**
 * A pop-up hanging below its message (⋮ menu, emoji picker) on one of the last
 * messages would run under the composer. If it is cut at the bottom of the
 * scrolling list and fits above, open it upwards instead.
 */
export function useOpenUpwardIfCut(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = ref.current;
    const anchor = el?.offsetParent;
    if (!el || !anchor) return;
    let scroller = el.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const bounds = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const box = el.getBoundingClientRect();
    const roomAbove = anchor.getBoundingClientRect().top - bounds.top;
    if (box.bottom > bounds.bottom && roomAbove >= box.height) {
      el.style.top = 'auto';
      el.style.bottom = '100%';
    }
  }, [ref]);
}

/** The chat's primary fill (a solid blue badge / button); `text-white` reads dark on it in dark mode. */
/**
 * How a conversation is written: a one-word space as #space; a person, a
 * team-to-team chat, or a space whose name is a written title ("Team Report",
 * the whole-company space) as written, without '#'.
 */
export const channelTitle = (c: Pick<ChatChannel, 'kind' | 'audience' | 'name'>) =>
  c.kind === 'dm' || c.audience === 'teams' || /\s/.test(c.name) ? c.name : `#${c.name}`;

export const PRIMARY_FILL = 'bg-blue-600 text-white';

export const newClientId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';

/**
 * A stable colour per person, so the same face is the same colour everywhere.
 * Derived from the name, not from list position, which would shuffle on reorder.
 */
// Solid circles with white initials. Fixed hex, so dark mode keeps them; white on each is ≥4.6:1.
const AVATAR_COLOURS = [
  'bg-[#1967d2] text-[#fff]',
  'bg-[#137333] text-[#fff]',
  'bg-[#b06000] text-[#fff]',
  'bg-[#8430ce] text-[#fff]',
  'bg-[#c5221f] text-[#fff]',
  'bg-[#00796b] text-[#fff]',
];
export function colourFor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLOURS[hash % AVATAR_COLOURS.length];
}

export const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

/** A list timestamp: the time today, otherwise the date. */
export function shortWhen(iso: string) {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? timeOf(iso)
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A link that saves a shared file rather than opening it. Private (R2) chat files
 * are served by our API, which takes ?download=1; a Cloudinary URL is left as is.
 */
export function chatDownloadUrl(url: string): string {
  if (!url.startsWith('/api/')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}download=1`;
}

export function FileKindIcon({ mime, className = 'h-5 w-5' }: { mime: string; className?: string }) {
  if (mime.startsWith('image/')) return <ImageIcon className={className} aria-hidden="true" />;
  if (mime.startsWith('video/')) return <Film className={className} aria-hidden="true" />;
  if (mime === 'application/pdf') return <FileText className={className} aria-hidden="true" />;
  if (mime.includes('sheet') || mime === 'text/csv') return <FileSpreadsheet className={className} aria-hidden="true" />;
  return <FileIcon className={className} aria-hidden="true" />;
}

export function Avatar({
  person,
  system,
  size = 'md',
  online,
}: {
  person: ChatPerson | null;
  system?: boolean;
  size?: 'sm' | 'md';
  /** Draw the green "has chat open" dot. */
  online?: boolean;
}) {
  const box = size === 'sm' ? 'h-7 w-7 text-[11px]' : 'h-9 w-9 text-sm';
  if (system) {
    return (
      <span className={`grid ${box} shrink-0 place-items-center rounded-full font-bold ${PRIMARY_FILL}`} aria-hidden="true">
        R
      </span>
    );
  }
  const name = person?.name ?? '?';
  const face = <PersonFace name={name} photoUrl={person?.avatarUrl} initials={initials(name)} className={`${box} font-bold ${colourFor(name)}`} />;
  if (!online) return face;
  return (
    <span className="relative inline-flex shrink-0">
      {face}
      <OnlineDot />
    </span>
  );
}

/** One colour per team, used for its badge and its conversation icon. */
const TEAM_COLOURS: Record<string, string> = {
  sales: 'bg-sky-100 text-sky-800',
  procurement: 'bg-amber-100 text-amber-800',
  accounts: 'bg-violet-100 text-violet-800',
  operations: 'bg-teal-100 text-teal-800',
  marketing: 'bg-rose-100 text-rose-800',
};
export const teamColour = (team: string | null | undefined) =>
  (team && TEAM_COLOURS[team]) || 'bg-gray-100 text-gray-700';

/** "GTM", "Procurement" … in quiet grey beside a name. Admins read "Admin". */
export function TeamBadge({ person }: { person: ChatPerson | null }) {
  if (!person?.teamLabel) return null;
  return (
    <span className="text-xs text-gray-500">
      {person.teamLabel}{person.isHead ? ' · Head' : ''}
    </span>
  );
}

/** Soft tile colours (chat.css `.gc-tile`), each with a light and a dark pair. */
const TILE_HUES = ['blue', 'green', 'amber', 'violet', 'rose', 'teal'] as const;
type TileHue = (typeof TILE_HUES)[number] | 'slate';
const TEAM_HUE: Record<string, TileHue> = { sales: 'blue', procurement: 'amber', accounts: 'violet', operations: 'teal', marketing: 'rose' };
function hueOfName(name: string): TileHue {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return TILE_HUES[hash % TILE_HUES.length];
}
const teamHue = (team: string | undefined): TileHue => (team && TEAM_HUE[team]) || (team ? hueOfName(team) : 'slate');

/** Wider (or taller) than this is a logo, not a photo: cropping it to a circle would cut its name off. */
const LOGO_RATIO = 1.6;

/** A group's picture. An ordinary photo fills the circle; a wide logo is shown whole on white. */
function GroupFace({ name, photoUrl, box }: { name: string; photoUrl: string; box: string }) {
  const [logo, setLogo] = useState<string | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const shape = `${box} font-bold ${colourFor(name)}`;
  if (broken === photoUrl) return <PersonFace name={name} className={shape} />;
  const whole = logo === photoUrl;
  return (
    <span aria-hidden="true" data-logo={whole || undefined}
      className={`grid shrink-0 place-items-center overflow-hidden rounded-full ${shape} ${whole ? 'gc-logo' : ''}`}>
      {/* A plain <img>: group pictures live on more than one host and are tiny. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={photoUrl} alt="" className={`h-full w-full ${whole ? 'object-contain p-[8%]' : 'object-cover'}`}
        onError={() => setBroken(photoUrl)}
        onLoad={(e) => {
          const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
          if (w && h && Math.max(w / h, h / w) >= LOGO_RATIO) setLogo(photoUrl);
        }} />
    </span>
  );
}

export function ChannelIcon({ channel, size = 'sm' }: { channel: ChatChannel; size?: 'xs' | 'sm' | 'md' | 'lg' }) {
  const box = size === 'lg' ? 'h-10 w-10 text-sm' : size === 'md' ? 'h-9 w-9 text-sm' : size === 'xs' ? 'h-6 w-6 text-[10px]' : 'h-7 w-7 text-[11px]';
  const glyph = size === 'xs' ? 'h-3 w-3' : size === 'sm' ? 'h-3.5 w-3.5' : 'h-[18px] w-[18px]';
  // Spaces, team pairs and groups are round icons in a soft colour, as Google
  // Chat's are. A team keeps the same colour everywhere; a chat between two teams
  // shows both, split corner to corner.
  const tile = (hue: TileHue, Icon: typeof Hash, hue2?: TileHue) => (
    <span
      className={`gc-tile grid ${box} shrink-0 place-items-center rounded-full`}
      data-hue={hue}
      data-hue2={hue2}
      aria-hidden="true"
    >
      <Icon className={glyph} strokeWidth={2.25} />
    </span>
  );
  if (channel.kind === 'dm' && channel.group) return tile(hueOfName(channel.name), Users);
  if (channel.kind === 'dm') {
    return (
      <PersonFace name={channel.name} photoUrl={channel.partner?.avatarUrl} initials={initials(channel.name)}
        className={`${box} font-bold ${colourFor(channel.name)}`} />
    );
  }
  if (channel.photoUrl) return <GroupFace name={channel.name} photoUrl={channel.photoUrl} box={box} />;
  const [kind, a, b] = (channel.key ?? '').split(':');
  if (channel.audience === 'teams') return tile(teamHue(kind === 'pair' ? a : undefined), ArrowLeftRight, teamHue(kind === 'pair' ? b : undefined));
  if (channel.audience === 'all') return tile('blue', Building2);
  // A padlock only while the group is private; one anyone at work can find shows people.
  if (channel.audience === 'members') return tile(hueOfName(channel.name), channel.whoJoins && channel.whoJoins !== 'invite' ? Users : Lock);
  if (kind === 'team') return tile(teamHue(a), Hash);
  return tile(hueOfName(channel.name), Hash);
}

/** Centre-screen on desktop, bottom sheet on phones. Closes on Escape. */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="gc-scrim fixed inset-0 z-50 flex items-end justify-center bg-black/35 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="absolute inset-0 cursor-default" aria-label="Close" onClick={onClose} />
      <div className="gc-sheet relative max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-[28px] bg-white p-6 shadow-2xl sm:rounded-[28px]">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[22px] font-normal text-gray-900">{title}</h2>
          <button type="button" onClick={onClose} className="gc-icon-btn -mr-2 rounded-full p-2 text-gray-600" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** The green dot: this person has team chat open. Placed on an avatar's corner. */
export function OnlineDot({ className = '' }: { className?: string }) {
  return (
    <span
      className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[var(--gc-card,#fff)] bg-green-600 ${className}`}
      role="img"
      aria-label="Online"
      title="Has team chat open"
    />
  );
}
