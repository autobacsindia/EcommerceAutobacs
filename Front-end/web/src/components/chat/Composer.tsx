'use client';

import { useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import {
  BarChart3, Bold, Code, Italic, Link2, List, ListOrdered, Package, Palette, Paperclip, Plus, Quote, SendHorizontal, Smile, SquareCode,
  Strikethrough, TextQuote, Type, Underline, X,
} from 'lucide-react';
import { modKeyLabel } from '@/components/panel/shortcuts';
import { HIGHLIGHTS, TEXT_COLOURS, formatMessage, hasFormatting, type Highlight, type TextColour } from './chatFormat';
import type { ChatChannel, ChatMessage, ChatPerson, RecentOrder, SendVars } from '@/hooks/queries/useTeamChat';
import { useRecentOrders } from '@/hooks/queries/useTeamChat';
import { Avatar, FileKindIcon, fileSize, newClientId } from './chatUi';
import { STAFF_TEAMS } from '@/lib/staffTeams';
import EmojiPicker from './EmojiPicker';
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_TOTAL_BYTES, MAX_VIDEO_ATTACHMENT_BYTES, isPlayableVideo, mb } from '@/lib/attachments';
import { isOfficeCopy, namePastedFile, wordsBesideFiles } from '@/lib/clipboardFiles';
import { formatCount, isOverLimit, textLimitStatus } from '@/lib/textLimit';
import { TextLimitNote } from '@/components/ui/TextLimitNote';
import { CHAT_MESSAGE_MAX } from './chatLimits';
import { mentionQueryAt, moveActive, replaceMentionAt } from './mentionText';
import { clearDraft, readDraft, readDraftFiles, saveDraft, saveDraftFiles, type DraftMention, type DraftQuote } from './chatDrafts';

/** The server's limits (config/attachments.js): 20 files a message, 10 MB each (40 MB a video), 40 MB together. */
const MAX_FILES = MAX_ATTACHMENTS;
/** The box grows with the text up to this height, then scrolls. */
const BOX_MAX_PX = 360;
/** From here on part of the text is out of sight, so say how much is in the box. */
const LONG_TEXT = 1000;
const capFor = (f: File) => (isPlayableVideo(f) ? MAX_VIDEO_ATTACHMENT_BYTES : MAX_ATTACHMENT_BYTES);

/** What a parent (the conversation's drop zone) may do with the composer. */
export type ComposerHandle = { addFiles: (files: File[], folders?: number) => void };
const NO_FOLDERS = 'A folder can’t be shared. Make a ZIP of it and share that.';

/**
 * Sort files offered to the composer into the ones it can take and why the
 * rest were refused (empty, too big, too many, over the message total). Any type
 * is taken; the server decides what is shown and what is only downloaded.
 * Pure, so the rules are tested without a browser.
 */
export function pickFiles(incoming: File[], already: File[]): { accepted: File[]; error: string } {
  const errors: string[] = [];
  const empty = incoming.find((f) => !f.size);
  if (empty) errors.push(`"${empty.name}" is empty and was not added.`);
  const filled = incoming.filter((f) => f.size > 0);
  const tooBig = filled.find((f) => f.size > capFor(f));
  if (tooBig) {
    errors.push(isPlayableVideo(tooBig)
      ? `"${tooBig.name}" is ${mb(tooBig.size)} — videos can be up to ${mb(MAX_VIDEO_ATTACHMENT_BYTES)}. Send a shorter clip.`
      : `"${tooBig.name}" is too big and was not added. Files can be up to ${mb(MAX_ATTACHMENT_BYTES)} (videos ${mb(MAX_VIDEO_ATTACHMENT_BYTES)}).`);
  }
  const room = MAX_FILES - already.length;
  const sized = filled.filter((f) => f.size <= capFor(f));
  if (sized.length > room) errors.push(`You can attach up to ${MAX_FILES} files at a time.`);
  const fitting = sized.slice(0, Math.max(0, room));
  // Keep adding while the message stays under the total; say so for the rest.
  let total = already.reduce((sum, f) => sum + f.size, 0);
  const accepted = fitting.filter((f) => (total + f.size <= MAX_ATTACHMENTS_TOTAL_BYTES ? ((total += f.size), true) : false));
  if (accepted.length < fitting.length) errors.push(`Files in one message can add up to ${mb(MAX_ATTACHMENTS_TOTAL_BYTES)} — send the rest in another message.`);
  return { accepted, error: errors[0] ?? '' };
}

/** Teams that can be addressed as a group. One list — see lib/staffTeams.ts. */
const TEAMS = STAFF_TEAMS;
/** How a team is written in a mention: the 'sales' team is GTM. */
const MENTION_NAME: Record<string, string> = { sales: 'gtm' };
const mentionName = (team: string) => MENTION_NAME[team] ?? team;

