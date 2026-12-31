'use client';

import { useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import Link from 'next/link';
import { Check, ChevronRight, Copy, CornerUpRight, Download, Phone, Eye, EyeOff, Forward, History, MessageSquareReply, MoreVertical, Package, Pencil, Pin, PinOff, Quote, RotateCcw, SmilePlus, Star, StarOff, Trash2 } from 'lucide-react';
import type { ChatAttachment, ChatMessage, ChatPerson } from '@/hooks/queries/useTeamChat';
import { meetLinkIn } from './meet';
import { Avatar, TeamBadge, chatDownloadUrl, dayLabel, fileSize, timeOf, useOpenUpwardIfCut } from './chatUi';
import { confirmRisky } from './riskyFile';
import { useOpenChatPhoto } from './ChatPhotoViewer';
import ReactionsDialog from './ReactionsDialog';
import EmojiPicker from './EmojiPicker';
import { PollCard } from './Poll';
import { formatMessage, plainText } from './chatFormat';
import { CallLine } from '@/components/calls/DmCallButtons';
import { isOverLimit } from '@/lib/textLimit';
import { TextLimitNote } from '@/components/ui/TextLimitNote';
import { CHAT_MESSAGE_MAX } from './chatLimits';

/**
 * Message text with its formatting (*bold*, _italic_, lists, code…), links and
 * @mentions drawn — as React elements, never as HTML (see chatFormat.tsx).
 */
function MessageText({ text, mentionNames, meName }: { text: string; mentionNames: string[]; meName: string }) {
  return (
    <div className="break-words text-[15px] leading-relaxed text-gray-800">
      {formatMessage(text, { mentionNames, meName })}
    </div>
  );
}

/**
 * The card under a message's first link: site, title, a line of description.
 * Text only — no image is ever loaded from the linked site.
 */
function LinkCard({ preview }: { preview: NonNullable<ChatMessage['preview']> }) {
  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-1.5 block max-w-md rounded-lg border-l-4 border-blue-600 bg-gray-50 px-3 py-2 hover:bg-blue-50"
    >
      <span className="block truncate text-xs text-gray-500">{preview.site}</span>
      <span className="block text-sm font-semibold text-gray-900 line-clamp-2">{preview.title}</span>
      {preview.description && <span className="mt-0.5 block text-xs text-gray-600 line-clamp-2">{preview.description}</span>}
    </a>
  );
}

/** A Google Meet link in a message: a big "Join call" button rather than a bare URL. */
function MeetCard({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer"
      className="mt-1.5 inline-flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 hover:bg-blue-100">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-blue-700 text-white"><Phone className="h-4 w-4" /></span>
      <span>
        <span className="block text-sm font-semibold text-blue-900">Google Meet call</span>
        <span className="block text-xs text-blue-800">Tap to join</span>
      </span>
    </a>
  );
}

/**
 * How big one shared photo is drawn. The frame's height is fixed (so the chat
 * never jumps when the picture arrives); once the picture's real shape is
 * known, the frame narrows to fit it — never wider than PHOTO_MAX_W — so a
 * tall phone screenshot isn't drawn with wide empty sides. Nothing is cropped.
 */
export const PHOTO_MAX_W = 360;
export const PHOTO_H = 280;
export function photoFrameWidth(naturalW: number, naturalH: number, maxW = PHOTO_MAX_W, h = PHOTO_H): number {
  if (!(naturalW > 0) || !(naturalH > 0)) return maxW;
  return Math.max(96, Math.min(maxW, Math.round((h * naturalW) / naturalH)));
}
// Widths already measured, so a picture scrolled away and back (or the same
// one in a thread) doesn't start wide and narrow again.
const measured = new Map<string, number>();