/**
 * Which teams can be @mentioned here — only where the whole team can read it:
 * #company and team spaces (any team, as before), a team-to-team conversation
 * (its two teams), and never a custom space or a DM. The API applies the same rule.
 */
export function mentionableTeams(channel: ChatChannel): readonly string[] {
  if (channel.kind !== 'space' || channel.audience === 'members') return [];
  if (channel.audience === 'teams') return channel.teams ?? [];
  return TEAMS;
}

/**
 * Wrap the selected text in a formatting marker (`*` bold, `_` italic, `~`
 * strike, `` ` `` code), or — with nothing selected — put an empty pair at the
 * caret. Returns the new text and where the selection should be. Pure, for tests.
 */
export function wrapSelection(text: string, start: number, end: number, marker: string) {
  const picked = text.slice(start, end);
  const next = `${text.slice(0, start)}${marker}${picked}${marker}${text.slice(end)}`;
  return { text: next, start: start + marker.length, end: end + marker.length };
}

/**
 * Wrap the selection in an opening and a closing marker that differ
 * ("{c:red}" … "{/c}", "```\n" … "\n```"). With nothing selected the caret
 * lands between them, ready to type. Pure, for tests.
 */
export function wrapWith(text: string, start: number, end: number, open: string, close: string) {
  const picked = text.slice(start, end);
  const next = `${text.slice(0, start)}${open}${picked}${close}${text.slice(end)}`;
  return { text: next, start: start + open.length, end: start + open.length + picked.length };
}

const LINE_KINDS = {
  bullet: { has: /^\s*[-*•]\s/, add: () => '- ' },
  number: { has: /^\s*\d{1,3}[.)]\s/, add: (i: number) => `${i + 1}. ` },
  quote: { has: /^> ?/, add: () => '> ' },
} as const;
export type LineKind = keyof typeof LINE_KINDS;

/**
 * Start each selected line (or the caret's line) with "- ", "1. " or "> " —
 * or, when every line already has it, take it off again (a toggle, like a
 * word processor). Pure, for tests.
 */
export function prefixLines(text: string, start: number, end: number, kind: LineKind) {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const toNl = text.indexOf('\n', Math.max(end - (end > start && text[end - 1] === '\n' ? 1 : 0), start));
  const to = toNl === -1 ? text.length : toNl;
  const rows = text.slice(from, to).split('\n');
  const rule = LINE_KINDS[kind];
  const all = rows.every((l) => rule.has.test(l));
  const strip = (l: string) => l.replace(LINE_KINDS.bullet.has, '').replace(LINE_KINDS.number.has, '').replace(LINE_KINDS.quote.has, '');
  const block = rows.map((l, i) => (all ? l.replace(rule.has, '') : `${rule.add(i)}${strip(l)}`)).join('\n');
  return { text: `${text.slice(0, from)}${block}${text.slice(to)}`, start: from + block.length, end: from + block.length };
}

/** Kept for older callers and tests: bullets on. */
export function bulletLines(text: string, start: number, end: number) {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const toNl = text.indexOf('\n', end);
  const to = toNl === -1 ? text.length : toNl;
  const block = text.slice(from, to).split('\n').map((l) => (/^\s*[-*•]\s/.test(l) ? l : `- ${l}`)).join('\n');
  const next = `${text.slice(0, from)}${block}${text.slice(to)}`;
  return { text: next, start: from + block.length, end: from + block.length };
}

/**
 * A link: selected words become "[words](https://)" with the address part
 * selected for pasting; a selected address becomes "[address](address)";
 * nothing selected gives "[link text](https://)" with "link text" selected.
 */
export function insertLink(text: string, start: number, end: number) {
  const picked = text.slice(start, end);
  if (/^(https?:\/\/|mailto:)\S+$/.test(picked)) {
    const piece = `[${picked}](${picked})`;
    return { text: `${text.slice(0, start)}${piece}${text.slice(end)}`, start: start + 1, end: start + 1 + picked.length };
  }
  const words = picked || 'link text';
  const piece = `[${words}](https://)`;
  const next = `${text.slice(0, start)}${piece}${text.slice(end)}`;
  return picked
    ? { text: next, start: start + words.length + 3, end: start + words.length + 3 + 'https://'.length }
    : { text: next, start: start + 1, end: start + 1 + words.length };
}

/** "⌘" on a Mac, "Ctrl" elsewhere — read after the first render (the server cannot know). */
function useModKey() {
  const [mod, setMod] = useState('Ctrl');
  useEffect(() => setMod(modKeyLabel()), []);
  return mod;
}

/** Is the formatting bar open? Remembered on this browser (a convenience only). */
const FORMAT_BAR_KEY = 'roavion-chat-format-bar';
function readFormatBar(): boolean {
  try {
    return localStorage.getItem(FORMAT_BAR_KEY) === '1';
  } catch {
    return false;
  }
}

/** Insert `piece` at the caret (replacing any selection). Pure, for tests. */
export function insertAt(text: string, start: number, end: number, piece: string) {
  return { text: `${text.slice(0, start)}${piece}${text.slice(end)}`, start: start + piece.length, end: start + piece.length };
}

type Pending = { file: File; preview: string | null };
const pendingOf = (file: File): Pending => ({ file, preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null });
/** How long typing pauses before the draft is written (it is also written when leaving). */
const DRAFT_SAVE_MS = 300;

/** The quoted message, small enough to keep in a draft. */
export function quoteOf(m: ChatMessage): DraftQuote {
  return { id: m.id, text: m.text, senderName: m.sender?.name ?? null, ...(m.kind === 'system' ? { system: true } : {}) };
}
/** One row in the @mention picker: either a person or a whole team. */
type MentionOption = { person?: ChatPerson; team?: string; all?: true };

export default function Composer({
  channelName,
  people,
  teams,
  onSend,
  placeholder,
  quote,
  onClearQuote,
  canMentionAll = false,
  onTyping,
  handle,
  draftKey = '',
  onCreatePoll,
}: {
  /** Open the "Create poll" dialog. Absent = no polls here (e.g. a thread reply). */
  onCreatePoll?: () => void;
  /** Where this box's unsent words are kept ("" = not kept) — see chatDrafts.ts. */
  draftKey?: string;
  /** Lets the conversation's drop zone add files the same way the attach button does. */
  handle?: Ref<ComposerHandle>;
  channelName: string;
  people: ChatPerson[];
  /** Teams that may be @mentioned here (see mentionableTeams). */
  teams: readonly string[];
  onSend: (vars: SendVars) => void;
  /** Overrides "Message #channel" — e.g. "Reply in thread". */
  placeholder?: string;
  /** The message being quoted, shown above the box until sent or cleared. */
  quote?: ChatMessage | null;
  onClearQuote?: () => void;
  /** May I @all here? (#company: admins and heads only — the API checks too.) */
  canMentionAll?: boolean;
  /** Called as I type (the caller throttles and sends "typing…"). */
  onTyping?: () => void;
}) {
  // The draft saved for this conversation, if any — read once, when the box appears.
  const [initial] = useState(() => readDraft(draftKey));
  const [text, setText] = useState(initial?.text ?? '');
  const [files, setFiles] = useState<Pending[]>(() => readDraftFiles(draftKey).map(pendingOf));
  const [orders, setOrders] = useState<RecentOrder[]>(initial?.orders ?? []);
  const [mentioned, setMentioned] = useState<DraftMention[]>(initial?.mentions ?? []);
  const [mentionTeams, setMentionTeams] = useState<string[]>(initial?.mentionTeams ?? []);
  // A quote that came back with a draft (the parent's own `quote` wins when set).
  const [savedQuote, setSavedQuote] = useState<DraftQuote | null>(initial?.quote ?? null);
  const shownQuote: DraftQuote | null = quote ? quoteOf(quote) : savedQuote;
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  // The highlighted row in the @mention picker (arrow keys move it, Enter/Tab pick it).
  const [activeMention, setActiveMention] = useState(0);
  // Where the caret last was in the box — a tap on the picker can blur the box on phones.
  const caret = useRef(0);
  // Esc on the picker: stay closed for this exact text and caret (a caret
  // move or more typing opens it again).
  const dismissed = useRef<string | null>(null);
  const [showOrders, setShowOrders] = useState(false);
  const [showFormat, setShowFormatState] = useState(false);
  // After the first render, so the server's HTML and the browser's first render agree.
  useEffect(() => setShowFormatState(readFormatBar()), []);
  const setShowFormat = (next: boolean | ((v: boolean) => boolean)) =>
    setShowFormatState((prev) => {
      const v = typeof next === 'function' ? next(prev) : next;
      try {
        if (v) localStorage.setItem(FORMAT_BAR_KEY, '1');
        else localStorage.removeItem(FORMAT_BAR_KEY);
      } catch {
        /* not remembered */
      }
      return v;
    });
  const [showColours, setShowColours] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  // The "+" menu: attach, link an order, formatting — kept off the bar so it stays calm.
  const [showMore, setShowMore] = useState(false);
  const [error, setError] = useState('');

  const box = useRef<HTMLTextAreaElement>(null);
  const listId = useId().replace(/:/g, '');
  const fileInput = useRef<HTMLInputElement>(null);
  const { data: recentOrders = [], isLoading: ordersLoading } = useRecentOrders(showOrders);

  // Object URLs for image previews have to be released or the tab leaks memory —
  // when a file is removed (removeFile) or sent, and when the box goes away.
  // Not on every change: that released the previews still on screen, so adding a
  // second photo broke the first one's thumbnail.
  const filesNow = useRef(files);
  filesNow.current = files;
  useEffect(() => () => filesNow.current.forEach((f) => f.preview && URL.revokeObjectURL(f.preview)), []);

  // Keep the draft: files in memory at once, words (and who/what they point at)
  // in storage after a short pause, and straight away when the box goes away.
  useEffect(() => saveDraftFiles(draftKey, files.map((f) => f.file)), [draftKey, files]);
  const latest = useRef({ text, mentioned, mentionTeams, orders, quote: shownQuote });
  latest.current = { text, mentioned, mentionTeams, orders, quote: shownQuote };
  const sent = useRef(false);
  const writeDraft = () => {
    if (sent.current || !draftKey) return;
    const d = latest.current;
    saveDraft(draftKey, { text: d.text, mentions: d.mentioned, mentionTeams: d.mentionTeams, orders: d.orders, quote: d.quote });
  };
  useEffect(() => {
    if (!draftKey) return;
    sent.current = false;
    const t = setTimeout(writeDraft, DRAFT_SAVE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- writeDraft reads `latest`
  }, [draftKey, text, mentioned, mentionTeams, orders, shownQuote?.id]);
  useEffect(() => {
    // Leaving the conversation, the page, or closing the tab: write it now.
    const flush = () => writeDraft();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per box; writeDraft reads `latest`
  }, [draftKey]);

  // Picking "Quote in reply" puts the cursor straight in the box.
  useEffect(() => {
    if (quote) box.current?.focus();
  }, [quote]);

  // Grow with the text instead of scrolling inside one line.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, BOX_MAX_PX, Math.round(window.innerHeight * 0.4))}px`;
  }, [text]);

  // One way in for every file: the attach button, a paste, and a drop.
  const addFiles = (incoming: FileList | File[] | null, folders = 0) => {
    if (!incoming) return;
    const list = Array.from(incoming).map((f) => namePastedFile(f));
    if (folders) setError(NO_FOLDERS);
    if (!list.length) return;
    const { accepted, error: why } = pickFiles(list, files.map((f) => f.file));
    setError(why || (folders ? NO_FOLDERS : ''));
    if (accepted.length) box.current?.focus();
    setFiles((prev) => [...prev, ...accepted.map(pendingOf)]);
  };

  useImperativeHandle(handle, () => ({ addFiles: (list: File[], folders?: number) => addFiles(list, folders) }));

  const removeFile = (index: number) =>
    setFiles((prev) => {
      const target = prev[index];
      if (target?.preview) URL.revokeObjectURL(target.preview);
      return prev.filter((_, i) => i !== index);
    });

  // "@" plus what has been typed since, so the picker filters as you type.
  const onChangeText = (value: string) => {
    setText(value);
    if (value.trim()) onTyping?.();
    syncMention(value, box.current?.selectionStart ?? value.length);
  };

  /** Re-read the "@…" at the caret — after typing, and after the caret moves by click or arrow key. */
  const syncMention = (value: string, at: number) => {
    caret.current = at;
    const q = dismissed.current === `${at}|${value}` ? null : mentionQueryAt(value, at);
    if (q !== mentionQuery) setActiveMention(0);
    setMentionQuery(q);
  };

  const mentionOptions = useMemo<MentionOption[]>(() => {
    if (mentionQuery == null) return [];
    const q = mentionQuery.trim().toLowerCase();
    // Names that start with what was typed (any word of the name) come first.
    const starts = (p: ChatPerson) => p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.toLowerCase().startsWith(q);
    const peopleHits = people
      .filter((p) => p.name.toLowerCase().includes(q))
      .sort((a, b) => Number(starts(b)) - Number(starts(a)))
      .slice(0, 6);
    const teamHits = teams.filter((t) => mentionName(t).includes(q)).slice(0, 3);
    const allHit: MentionOption[] = canMentionAll && 'all'.startsWith(q) ? [{ all: true }] : [];
    return [...allHit, ...teamHits.map((t) => ({ team: t })), ...peopleHits.map((p) => ({ person: p }))];
  }, [mentionQuery, people, teams, canMentionAll]);

  /** Apply an edit to the box and put the caret/selection where it belongs. */
  const edit = (fn: (text: string, start: number, end: number) => { text: string; start: number; end: number }) => {
    const el = box.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = fn(text, start, end);
    setText(next.text);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next.start, next.end);
    });
  };
  const format = (marker: string) => edit((t, a, b) => wrapSelection(t, a, b, marker));
  const lines = (kind: LineKind) => edit((t, a, b) => prefixLines(t, a, b, kind));
  const codeBlock = () => edit((t, a, b) => wrapWith(t, a, b, `${a > 0 && t[a - 1] !== '\n' ? '\n' : ''}\`\`\`\n`, '\n```'));
  const mod = useModKey();
  const formatTools = [
    [`Bold (${mod}+B)`, Bold, () => format('*')],
    [`Italic (${mod}+I)`, Italic, () => format('_')],
    [`Underline (${mod}+U)`, Underline, () => format('__')],
    [`Strikethrough (${mod}+Shift+X)`, Strikethrough, () => format('~')],
    [`Link (${mod}+Shift+K)`, Link2, () => edit(insertLink)],
    [`Bulleted list (${mod}+Shift+8)`, List, () => lines('bullet')],
    [`Numbered list (${mod}+Shift+7)`, ListOrdered, () => lines('number')],
    [`Quote (${mod}+Shift+9)`, TextQuote, () => lines('quote')],
    [`Code (${mod}+E)`, Code, () => format('`')],
    [`Code block (${mod}+Shift+E)`, SquareCode, codeBlock],
  ] as const;
  /** Keyboard shortcuts for the tools above; true when one ran. */
  const shortcut = (e: React.KeyboardEvent): boolean => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return false;
    const k = e.key.toLowerCase();
    const run = e.shiftKey
      ? ({ KeyX: () => format('~'), KeyK: () => edit(insertLink), Digit8: () => lines('bullet'), Digit7: () => lines('number'), Digit9: () => lines('quote'), KeyE: codeBlock } as Record<string, () => void>)[e.code]
      : ({ b: () => format('*'), i: () => format('_'), u: () => format('__'), e: () => format('`') } as Record<string, () => void>)[k];
    if (!run) return false;
    e.preventDefault();
    run();
    return true;
  };
  // Drawn only while the bar is open and the words use some formatting.
  const preview = useMemo(
    () => (showFormat && hasFormatting(text) ? formatMessage(text, { mentionNames: mentioned.map((p) => p.name) }) : null),
    [showFormat, text, mentioned],
  );

  /**
   * Swap the half-typed "@foo" AT THE CARET for the chosen name, keep every
   * word around it, put the caret straight after the name, and remember who
   * was meant (their id goes with the message so they are notified).
   */
  const pickMention = (option: MentionOption) => {
    const label = option.all ? 'all' : option.person?.name ?? (option.team ? mentionName(option.team) : '');
    const el = box.current;
    const at = el && document.activeElement === el ? el.selectionStart : caret.current;
    const next = replaceMentionAt(text, at, label);
    setMentionQuery(null);
    if (!next) return;
    setText(next.text);
    caret.current = next.caret;
    const who = option.person;
    if (who) setMentioned((prev) => (prev.some((p) => p.id === who.id) ? prev : [...prev, { id: who.id, name: who.name }]));
    if (option.team) setMentionTeams((prev) => (prev.includes(option.team!) ? prev : [...prev, option.team!]));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next.caret, next.caret);
    });
  };

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body && !files.length) return;
    // Too long: keep every word in the box (the note under it says why).
    if (isOverLimit(body, CHAT_MESSAGE_MAX)) return;
    onSend({
      text: body,
      clientId: newClientId(),
      // Only keep mentions whose name survived any later editing of the text.
      mentions: mentioned.filter((p) => body.includes(`@${p.name}`)).map((p) => p.id),
      mentionTeams: mentionTeams.filter((t) => body.includes(`@${mentionName(t)}`)),
      // "@all" written as a word, where allowed — picked from the list or typed.
      ...(canMentionAll && /(^|\s)@all\b/i.test(body) ? { mentionAll: true } : {}),
      orderIds: orders.map((o) => o.id),
      files: files.map((f) => f.file),
      ...(shownQuote ? { quoteId: shownQuote.id } : {}),
    });
    // Sent: the draft is done with (and nothing may write it back on the way out).
    sent.current = true;
    clearDraft(draftKey);
    setSavedQuote(null);
    onClearQuote?.();
    files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
    setText('');
    setFiles([]);
    setOrders([]);
    setMentioned([]);
    setMentionTeams([]);
    setError('');
  };

  return (
    <form
      onSubmit={submit}
      className="px-3 pb-3 pt-1 sm:px-4"
    >
      {/* Chosen attachments and orders, removable before sending. */}
      {(files.length > 0 || orders.length > 0) && (
        <div className="mb-2 flex flex-wrap gap-2">
          {files.map((f, i) => (
            <span key={`${f.file.name}-${i}`} className="relative flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 p-1.5 pr-7">
              {f.preview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={f.preview} alt="" className="h-10 w-10 rounded object-cover" />
              ) : (
                <span className="grid h-10 w-10 place-items-center rounded bg-white text-gray-500">
                  <FileKindIcon mime={f.file.type} />
                </span>
              )}
              <span className="max-w-[9rem] truncate text-xs text-gray-700">
                {f.file.name}
                <span className="block text-gray-400">{fileSize(f.file.size)}</span>
              </span>
              <button type="button" onClick={() => removeFile(i)} className="absolute right-1 top-1 rounded p-0.5 text-gray-400 hover:text-red-600" aria-label={`Remove ${f.file.name}`}>
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
          {orders.map((o) => (
            <span key={o.id} className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-sm text-blue-900">
              <Package className="h-3.5 w-3.5" aria-hidden="true" /> {o.code}
              <button type="button" onClick={() => setOrders((prev) => prev.filter((x) => x.id !== o.id))} aria-label={`Remove order ${o.code}`}>
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      {error && <p role="alert" className="mb-2 text-xs text-red-600">{error}</p>}
      <TextLimitNote value={text.trim()} max={CHAT_MESSAGE_MAX} className="mb-2" />
      {text.trim().length >= LONG_TEXT && !textLimitStatus(text.trim().length, CHAT_MESSAGE_MAX).message && (
        <p className="mb-2 text-xs text-gray-500">Long message: all {formatCount(text.trim().length)} characters will be sent.</p>
      )}

      {shownQuote && (
        <div className="mb-2 flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2">
          <Quote className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-blue-800">
              Quoting {shownQuote.system ? 'Autobacs updates' : shownQuote.senderName ?? 'Former member'}
            </p>
            <p className="truncate text-sm text-gray-700">{shownQuote.text || 'Shared a file'}</p>
          </div>
          <button type="button" onClick={() => { setSavedQuote(null); onClearQuote?.(); }} className="rounded-full p-1 text-gray-500 hover:bg-white" aria-label="Remove quote">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="relative">
        {/* @mention picker */}
        {mentionOptions.length > 0 && (
          <ul id={`${listId}-mentions`} className="absolute bottom-full z-20 mb-2 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-gray-200 bg-white shadow-lg" role="listbox" aria-label="Mention someone">
            {mentionOptions.map((option, i) => (
              <li
                key={option.all ? 'all' : option.person?.id ?? `team-${option.team}`}
                id={`${listId}-mention-${i}`}
                role="option"
                aria-selected={i === activeMention}
                // mousedown/pointerdown would move focus off the box (and on
                // phones close the keyboard) before the click lands — keep it.
                onMouseDown={(e) => e.preventDefault()}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => pickMention(option)}
                onMouseEnter={() => setActiveMention(i)}
                className={`flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left ${i === activeMention ? 'bg-blue-50' : 'hover:bg-blue-50'}`}
              >
                  {option.all ? (
                    <>
                      <span className="grid h-7 w-7 place-items-center rounded-lg bg-amber-100 text-xs font-bold text-amber-800">@</span>
                      <span className="flex-1 text-sm text-gray-900">@all</span>
                      <span className="text-xs text-gray-500">everyone here</span>
                    </>
                  ) : option.person ? (
                    <>
                      <Avatar person={option.person} size="sm" />
                      <span className="min-w-0 flex-1 truncate text-sm text-gray-900">{option.person.name}</span>
                      <span className="text-xs text-gray-500">{option.person.teamLabel}</span>
                    </>
                  ) : (
                    <>
                      <span className="grid h-7 w-7 place-items-center rounded-lg bg-gray-100 text-xs font-bold text-gray-700">@</span>
                      <span className="flex-1 text-sm text-gray-900">@{mentionName(option.team ?? "")}</span>
                      <span className="text-xs text-gray-500">whole team</span>
                    </>
                  )}
              </li>
            ))}
          </ul>
        )}

        {/* Order picker */}
        {showOrders && (
          <div className="absolute bottom-full z-20 mb-2 max-h-72 w-80 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg">
            <div className="flex items-center justify-between border-b border-gray-100 px-3 py-2">
              <span className="text-sm font-semibold text-gray-900">Link an order</span>
              <button type="button" onClick={() => setShowOrders(false)} className="rounded p-1 text-gray-400 hover:bg-gray-100" aria-label="Close order picker">
                <X className="h-4 w-4" />
              </button>
            </div>
            {ordersLoading && <p className="p-3 text-sm text-gray-500">Loading recent orders…</p>}
            {!ordersLoading && recentOrders.length === 0 && <p className="p-3 text-sm text-gray-500">No paid orders yet.</p>}
            {recentOrders.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => {
                  setOrders((prev) => (prev.some((x) => x.id === o.id) ? prev : [...prev, o]));
                  setShowOrders(false);
                }}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-blue-50"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-gray-900">{o.code} · {o.customer}</span>
                  <span className="block text-xs text-gray-500">{o.status}</span>
                </span>
                <span className="shrink-0 text-sm font-semibold text-gray-700">
                  ₹{o.total.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                </span>
              </button>
            ))}
          </div>
        )}

        {showEmoji && (
          <EmojiPicker
            className="absolute bottom-full left-0 mb-2"
            onPick={(emoji) => edit((t, a, b) => insertAt(t, a, b, emoji))}
            onClose={() => setShowEmoji(false)}
          />
        )}
        {showFormat && (
          <div className="mb-1 flex flex-wrap items-center gap-0.5 px-1" role="toolbar" aria-label="Formatting">
            {formatTools.map(([label, Icon, run], i) => (
              <span key={label} className="contents">
                {(i === 5 || i === 7) && <span className="mx-1 h-5 w-px bg-gray-300" aria-hidden="true" />}
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={run}
                  className="grid h-8 w-8 place-items-center rounded-lg text-gray-600 hover:bg-gray-200 hover:text-gray-900"
                  aria-label={label} title={label}>
                  <Icon className="h-4 w-4" />
                </button>
              </span>
            ))}
            <span className="relative">
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setShowColours((v) => !v)}
                aria-expanded={showColours} aria-haspopup="dialog"
                className={`grid h-8 w-8 place-items-center rounded-lg hover:bg-gray-200 hover:text-gray-900 ${showColours ? 'bg-gray-200 text-gray-900' : 'text-gray-600'}`}
                aria-label="Text colour and highlight" title="Text colour and highlight">
                <Palette className="h-4 w-4" />
              </button>
              {showColours && (
                <div role="dialog" aria-label="Text colour and highlight"
                  onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setShowColours(false); box.current?.focus(); } }}
                  className="absolute bottom-full left-0 z-30 mb-2 w-56 rounded-xl border border-gray-200 bg-white p-2 shadow-lg">
                  <p className="px-1 pb-1 text-xs font-semibold text-gray-600">Text colour</p>
                  <div className="flex flex-wrap gap-1">
                    {(Object.keys(TEXT_COLOURS) as TextColour[]).map((c) => (
                      <button key={c} type="button" onMouseDown={(e) => e.preventDefault()}
                        onClick={() => { setShowColours(false); edit((t, a, b) => wrapWith(t, a, b, `{c:${c}}`, '{/c}')); }}
                        className={`grid h-8 w-8 place-items-center rounded-lg border border-gray-200 text-base font-bold hover:bg-gray-100 ${TEXT_COLOURS[c]}`}
                        aria-label={`${c} text`} title={`${c[0].toUpperCase()}${c.slice(1)} text`}>
                        A
                      </button>
                    ))}
                  </div>
                  <p className="px-1 pb-1 pt-2 text-xs font-semibold text-gray-600">Highlight</p>
                  <div className="flex flex-wrap gap-1">
                    {(Object.keys(HIGHLIGHTS) as Highlight[]).map((h) => (
                      <button key={h} type="button" onMouseDown={(e) => e.preventDefault()}
                        onClick={() => { setShowColours(false); edit((t, a, b) => wrapWith(t, a, b, `{h:${h}}`, '{/h}')); }}
                        className={`grid h-8 w-8 place-items-center rounded-lg border border-gray-200 text-sm hover:opacity-80 ${HIGHLIGHTS[h]}`}
                        aria-label={`${h} highlight`} title={`${h[0].toUpperCase()}${h.slice(1)} highlight`}>
                        ab
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </span>
            <button type="button" onClick={() => setShowFormat(false)}
              className="ml-auto grid h-8 w-8 place-items-center rounded-lg text-gray-500 hover:bg-gray-200 hover:text-gray-900"
              aria-label="Hide formatting" title="Hide formatting">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {/* What the formatted message will look like — the box itself shows the markers. */}
        {showFormat && preview && (
          <div className="mb-1 max-h-32 overflow-y-auto rounded-xl border border-dashed border-gray-300 px-3 py-2 text-sm text-gray-900" aria-label="Preview" role="region">
            <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Preview</p>
            {preview}
          </div>
        )}
        {/* One rounded bar: the text first, then the tools and the send arrow on
            the right — `order` moves the text box without changing tab order. */}
        <div className="gc-field gc-compose flex items-end gap-0.5 rounded-[26px] py-1 pl-1.5 pr-1.5 focus-within:shadow-[inset_0_0_0_1px_var(--color-gray-300)]">
          <div className="relative order-0 shrink-0">
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              aria-expanded={showMore}
              aria-haspopup="menu"
              className={`gc-plus grid h-9 w-9 place-items-center rounded-full ${showMore ? 'is-open' : ''}`}
              aria-label="Add a photo, file or order"
              title="Add a photo, file or order"
            >
              <Plus className={`h-5 w-5 transition-transform ${showMore ? 'rotate-45' : ''}`} />
            </button>
            {showMore && (
              <>
                {/* A click anywhere else closes the menu. */}
                <div className="fixed inset-0 z-10" aria-hidden="true" onClick={() => setShowMore(false)} />
                <div
                  role="menu"
                  aria-label="Add to your message"
                  onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setShowMore(false); box.current?.focus(); } }}
                  className="pn-pop absolute bottom-full left-0 z-20 mb-2 w-60 overflow-hidden rounded-2xl border border-gray-200 bg-[var(--gc-card)] py-1.5 shadow-lg"
                >
                  {([
                    ['Attach a file', `Photo, video (up to ${mb(MAX_VIDEO_ATTACHMENT_BYTES)}) or document`, Paperclip, () => fileInput.current?.click()],
                    ['Link an order', 'Link an order', Package, () => setShowOrders(true)],
                    ...(onCreatePoll ? [['Create a poll', 'Poll', BarChart3, onCreatePoll] as const] : []),
                    ['Formatting', showFormat ? 'Hide formatting' : 'Bold, colour, list…', Type, () => setShowFormat((v) => !v)],
                  ] as const).map(([label, text, Icon, run], i) => (
                    <button
                      key={label}
                      type="button"
                      role="menuitem"
                      autoFocus={i === 0}
                      aria-label={label}
                      onClick={() => { setShowMore(false); run(); }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-gray-800 hover:bg-[var(--gc-hover)] focus:bg-[var(--gc-hover)] focus:outline-none"
                    >
                      <Icon className="h-[18px] w-[18px] text-gray-600" aria-hidden="true" />
                      {text}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setShowFormat((v) => !v)}
            aria-pressed={showFormat}
            className={`order-2 hidden h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-gray-200 hover:text-gray-800 sm:grid ${showFormat ? 'bg-gray-200 text-gray-900' : 'text-gray-600'}`}
            aria-label="Formatting"
            title="Formatting: bold, italic, colour, lists…"
          >
            <Type className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => setShowEmoji((v) => !v)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-gray-600 hover:bg-gray-200 order-2 hover:text-gray-800"
            aria-label="Add an emoji"
            title="Emoji"
          >
            <Smile className="h-[18px] w-[18px]" />
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = ''; // let the same file be picked again after removing it
            }}
          />
          <textarea
            ref={box}
            value={text}
            onChange={(e) => onChangeText(e.target.value)}
            onPaste={(e) => {
              const pasted = Array.from(e.clipboardData.files);
              if (!pasted.length) return;
              // Words and files together: the browser pastes the words, we take the files.
              const words = wordsBesideFiles(e.clipboardData, pasted);
              if (!words) e.preventDefault();
              if (!words || !isOfficeCopy(e.clipboardData)) addFiles(pasted);
            }}
            onSelect={(e) => {
              const el = e.currentTarget;
              if (el.selectionStart === el.selectionEnd) syncMention(el.value, el.selectionStart);
            }}
            aria-autocomplete="list"
            aria-controls={mentionOptions.length ? `${listId}-mentions` : undefined}
            aria-activedescendant={mentionOptions.length ? `${listId}-mention-${activeMention}` : undefined}
            onKeyDown={(e) => {
              // The open @mention picker owns the arrow keys, Enter, Tab and Esc.
              if (mentionOptions.length && !e.nativeEvent.isComposing) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveMention((i) => moveActive(i, e.key === 'ArrowDown' ? 1 : -1, mentionOptions.length));
                  return;
                }
                if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey)) {
                  e.preventDefault();
                  pickMention(mentionOptions[Math.min(activeMention, mentionOptions.length - 1)]);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  dismissed.current = `${e.currentTarget.selectionStart}|${e.currentTarget.value}`;
                  setMentionQuery(null);
                  return;
                }
              }
              if (shortcut(e)) return;
              if (e.key === 'Escape') {
                setMentionQuery(null);
                setShowOrders(false);
                if (!mentionOptions.length && !showOrders) { setSavedQuote(null); onClearQuote?.(); }
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder={placeholder ?? `Message ${channelName}`}
            aria-label={placeholder ?? `Message ${channelName}`}
            className="max-h-[40dvh] min-h-[40px] min-w-0 flex-1 resize-none border-0 bg-transparent px-2 py-2 text-[15px] text-gray-900 outline-none order-1"
          />
          <button
            type="submit"
            disabled={(!text.trim() && !files.length) || isOverLimit(text.trim(), CHAT_MESSAGE_MAX)}
            className="order-4 grid h-9 w-9 shrink-0 place-items-center rounded-full text-blue-600 transition-[background-color,transform] hover:bg-blue-100 active:scale-95 disabled:text-gray-400 disabled:hover:bg-transparent"
            aria-label="Send message"
          >
            <SendHorizontal className="h-5 w-5" />
          </button>
        </div>
      </div>
    </form>
  );
}