function OnePhoto({ a, onOpen }: { a: ChatAttachment; onOpen: (e: ReactMouseEvent) => void }) {
  const [w, setW] = useState(() => measured.get(a.url) ?? PHOTO_MAX_W);
  return (
    <a
      href={a.url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onOpen}
      className="gc-photo block max-w-full overflow-hidden rounded-xl border border-gray-200"
      style={{ width: w, height: 'var(--gc-photo-h)' }}
      title={`${a.name} · ${fileSize(a.size)} · open full size`}
      data-testid="chat-photo"
    >
      {/* A plain <img>: these are user uploads on a private staff page, so there is
          nothing for next/image to optimise and no size known ahead of time. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={a.url}
        alt={a.name}
        loading="lazy"
        decoding="async"
        onLoad={(e) => {
          // Fit to the frame's real height (shorter on phones).
          const frameH = e.currentTarget.parentElement?.clientHeight || PHOTO_H;
          const next = photoFrameWidth(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight, PHOTO_MAX_W, frameH);
          measured.set(a.url, next);
          setW(next);
        }}
        className="h-full w-full object-contain"
      />
    </a>
  );
}

/**
 * Shared photos, drawn small enough to sit in the conversation but big enough
 * to read: one photo in a fixed-height frame, several in a tidy grid of equal
 * tiles. The whole picture always shows (never cropped — screenshots carry
 * words). A tap opens the viewer (ChatPhotoViewer), where
 * the chat's other photos are a swipe or an arrow away.
 */
function Photos({ items, messageId }: { items: ChatAttachment[]; messageId: string }) {
  const openPhoto = useOpenChatPhoto(messageId);
  if (!items.length) return null;
  if (items.length === 1) return <div className="mt-2"><OnePhoto a={items[0]} onOpen={(e) => openPhoto(e, 0)} /></div>;
  return (
    <div className={`mt-2 grid max-w-[360px] gap-1.5 ${items.length === 2 || items.length === 4 ? 'grid-cols-2' : 'grid-cols-3'}`} data-testid="chat-photo-grid">
      {items.map((a, i) => (
        <a
          key={`${i}:${a.url}`}
          href={a.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => openPhoto(e, i)}
          className="gc-photo block aspect-[4/3] overflow-hidden rounded-lg border border-gray-200"
          title={`${a.name} · ${fileSize(a.size)} · open full size`}
          data-testid="chat-photo"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={a.url} alt={a.name} loading="lazy" decoding="async" className="h-full w-full object-contain" />
        </a>
      ))}
    </div>
  );
}

/**
 * Shared videos: a player with controls in the message, and a download link.
 * `preload="metadata"` fetches only the first frame and length, not the clip.
 * Some videos cannot play in some browsers (an iPhone's HEVC .mov in Chrome on
 * Windows, say): the player then gives way to a plain "download it" line.
 */
function OneVideo({ a }: { a: ChatAttachment }) {
  const [broken, setBroken] = useState(false);
  return (
    <figure className="max-w-full" data-testid="chat-video">
      {broken ? (
        <p className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-600">
          This video can’t play in this browser. Download it to watch.
        </p>
      ) : (
        <video
          src={a.url}
          controls
          playsInline
          preload="metadata"
          onError={() => setBroken(true)}
          className="block max-h-[var(--gc-photo-h,280px)] w-[360px] max-w-full rounded-xl border border-gray-200 bg-black"
          aria-label={a.name}
        />
      )}
      <figcaption className="mt-1 flex items-center gap-2 text-xs text-gray-500">
        <span className="min-w-0 truncate">{a.name} · {fileSize(a.size)}</span>
        <a
          href={chatDownloadUrl(a.url)}
          download={a.name}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 font-medium text-blue-700 hover:underline"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" /> Download
        </a>
      </figcaption>
    </figure>
  );
}

function Videos({ items }: { items: ChatAttachment[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-2 flex flex-col gap-2">
      {items.map((a, i) => <OneVideo key={`${i}:${a.url}`} a={a} />)}
    </div>
  );
}

/** Documents: a row per file with its size and a download button. */
/** The coloured file-type tag on a file card (PDF red, sheets green, documents blue). */
export function fileBadge(mime: string, name: string): { label: string; colour: string } {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  if (mime === 'application/pdf' || ext === 'pdf') return { label: 'PDF', colour: 'bg-[#d93025]' };
  if (mime.includes('sheet') || ext === 'xlsx') return { label: 'XLS', colour: 'bg-[#188038]' };
  if (mime === 'text/csv' || ext === 'csv') return { label: 'CSV', colour: 'bg-[#188038]' };
  if (mime.includes('word') || ext === 'docx') return { label: 'DOC', colour: 'bg-[#1a73e8]' };
  return { label: (ext || 'file').slice(0, 4).toUpperCase(), colour: 'bg-[#5f6368]' };
}

function Documents({ items }: { items: ChatAttachment[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {items.map((a) => {
        const badge = fileBadge(a.mime, a.name);
        return (
          // A file card, as in Google Chat: a page-shaped preview over the name.
          // The file itself is not embedded — the site's security policy blocks
          // embedded documents (object-src 'none') — so the "page" is drawn.
          <a
            key={a.url}
            href={a.url}
            target="_blank"
            rel="noopener noreferrer"
            download={a.name}
            onClick={confirmRisky(a.name)}
            title={`${a.name} · ${fileSize(a.size)}`}
            data-testid="file-card"
            className="group/file block w-64 max-w-full overflow-hidden rounded-2xl border border-gray-200 bg-white text-left transition-shadow hover:shadow-md"
          >
            <span className="flex h-24 items-end justify-center bg-gray-100 px-6 pt-4" aria-hidden="true">
              <span className="flex h-full w-full flex-col gap-1.5 rounded-t-md bg-white px-3 pt-3 shadow-sm">
                <span className="h-1.5 w-1/3 rounded bg-gray-300" />
                <span className="h-1 w-5/6 rounded bg-gray-200" />
                <span className="h-1 w-4/6 rounded bg-gray-200" />
                <span className="h-1 w-3/4 rounded bg-gray-200" />
              </span>
            </span>
            <span className="flex items-center gap-2.5 px-3 py-2.5">
              <span className={`shrink-0 rounded px-1 py-0.5 text-[10px] font-bold leading-none text-[#fff] ${badge.colour}`}>{badge.label}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-gray-900">{a.name}</span>
                <span className="block text-xs text-gray-500">{fileSize(a.size)} · Download</span>
              </span>
              <Download className="h-4 w-4 shrink-0 text-gray-400 group-hover/file:text-gray-700" aria-hidden="true" />
            </span>
          </a>
        );
      })}
    </div>
  );
}

/** Order chips — straight from a message to the order itself. */
function OrderRefs({ refs, orderHref }: { refs: ChatMessage['refs']; orderHref: (id: string) => string }) {
  if (!refs.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {refs.map((r) => (
        <Link
          key={r.id}
          href={orderHref(r.id)}
          className="group/ref inline-flex min-w-[13rem] items-center gap-3 rounded-xl border border-gray-200 bg-white py-2 pl-2 pr-3 text-sm shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50"
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sky-100 text-sky-800">
            <Package className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-gray-900">Order {r.code}</span>
            <span className="block text-xs text-gray-500">Open the order</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-gray-400 transition-transform group-hover/ref:translate-x-0.5" aria-hidden="true" />
        </Link>
      ))}
    </div>
  );
}

/**
 * Under a message that has a thread: how many replies, and the newest one.
 * Highlighted when that newest reply mentions me — a mention inside a thread
 * must not be invisible from the timeline.
 */
function ThreadSummary({ m, meId, onOpen }: { m: ChatMessage; meId: string; onOpen: () => void }) {
  if (!m.replyCount || !m.lastReply) return null;
  const forMe = m.lastReply.mentions.includes(meId);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`mt-1.5 flex w-full max-w-xl items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs transition-colors ${
        forMe ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white hover:border-blue-300 hover:bg-blue-50'
      }`}
      aria-label={`Open thread, ${m.replyCount} ${m.replyCount === 1 ? 'reply' : 'replies'}`}
    >
      <MessageSquareReply className="h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
      <span className="shrink-0 font-semibold text-blue-700">
        {m.replyCount} {m.replyCount === 1 ? 'reply' : 'replies'}
      </span>
      <span className="min-w-0 flex-1 truncate text-gray-600">
        <span className="font-medium text-gray-800">{m.lastReply.by}:</span> {m.lastReply.preview}
      </span>
      <span className="shrink-0 text-gray-400">{timeOf(m.lastReply.at)}</span>
    </button>
  );
}

/** "Sana, Anu and you" — who put this emoji on. */
export function reactorNames(userIds: string[], meId: string, peopleById: Map<string, ChatPerson>): string {
  const others = userIds.filter((id) => id !== meId).map((id) => peopleById.get(id)?.name ?? 'Former member');
  const names = userIds.includes(meId) ? [...others, 'you'] : others;
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The emoji under a message. Clicking one shows who reacted (ReactionsDialog),
 * where you also add or remove yours. Hovering says who without a click.
 */
function Reactions({
  m,
  meId,
  peopleById,
  onReact,
  onAdd,
}: {
  m: ChatMessage;
  meId: string;
  peopleById: Map<string, ChatPerson>;
  onReact?: (emoji: string, on: boolean) => void;
  onAdd?: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const list = m.reactions ?? [];
  if (!list.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      {list.map((r) => {
        const mine = r.userIds.includes(meId);
        const who = reactorNames(r.userIds, meId, peopleById);
        return (
          <button
            key={r.emoji}
            type="button"
            onClick={() => setOpen(r.emoji)}
            aria-haspopup="dialog"
            aria-label={`${r.emoji} ${r.count} — ${who}. Show who reacted`}
            title={`${who} reacted with ${r.emoji}`}
            className={`inline-flex h-7 items-center gap-1 rounded-full border px-2 text-sm leading-none transition-colors ${
              mine
                ? 'border-blue-300 bg-blue-50 text-blue-800'
                : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50'
            }`}
          >
            <span className="text-base">{r.emoji}</span>
            <span className="text-xs font-semibold tabular-nums">{r.count}</span>
          </button>
        );
      })}
      {onAdd && (
        <button
          type="button"
          onClick={onAdd}
          aria-label="Add a reaction"
          title="Add a reaction"
          className="grid h-7 w-7 place-items-center rounded-full border border-gray-200 bg-white text-gray-500 hover:border-gray-400 hover:text-gray-800"
        >
          <SmilePlus className="h-4 w-4" />
        </button>
      )}
      {open !== null && (
        <ReactionsDialog reactions={list} initial={open} meId={meId} peopleById={peopleById} onReact={onReact} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}

/** One entry in a message's "More" menu. */
export interface MoreAction {
  label: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

/**
 * The less frequent actions on a message (mark unread, star…), behind ⋮ so the
 * hover bar stays small. Closes on a pick, Escape, or a click elsewhere.
 */
function MoreMenu({ actions, onClose }: { actions: MoreAction[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useOpenUpwardIfCut(ref);
  useEffect(() => {
    const onDown = (e: MouseEvent | TouchEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector('button')?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return (
    <div ref={ref} role="menu" aria-label="More actions"
      className="absolute right-3 top-6 z-30 w-52 rounded-xl border border-gray-200 bg-white p-1 shadow-xl">
      {actions.map((a) => (
        <button key={a.label} type="button" role="menuitem"
          onClick={() => { a.onSelect(); onClose(); }}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-gray-800 hover:bg-gray-100 focus:bg-gray-100 focus:outline-none">
          <span className="text-gray-500">{a.icon}</span>{a.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Put text on the clipboard. The Clipboard API needs a secure page and focus;
 * the hidden-textarea fallback covers older browsers. Resolves false on failure.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the old way */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/** A phone or tablet: no hover, so a message's action bar opens on a tap instead. */
const isTouchScreen = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

/** What a tap on a message must not hijack: its own links, buttons and fields. */
const INTERACTIVE = 'a,button,input,textarea,select,label,[role="menu"],[role="dialog"],[role="alertdialog"]';

/** The action-bar buttons: a bigger target on a touch screen. */
const ACTION_BTN = 'rounded-lg p-1.5 text-gray-600 pointer-coarse:p-2.5';

/** The DOM id of a message row, so a quote can scroll to what it quotes. */
export const messageDomId = (id: string) => `chat-msg-${id}`;

/** The quoted message, above the reply. Clicking it jumps to the original. */
function QuoteBlock({ quote, onJump }: { quote: NonNullable<ChatMessage['quote']>; onJump?: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onJump?.(quote.id)}
      className="mb-1 block w-full max-w-xl rounded-lg border-l-4 border-blue-600 bg-gray-50 px-3 py-1.5 text-left hover:bg-blue-50"
      aria-label={`Quoted message from ${quote.by || 'someone'} — go to it`}
    >
      <span className="block text-xs font-semibold text-blue-800">{quote.by || 'Former member'}</span>
      <span className={`line-clamp-2 block text-sm ${quote.deleted && !quote.preview ? 'italic text-gray-400' : 'text-gray-600'}`}>
        {/* An empty preview of a deleted message is NOT "Shared a file": the
            server withholds deleted words from everyone but admins. */}
        {quote.preview || (quote.deleted ? 'This message was deleted' : 'Shared a file')}
      </span>
    </button>
  );
}

/** When a timeline row last changed: its newest reply, or when it was posted. */
const activityAt = (m: ChatMessage) => m.lastReply?.at ?? m.createdAt;

/** Whether `m` is the first message of a new day (by activity, as the timeline is ordered). */
export function startsNewDay(m: ChatMessage, previous?: ChatMessage): boolean {
  return !previous || new Date(activityAt(previous)).toDateString() !== new Date(activityAt(m)).toDateString();
}

/**
 * The timeline split into days, in order. Each day is drawn as its own block, so
 * a pinned pill stays inside its day: the next day pushes it away instead of
 * sliding over it. The key is the day itself, so loading older messages into a
 * day doesn't redraw the ones already on screen.
 */
export function groupByDay(messages: ChatMessage[]): Array<{ key: string; from: number; items: ChatMessage[] }> {
  const days: Array<{ key: string; from: number; items: ChatMessage[] }> = [];
  const seen = new Map<string, number>();
  messages.forEach((m, i) => {
    if (startsNewDay(m, messages[i - 1])) {
      const day = new Date(activityAt(m)).toDateString();
      const repeat = seen.get(day) ?? 0;
      seen.set(day, repeat + 1);
      days.push({ key: repeat ? `${day}#${repeat}` : day, from: i, items: [] });
    }
    days[days.length - 1].items.push(m);
  });
  return days;
}

/**
 * The day line: "Today", "Yesterday" or "Wed, 4 Nov" in a pill on a thin rule.
 * `sticky` pins the pill, and only the pill, to the top of the conversation while
 * that day scrolls past. The rule stays where the day starts, so it never cuts
 * across a photo. A sticky line must sit in a `relative` block holding its day.
 */
export function DaySeparator({ m, sticky = false }: { m: ChatMessage; sticky?: boolean }) {
  const label = dayLabel(activityAt(m));
  const pill = <span className="gc-day-pill pointer-events-auto min-w-[7.5rem] rounded-full px-3 py-1 text-center text-xs font-medium text-gray-700">{label}</span>;
  if (sticky) {
    return (
      <>
        <div className="relative mt-3" aria-hidden="true"><span className="gc-day-rule absolute inset-x-0 top-[13px] h-px" /></div>
        <div role="separator" aria-label={label} data-day-separator className="gc-day pointer-events-none sticky top-0 z-[5] mb-3 flex justify-center">
          {pill}
        </div>
      </>
    );
  }
  return (
    <div role="separator" aria-label={label} data-day-separator className="gc-day pointer-events-none my-3 flex items-center gap-3">
      <span className="gc-day-rule h-px flex-1" aria-hidden="true" />
      {pill}
      <span className="gc-day-rule h-px flex-1" aria-hidden="true" />
    </div>
  );
}

/**
 * Is it still inside its edit window? Re-renders once, at the moment the window
 * closes, so the Edit and Delete buttons disappear on their own instead of
 * staying up to fail with "too late" when clicked. One timer per recent message
 * of yours — not a clock ticking for every row on screen.
 */
function useStillEditable(until: string | null | undefined): boolean {
  const end = until ? new Date(until).getTime() : 0;
  const [open, setOpen] = useState(() => end > Date.now());
  useEffect(() => {
    const left = end - Date.now();
    setOpen(left > 0);
    if (left <= 0) return undefined;
    // setTimeout tops out at ~24.8 days; the window is 30 minutes, so no clamp.
    const t = setTimeout(() => setOpen(false), left);
    return () => clearTimeout(t);
  }, [end]);
  return open;
}

/** The text before each edit. Admins only — the API sends it to nobody else. */
function EditHistory({ history }: { history: NonNullable<ChatMessage['editHistory']> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-gray-800"
        aria-expanded={open}
      >
        <History className="h-3 w-3" /> {open ? 'Hide' : 'Show'} earlier version{history.length === 1 ? '' : 's'} ({history.length})
      </button>
      {open && (
        <ol className="mt-1 space-y-1 border-l-2 border-gray-200 pl-3">
          {history.map((h, i) => (
            <li key={`${h.editedAt}-${i}`} className="text-xs text-gray-500">
              <span className="whitespace-pre-wrap break-words">{h.text || '(no text)'}</span>
              <span className="ml-2 text-gray-400">replaced {timeOf(h.editedAt)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * One message, Google Chat style: round avatar, name + team + time, the text
 * below, emoji reactions under it, and a small action bar on hover (react,
 * quote it, reply in a thread — and, on your own message for 30 minutes, edit
 * or delete it; whoever runs the group can delete anyone's).
 *
 * A deleted message reads "This message was deleted" for everyone except an
 * admin, who is sent its words and sees them marked as deleted. Which version
 * arrives is the server's decision; this only draws what it was given.
 */
export default function MessageItem({
  message,
  previous,
  showDay = true,
  meId,
  meName,
  peopleById,
  orderHref,
  onRetry,
  onOpenThread,
  onQuote,
  onJumpTo,
  onEdit,
  onDelete,
  canDeleteAny = false,
  onReact,
  onVote,
  onMarkUnread,
  onStar,
  onForward,
  onPin,
  onSeenBy,
  onOpenPerson,
}: {
  message: ChatMessage;
  previous?: ChatMessage;
  /** Draw this message's day line here. Off when the list draws it (pinned to the top). */
  showDay?: boolean;
  meId: string;
  meName: string;
  peopleById: Map<string, ChatPerson>;
  orderHref: (id: string) => string;
  onRetry: (m: ChatMessage) => void;
  /** Open (or start) this message's thread. Absent inside a thread, where replies have no threads. */
  onOpenThread?: (m: ChatMessage) => void;
  /** Quote this message in the composer. */
  onQuote?: (m: ChatMessage) => void;
  /** Scroll to a quoted message. */
  onJumpTo?: (id: string) => void;
  /** Save new text for your own message. Rejects with a message to show. */
  onEdit?: (m: ChatMessage, text: string) => Promise<unknown>;
  /** Delete this message for everyone. Rejects with a message to show. */
  onDelete?: (m: ChatMessage) => Promise<unknown>;
  /** I run this group: I may delete any person's message in it, at any time. */
  canDeleteAny?: boolean;
  /** Put your emoji on this message (`on`) or take it off. */
  onReact?: (m: ChatMessage, emoji: string, on: boolean) => void;
  /** Set my whole choice on this message's poll ([] = take my vote back). */
  onVote?: (m: ChatMessage, optionIds: string[]) => void;
  /** Mark this message, and what follows it, unread for me. */
  onMarkUnread?: (m: ChatMessage) => void;
  /** Star it for me (`on`) or take the star off. */
  onStar?: (m: ChatMessage, on: boolean) => void;
  /** Forward a copy of it to another conversation. */
  onForward?: (m: ChatMessage) => void;
  /** Show who has read it (offered on my own messages in the conversation). */
  onSeenBy?: (m: ChatMessage) => void;
  /** Pin it to the top of the conversation (`on`) or unpin it — for everyone. */
  onPin?: (m: ChatMessage, on: boolean) => void;
  /** Open (or start) my one-to-one chat with this person — a click on their photo or name. */
  onOpenPerson?: (personId: string) => void;
}) {
  const m = message;
  // The timeline is ordered by activity, so a thread that just moved sits under
  // today's divider even if it was started last week.
  const newDay = startsNewDay(m, previous);
  // Consecutive messages from one person within 5 minutes hide the repeated header.
  // A message with a thread or a quote always shows its own header.
  const grouped =
    !newDay &&
    previous &&
    !m.replyCount &&
    !previous.replyCount &&
    !m.quote &&
    previous.kind === m.kind &&
    previous.sender?.id === m.sender?.id &&
    new Date(m.createdAt).getTime() - new Date(previous.createdAt).getTime() < 5 * 60_000;
  const live = !m.deleted && !m.pending && !m.failed;
  const canReply = !!onOpenThread && live;
  const canQuote = !!onQuote && live;
  const canReact = !!onReact && live;
  const [picking, setPicking] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // Touch screens: the action bar of the ONE message you tapped (hover does this
  // with a mouse). A tap anywhere outside the message closes it.
  const [actionsOpen, setActionsOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!actionsOpen) return;
    const onDown = (e: MouseEvent | TouchEvent) => { if (!row.current?.contains(e.target as Node)) setActionsOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [actionsOpen]);
  // Right-click opens the same ⋮ menu — except on a link, photo or field, or
  // over selected text, where the browser's own menu (Copy link…) is the useful one.
  const onRowContextMenu = (e: React.MouseEvent) => {
    if (!more.length || editing || (e.target as Element).closest('a,img,video,input,textarea')) return;
    if (window.getSelection()?.toString()) return;
    e.preventDefault();
    setMoreOpen(true);
  };
  const onRowTap = (e: React.MouseEvent) => {
    if (!isTouchScreen() || (e.target as Element).closest(INTERACTIVE)) return;
    // Long-press to select text ends in a click too — leave the selection alone.
    if (window.getSelection()?.toString()) return;
    setActionsOpen((open) => !open);
  };
  // Copy: the words as plain text. A photo or file with no caption has nothing to copy.
  const copyText = m.kind === 'user' ? plainText(m.text ?? '') : '';
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(''), 1500);
    return () => clearTimeout(t);
  }, [note]);
  const copy = async () => {
    setNote((await copyToClipboard(copyText)) ? 'Copied' : 'Could not copy — select the text instead');
  };
  const more: MoreAction[] = live
    ? [
        ...(copyText ? [{ label: 'Copy', icon: <Copy className="h-4 w-4" />, onSelect: () => void copy() }] : []),
        ...(onSeenBy && m.sender?.id === meId && m.kind === 'user' && !m.threadRoot
          ? [{ label: 'Seen by', icon: <Eye className="h-4 w-4" />, onSelect: () => onSeenBy(m) }]
          : []),
        ...(onMarkUnread ? [{ label: 'Mark as unread', icon: <EyeOff className="h-4 w-4" />, onSelect: () => onMarkUnread(m) }] : []),
        ...(onForward ? [{ label: 'Forward', icon: <Forward className="h-4 w-4" />, onSelect: () => onForward(m) }] : []),
        ...(onPin
          ? [m.pinned
            ? { label: 'Unpin', icon: <PinOff className="h-4 w-4" />, onSelect: () => onPin(m, false) }
            : { label: 'Pin to the top', icon: <Pin className="h-4 w-4" />, onSelect: () => onPin(m, true) }]
          : []),
        ...(onStar
          ? [m.starred
            ? { label: 'Remove star', icon: <StarOff className="h-4 w-4" />, onSelect: () => onStar(m, false) }
            : { label: 'Star', icon: <Star className="h-4 w-4" />, onSelect: () => onStar(m, true) }]
          : []),
      ]
    : [];

  const mine = m.sender?.id === meId;
  const editable = useStillEditable(m.editableUntil);
  // Your own message, still inside the window. The server checks all of this
  // again — the buttons are only a convenience.
  const canChange = live && mine && m.kind === 'user' && editable;
  const canDelete = canChange || (live && m.kind === 'user' && canDeleteAny);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [changeError, setChangeError] = useState('');
  const editorRef = useRef<HTMLTextAreaElement>(null);
  // The window can close while you are typing; drop out of edit mode with it.
  useEffect(() => {
    if (!canChange) setEditing(false);
  }, [canChange]);
  useEffect(() => { if (!canDelete) setConfirmDelete(false); }, [canDelete]);
  useEffect(() => { if (editing) editorRef.current?.focus(); }, [editing]);

  const startEdit = () => { setDraft(m.text); setChangeError(''); setConfirmDelete(false); setEditing(true); };
  const saveEdit = async () => {
    if (!onEdit || busy) return;
    if (draft.trim() === m.text.trim()) { setEditing(false); return; }
    if (isOverLimit(draft.trim(), CHAT_MESSAGE_MAX)) return; // the note under the box says why
    setBusy(true);
    setChangeError('');
    try {
      await onEdit(m, draft);
      setEditing(false);
    } catch (err) {
      setChangeError(err instanceof Error ? err.message : 'Could not save the change');
    } finally {
      setBusy(false);
    }
  };
  const doDelete = async () => {
    if (!onDelete || busy) return;
    setBusy(true);
    setChangeError('');
    try {
      await onDelete(m);
      setConfirmDelete(false);
    } catch (err) {
      setChangeError(err instanceof Error ? err.message : 'Could not delete the message');
    } finally {
      setBusy(false);
    }
  };
  // "@all" addresses me too — unless I wrote it.
  const mentionsMe = m.mentions.includes(meId) || (!!m.mentionAll && m.sender?.id !== meId);
  const mentionNames = [
    ...m.mentions.map((id) => peopleById.get(id)?.name ?? '').filter(Boolean),
    ...(m.mentionAll ? ['all'] : []),
  ];
  const photos = m.attachments.filter((a) => a.kind === 'image');
  const videos = m.attachments.filter((a) => a.kind === 'video');
  const documents = m.attachments.filter((a) => a.kind !== 'image' && a.kind !== 'video');
  // Your own messages: a light-blue card on the right, no avatar (as in Google Chat).
  const card = mine && m.kind === 'user';
  // A colleague's photo and name open your one-to-one chat with them. Someone
  // who has left is no longer among chat people: a short note instead.
  const sender = m.kind === 'user' && !mine ? m.sender : null;
  const openSender = sender && onOpenPerson
    ? () => {
        if (peopleById.has(sender.id)) onOpenPerson(sender.id);
        else setNote(`${sender.name || 'This person'} has left — you can't message them`);
      }
    : undefined;
  const sentAt = new Date(m.createdAt).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  return (
    <div id={messageDomId(m.id)} className="scroll-mt-24">
      {newDay && showDay && <DaySeparator m={m} />}
      <div
        ref={row}
        onClick={onRowTap}
        onContextMenu={onRowContextMenu}
        className={`group relative flex gap-3 rounded-2xl px-3 transition-colors ${grouped ? 'py-0.5' : newDay ? 'pb-1 pt-2' : 'mt-3 pb-1 pt-2'} ${
          mentionsMe ? 'bg-amber-50 ring-1 ring-amber-200' : card ? '' : actionsOpen ? 'bg-gray-50' : 'hover:bg-gray-50'
        }`}
      >
        {card ? null : grouped ? (
          // The time of a follow-on message shows when you point at it.
          <span className="w-9 shrink-0 pt-1 text-right text-[10px] leading-4 text-gray-500 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" aria-hidden="true">
            {timeOf(m.createdAt)}
          </span>
        ) : openSender ? (
          <button type="button" onClick={openSender} className="h-9 shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            aria-label={`Message ${sender!.name} directly`} title={`Message ${sender!.name}`} data-testid="sender-photo">
            <Avatar person={m.sender} />
          </button>
        ) : <Avatar person={m.sender} system={m.kind === 'system'} />}
        <div className={card ? 'flex min-w-0 flex-1 flex-col items-end' : 'min-w-0 flex-1'}>
          {!grouped && (
            <div className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 ${card ? 'justify-end' : ''}`}>
              {openSender ? (
                <button type="button" onClick={openSender} className="text-sm font-semibold text-gray-900 hover:underline" title={`Message ${sender!.name}`}>
                  {sender!.name}
                </button>
              ) : (
                <span className={card ? 'sr-only' : 'text-sm font-semibold text-gray-900'}>
                  {m.kind === 'system' ? 'Autobacs updates' : mine ? 'You' : m.sender?.name ?? 'Former member'}
                </span>
              )}
              {m.kind === 'system' ? (
                <span className="text-xs text-gray-500">Automatic</span>
              ) : !card && (
                <TeamBadge person={m.sender} />
              )}
              <span className="text-xs text-gray-500" title={sentAt}>{timeOf(m.createdAt)}</span>
              {m.starred && <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" aria-label="Starred" />}
              {m.pinned && (
                <span className="inline-flex items-center gap-0.5 text-[11px] text-gray-500" title={`Pinned by ${m.pinned.by || 'someone'}`}>
                  <Pin className="h-3 w-3" aria-hidden="true" /> Pinned
                </span>
              )}
              {m.edited && !m.deleted && (
                <span className="text-xs text-gray-400" title={m.editedAt ? `Edited ${timeOf(m.editedAt)}` : 'Edited'}>
                  (edited)
                </span>
              )}
            </div>
          )}

          {m.deleted && !(m.text || m.attachments.length) ? (
            <p className="text-sm italic text-gray-400">{m.deletedByAdmin ? 'Deleted by a group admin' : 'This message was deleted'}</p>
          ) : m.deleted ? (
            // Admin view: the server sent the words of a deleted message. Shown
            // muted and labelled, so it is never mistaken for a live message.
            <div className="rounded-lg border border-dashed border-red-200 bg-red-50/40 px-3 py-2">
              <p className="mb-1 inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-red-700">
                <Trash2 className="h-3 w-3" /> Deleted by {m.deletedByAdmin ? (m.deletedBy && peopleById.get(m.deletedBy)?.name) || 'a group admin' : 'sender'}{m.deletedAt ? ` · ${timeOf(m.deletedAt)}` : ''}
              </p>
              <div className="opacity-70">
                {m.text && <MessageText text={m.text} mentionNames={mentionNames} meName={meName} />}
                <Photos items={photos} messageId={m.id} />
                <Videos items={videos} />
                <Documents items={documents} />
              </div>
            </div>
          ) : editing ? (
            <div className="max-w-xl">
              <textarea
                ref={editorRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') { e.preventDefault(); setEditing(false); }
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void saveEdit(); }
                }}
                rows={Math.min(8, Math.max(2, draft.split('\n').length))}
                aria-label="Edit message"
                className="w-full resize-y rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
              <TextLimitNote value={draft.trim()} max={CHAT_MESSAGE_MAX} />
              <div className="mt-1 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void saveEdit()}
                  disabled={busy || (!draft.trim() && !m.attachments.length) || isOverLimit(draft.trim(), CHAT_MESSAGE_MAX)}
                  className="rounded-md bg-blue-700 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? 'Saving…' : 'Save'}
                </button>
                <button type="button" onClick={() => setEditing(false)} className="rounded-md px-3 py-1 text-xs font-medium text-gray-600 hover:bg-gray-100">
                  Cancel
                </button>
                <span className="text-[11px] text-gray-400">Esc to cancel · Ctrl+Enter to save</span>
              </div>
            </div>
          ) : m.poll && !m.deleted ? (
            <PollCard
              poll={m.poll}
              meId={meId}
              peopleById={peopleById}
              onVote={onVote && live ? (ids) => onVote(m, ids) : undefined}
            />
          ) : m.kind === 'call' && m.call ? (
            <CallLine m={m} meId={meId} />
          ) : (
            <>
              {/* The words sit in a bubble (yours light blue, others' light grey);
                  photos, files and order cards sit under it, as in Google Chat. */}
              {(m.quote || m.forwarded || m.text || m.preview) && (
                <div
                  title={sentAt}
                  className={`${m.pending ? 'opacity-60' : ''} mt-0.5 min-w-0 max-w-[min(38rem,100%)] px-4 py-2 ${
                    card ? 'gc-mine max-w-[min(38rem,88%)] rounded-[20px] rounded-br-md' : 'gc-bubble w-fit rounded-[20px] rounded-tl-md'
                  }`}
                >
                  {m.quote && <QuoteBlock quote={m.quote} onJump={onJumpTo} />}
                  {m.forwarded && (
                    <p className="mb-0.5 inline-flex items-center gap-1 text-xs text-gray-500">
                      <CornerUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      Forwarded · originally from <span className="font-medium text-gray-700">{m.forwarded.by || 'someone'}</span>
                      <span className="text-gray-400">· {dayLabel(m.forwarded.at)}</span>
                    </p>
                  )}
                  {m.text && <MessageText text={m.text} mentionNames={mentionNames} meName={meName} />}
                  {meetLinkIn(m.text) ? <MeetCard url={meetLinkIn(m.text)!} /> : m.preview && <LinkCard preview={m.preview} />}
                </div>
              )}
              {(photos.length > 0 || videos.length > 0 || documents.length > 0 || m.refs.length > 0) && (
                <div title={m.text ? undefined : sentAt} className={`${m.pending ? 'opacity-60' : ''} min-w-0 max-w-full ${card ? 'flex flex-col items-end' : ''}`}>
                  <Photos items={photos} messageId={m.id} />
                  <Videos items={videos} />
                  <Documents items={documents} />
                  <OrderRefs refs={m.refs} orderHref={orderHref} />
                </div>
              )}
              {m.pending && <p className="mt-1 text-xs text-gray-400">Sending…</p>}
            </>
          )}
          {m.editHistory && m.editHistory.length > 0 && <EditHistory history={m.editHistory} />}
          {confirmDelete && (
            <div role="alertdialog" aria-label="Delete this message?" className="mt-1 flex flex-wrap items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">
              {mine ? 'Delete this message for everyone?' : `Delete ${m.sender?.name ? `${m.sender.name}’s` : 'this'} message for everyone?`}
              <button
                type="button"
                onClick={() => void doDelete()}
                disabled={busy}
                className="rounded-md bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {busy ? 'Deleting…' : 'Delete'}
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-md px-2.5 py-1 font-medium hover:bg-red-100">
                Cancel
              </button>
            </div>
          )}
          {changeError && <p role="alert" className="mt-1 text-xs text-red-600">{changeError}</p>}
          {!(m.deleted && !(m.text || m.attachments.length)) && (
            <Reactions
              m={m}
              meId={meId}
              peopleById={peopleById}
              onReact={canReact ? (emoji, on) => onReact!(m, emoji, on) : undefined}
              onAdd={canReact ? () => setPicking(true) : undefined}
            />
          )}
          {onOpenThread && <ThreadSummary m={m} meId={meId} onOpen={() => onOpenThread(m)} />}

          {m.failed && (
            <p className="mt-1 flex items-center gap-2 text-xs text-red-600">
              Not sent.
              <button type="button" className="inline-flex items-center gap-1 font-semibold underline" onClick={() => onRetry(m)}>
                <RotateCcw className="h-3 w-3" /> Retry
              </button>
            </p>
          )}
        </div>

        {picking && canReact && (
          <EmojiPicker
            className="absolute right-3 top-6"
            onPick={(emoji) => {
              const mine = (m.reactions ?? []).some((r) => r.emoji === emoji && r.userIds.includes(meId));
              // Picking one you already put on leaves it on — the picker only ever adds.
              if (!mine) onReact!(m, emoji, true);
            }}
            onClose={() => setPicking(false)}
          />
        )}
        {note && (
          <span role="status" className="pointer-events-none absolute -top-3 left-12 z-30 inline-flex items-center gap-1 rounded-full bg-gray-900 px-2.5 py-1 text-xs font-medium text-white shadow">
            {note === 'Copied' && <Check className="h-3.5 w-3.5" aria-hidden="true" />}{note}
          </span>
        )}
        {moreOpen && more.length > 0 && <MoreMenu actions={more} onClose={() => setMoreOpen(false)} />}
        {(canQuote || canReply || canReact || more.length > 0 || (canChange && !editing && onEdit) || (canDelete && !editing && onDelete)) && (
          <div
            data-testid="message-actions"
            // A pick closes the bar on a touch screen; what it opened (picker, menu) stays.
            onClick={() => setActionsOpen(false)}
            className={`gc-toolbar absolute -top-4 right-3 z-10 items-center gap-0.5 rounded-full bg-white p-1 focus-within:flex group-hover:flex ${
              actionsOpen ? 'flex' : 'hidden'
            }`}
          >
            {canReact && (
              <button
                type="button"
                onClick={() => setPicking(true)}
                className={`${ACTION_BTN} hover:bg-blue-50 hover:text-blue-700`}
                aria-label="Add reaction"
                title="Add reaction"
              >
                <SmilePlus className="h-4 w-4" />
              </button>
            )}
            {canQuote && (
              <button
                type="button"
                onClick={() => onQuote!(m)}
                className={`${ACTION_BTN} hover:bg-blue-50 hover:text-blue-700`}
                aria-label="Quote in reply"
                title="Quote in reply"
              >
                <Quote className="h-4 w-4" />
              </button>
            )}
            {canReply && (
              <button
                type="button"
                onClick={() => onOpenThread!(m)}
                className={`${ACTION_BTN} hover:bg-blue-50 hover:text-blue-700`}
                aria-label="Reply in thread"
                title="Reply in thread"
              >
                <MessageSquareReply className="h-4 w-4" />
              </button>
            )}
            {canChange && !editing && onEdit && !m.poll && (
              <button
                type="button"
                onClick={startEdit}
                className={`${ACTION_BTN} hover:bg-blue-50 hover:text-blue-700`}
                aria-label="Edit message"
                title="Edit (within 30 minutes of sending)"
              >
                <Pencil className="h-4 w-4" />
              </button>
            )}
            {canDelete && !editing && onDelete && (
              <button
                type="button"
                onClick={() => { setChangeError(''); setConfirmDelete(true); }}
                className={`${ACTION_BTN} hover:bg-red-50 hover:text-red-700`}
                aria-label="Delete message"
                title={canDeleteAny ? 'Delete for everyone' : 'Delete (within 30 minutes of sending)'}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            {more.length > 0 && (
              <button
                type="button"
                onClick={() => setMoreOpen(true)}
                className={`${ACTION_BTN} hover:bg-blue-50 hover:text-blue-700`}
                aria-label="More actions"
                aria-haspopup="menu"
                title="More"
              >
                <MoreVertical className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
