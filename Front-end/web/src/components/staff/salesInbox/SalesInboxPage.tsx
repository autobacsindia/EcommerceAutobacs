'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, Phone, Search } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import { noteCallTap } from '@/components/staff/salesActivity/salesActivity';
import { ChatView } from '@/components/staff/whatsapp/WhatsAppChatsPage';
import { useLiveWhatsApp } from '@/components/staff/whatsapp/useLiveWhatsApp';
import InstagramChatView from '@/components/staff/instagram/InstagramChatView';
import { isReplyUrgent, replyTimeText } from '@/components/staff/instagram/replyTime';
import { useLiveInstagram } from '@/components/staff/instagram/useLiveInstagram';
import type { ChatSummary, ReplyStyle } from '@/components/staff/whatsapp/chatTypes';
import { MetaLeadPane, WebsiteLeadPane } from './LeadPanes';
import { ReviewList, ReviewPane, type ReviewRow } from './ReviewsTab';
import {
  INBOX_TABS, KIND_BADGE, visibleTabs, STATUS_CHIP, avatarClass, badgeText, initialsOf, isInboxTab, recordHref, rowTime,
  type InboxCounts, type InboxPage, type InboxRow, type InboxTab, type InboxView,
} from './inboxTypes';

/** How often the tab badges and the list check for new leads (WhatsApp also arrives live). */
export const INBOX_REFRESH_MS = 30_000;
const GREEN = 'bg-[#0A5C33]';

function Avatar({ row, size = 'h-12 w-12' }: { row: InboxRow; size?: string }) {
  const badge = KIND_BADGE[row.kind];
  return (
    <span className={`relative grid ${size} shrink-0 place-items-center rounded-full text-sm font-bold text-white ${avatarClass(row.phone || row.key)}`}>
      {initialsOf(row.name)}
      <span title={badge.label} className={`absolute -bottom-0.5 -right-0.5 grid h-5 w-5 place-items-center rounded-full border-2 border-white text-[10px] font-extrabold text-white ${badge.className}`}>
        {badge.letter}
      </span>
    </span>
  );
}

function Row({ row, open, onOpen }: { row: InboxRow; open: boolean; onOpen: () => void }) {
  const chip = STATUS_CHIP[row.status];
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={open}
        className={`flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-gray-50 ${open ? 'bg-emerald-50' : ''}`}
      >
        <Avatar row={row} />
        <span className="min-w-0 flex-1 border-b border-gray-100 pb-2.5">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate font-semibold text-gray-900">{row.name}</span>
            <span className={`shrink-0 text-xs ${row.waiting ? 'font-semibold text-[#0A5C33]' : 'text-gray-500'}`}>{rowTime(row.at)}</span>
          </span>
          <span className="mt-0.5 flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm text-gray-600">{row.preview || ' '}</span>
            {chip && <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide ${chip.className}`}>{chip.text}</span>}
            {row.overdue && <span className="shrink-0 rounded-md bg-red-50 px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-red-700">Late</span>}
            {row.waiting && <span aria-label="Waiting for us" className={`h-2.5 w-2.5 shrink-0 rounded-full ${GREEN}`} />}
          </span>
          {row.kind === 'instagram' && row.replyUntil !== undefined && row.waiting && (
            <span className={`mt-0.5 block text-xs ${isReplyUrgent(row.replyUntil) ? 'font-semibold text-red-700' : 'text-gray-500'}`}>{replyTimeText(row.replyUntil)}</span>
          )}
          {(row.owner || row.also?.length) ? (
            <span className="mt-0.5 block truncate text-xs text-gray-400">
              {row.owner ? (row.owner.mine ? 'Yours' : row.owner.name) : ''}
              {row.also?.length ? `${row.owner ? ' · ' : ''}also ${row.also.map((k) => KIND_BADGE[k].label).join(', ')}` : ''}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

/** Just enough of a row to open an Instagram chat from a link; the chat loads itself. */
function linkedChatRow(id: string | null): InboxRow | null {
  if (!id || !/^\d{3,32}$/.test(id)) return null;
  return { key: `ig:${id}`, kind: 'instagram', id, name: 'Instagram customer', phone: null, preview: '', at: null, status: 'chat', owner: null, waiting: false, followUp: null };
}

/** The right side for a call: who, when, and the Calls page for the recording and Called back. */
function LeadPane({ row, onBack }: { row: InboxRow; onBack: () => void }) {
  const chip = STATUS_CHIP[row.status];
  const queryClient = useQueryClient();
  const { phone } = row;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-gray-50">
      <div className="flex items-center gap-3 border-b border-gray-200 bg-white px-4 py-3">
        <button type="button" onClick={onBack} aria-label="Back to the list" className="rounded-full p-1 hover:bg-gray-100 lg:hidden"><ArrowLeft className="h-5 w-5" /></button>
        <Avatar row={row} size="h-10 w-10" />
        <div className="min-w-0">
          <p className="truncate font-semibold text-gray-900">{row.name}</p>
          <p className="truncate text-xs text-gray-500">{[KIND_BADGE[row.kind].label, row.phone, row.owner ? (row.owner.mine ? 'Yours' : row.owner.name) : 'Nobody has it yet'].filter(Boolean).join(' · ')}</p>
        </div>
        {phone && (
          <a href={`tel:${phone}`} onClick={() => noteCallTap('whatsapp', phone, () => queryClient.invalidateQueries({ queryKey: staffKeys.salesActivity() }))} className="ml-auto inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50">
            <Phone className="h-4 w-4 text-emerald-700" /> Call
          </a>
        )}
      </div>
      <div className="flex-1 space-y-3 p-6">
        <div className="mx-auto max-w-lg rounded-xl border border-gray-200 bg-white p-4 text-sm">
          <p className="text-gray-800">{row.preview || 'No details yet.'}</p>
          <p className="mt-1 text-xs text-gray-500">{rowTime(row.at)}{chip ? ` · ${chip.text}` : ''}{row.followUp ? ` · Last result: ${row.followUp}` : ''}</p>
        </div>
        <p className="text-center">
          <Link href={recordHref(row)} className={`inline-flex items-center gap-1.5 rounded-lg ${GREEN} px-4 py-2 text-sm font-semibold text-white hover:opacity-90`}>
            Open in Calls (recording, Called back) <ExternalLink className="h-4 w-4" />
          </Link>
        </p>
      </div>
    </div>
  );
}

/**
 * GTM sales inbox (owner 2026-12-18): every lead source in one WhatsApp-style screen.
 * Tabs, view and search live in the address (?tab=&view=&q=). Wrap in <Suspense>.
 */
export default function SalesInboxPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab: InboxTab = isInboxTab(params.get('tab')) ? (params.get('tab') as InboxTab) : 'all';
  const view: InboxView = params.get('view') === 'mine' ? 'mine' : 'all';
  const setParam = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); }
    router.replace(`${pathname}?${next}`, { scroll: false });
  };

  // New WhatsApp messages arrive live; they also refresh the inbox list and badges.
  const liveKeys = useMemo(() => [staffKeys.salesInbox()], []);
  useLiveWhatsApp(liveKeys);
  useLiveInstagram();

  const [searchText, setSearchText] = useState(params.get('q') ?? '');
  const [search, setSearch] = useState(searchText.trim());
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 300);
    return () => clearTimeout(t);
  }, [searchText]);

  // A link from a lead or an alert names the Instagram chat to open (&chat=<Instagram id>).
  const linkedChat = tab === 'instagram' ? params.get('chat') : null;
  const [open, setOpen] = useState<InboxRow | null>(() => linkedChatRow(linkedChat));
  // The link can also change while this page is already open (an alert is clicked).
  useEffect(() => {
    const row = linkedChatRow(linkedChat);
    if (row) setOpen(row);
  }, [linkedChat]);
  /** Open a row, or go back to the list; the link has done its job, so a refresh does not reopen it. */
  const show = (row: InboxRow | null) => {
    setOpen(row);
    if (linkedChat) setParam({ chat: null });
  };
  const [openReview, setOpenReview] = useState<ReviewRow | null>(null);
  const reviews = tab === 'reviews';
  const anyOpen = reviews ? !!openReview : !!open;

  const counts = useQuery({
    queryKey: staffKeys.salesInboxCounts(),
    queryFn: () => apiClient.get<InboxCounts>('/staff/sales-inbox/counts'),
    refetchInterval: INBOX_REFRESH_MS,
    refetchIntervalInBackground: true,
  });
  const list = useInfiniteQuery({
    queryKey: staffKeys.salesInboxList(tab, view, search),
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({
        tab, ...(view === 'mine' ? { view } : {}), ...(search ? { q: search } : {}), ...(pageParam ? { cursor: pageParam } : {}),
      });
      return apiClient.get<InboxPage>(`/staff/sales-inbox?${qs}`);
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
    refetchInterval: INBOX_REFRESH_MS,
    enabled: !reviews, // the Reviews tab has its own list (ReviewsTab.tsx)
  });
  const summary = useQuery({
    queryKey: staffKeys.whatsappChatSummary(),
    queryFn: () => apiClient.get<ChatSummary>('/staff/whatsapp-chats/summary'),
    refetchInterval: 60_000,
  });

  const rows = list.data?.pages.flatMap((p) => p.rows) ?? [];
  const first = list.data?.pages[0];
  const cap = counts.data?.cap ?? 100;
  const tabs = counts.data?.tabs ?? {};
  const overdue = counts.data?.overdue ?? {};
  const hint = INBOX_TABS.find((t) => t.key === tab)?.hint;

  return (
    <div className="flex h-[calc(100dvh-8rem)] min-h-[520px] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
      {/* The list. Small screens: hidden while a lead is open. */}
      <div className={`${anyOpen ? 'hidden lg:flex' : 'flex'} w-full min-w-0 flex-col border-r border-gray-200 lg:w-[420px] lg:shrink-0`}>
        <div className="px-4 pt-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h1 className="text-xl font-bold text-gray-900">Sales inbox</h1>
            {!reviews && <div role="group" aria-label="Whose leads" className="flex rounded-full border border-gray-200 p-0.5 text-xs">
              {(['all', 'mine'] as const).map((v) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setParam({ view: v === 'mine' ? 'mine' : null })}
                  className={`rounded-full px-3 py-1 font-medium ${view === v ? `${GREEN} text-white` : 'text-gray-600'}`}>
                  {v === 'mine' ? 'My leads' : 'Everyone'}
                </button>
              ))}
            </div>}
          </div>
          {!reviews && <label className="flex items-center gap-2 rounded-full bg-gray-100 px-4 py-2.5">
            <Search className="h-4 w-4 text-gray-400" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search name, phone, product or order ID"
              aria-label="Search leads"
              className="w-full bg-transparent text-sm outline-none placeholder:text-gray-400"
            />
          </label>}
        </div>
        <div role="tablist" aria-label="Lead source" className="flex flex-wrap gap-1.5 px-4 pb-2 pt-3">
          {visibleTabs(tabs).map((t) => {
            const on = t.key === tab;
            const badge = badgeText(tabs[t.key], cap);
            return (
              <button key={t.key} type="button" role="tab" aria-selected={on}
                onClick={() => { setOpen(null); setOpenReview(null); setParam({ tab: t.key === 'all' ? null : t.key, chat: null }); }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium ${on ? `${GREEN} border-transparent text-white` : badge ? 'border-red-200 bg-red-50 text-gray-800' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}>
                {t.label}
                {badge && <span aria-label={`${badge} new`} className={`rounded-full px-1.5 text-[11px] font-bold ${on ? 'bg-white text-[#0A5C33]' : 'bg-red-600 text-white'}`}>{badge}</span>}
                {(t.key === 'website' || t.key === 'meta') && !!overdue[t.key] && (
                  <span aria-label={`${overdue[t.key]} follow-ups late`} title="Follow-ups past their next follow-up time"
                    className={`rounded-full px-1.5 text-[11px] font-bold ${on ? 'bg-white text-amber-800' : 'bg-amber-100 text-amber-900'}`}>{overdue[t.key]} late</span>
                )}
              </button>
            );
          })}
        </div>
        {hint && <p className="px-4 pb-2 text-xs text-gray-500">{hint}</p>}
        {!reviews && first?.searchSkipsCalls && <p className="mx-4 mb-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-900">Calls can&apos;t be searched yet. Open the Calls tab to see them.</p>}

        <div className="min-h-0 flex-1 overflow-y-auto border-t border-gray-100">
          {reviews && <ReviewList openKey={openReview?.key ?? null} onOpen={setOpenReview} />}
          {!reviews && <>
          {list.isPending && <p className="p-4 text-sm text-gray-500">Loading…</p>}
          {list.isError && <p role="alert" className="p-4 text-sm text-red-700">{errorMessage(list.error, 'Could not load the leads.')}</p>}
          {!list.isPending && !list.isError && !rows.length && (
            <p className="p-6 text-center text-sm text-gray-500">{search ? 'No lead matches that search.' : 'No leads here yet.'}</p>
          )}
          <ul>
            {rows.map((r) => <Row key={r.key} row={r} open={open?.key === r.key} onOpen={() => show(r)} />)}
          </ul>
          {list.hasNextPage && (
            <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}
              className="m-3 w-[calc(100%-1.5rem)] rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">
              {list.isFetchingNextPage ? 'Loading…' : 'Show more'}
            </button>
          )}
          </>}
        </div>
      </div>

      {/* The open lead. Small screens: only when one is open. */}
      <div className={`${anyOpen ? 'flex' : 'hidden lg:flex'} min-h-0 min-w-0 flex-1 flex-col`}>
        {reviews && openReview && <ReviewPane key={openReview.key} row={openReview} onBack={() => setOpenReview(null)} />}
        {!anyOpen && <div className="grid flex-1 place-items-center bg-gray-50 p-6 text-sm text-gray-500">Pick a lead to see the conversation.</div>}
        {!reviews && open?.kind === 'whatsapp' && (
          <ChatView key={open.key} phone={open.id} assistantName={summary.data?.assistantName || 'The assistant'}
            style={(summary.data?.style ?? 'every_message') as ReplyStyle} aiOff={summary.data?.mode === 'off'} onBack={() => setOpen(null)} />
        )}
        {!reviews && open?.kind === 'instagram' && <InstagramChatView key={open.key} id={open.id} onBack={() => show(null)} />}
        {!reviews && open && (open.kind === 'website' || open.kind === 'partner') && <WebsiteLeadPane key={open.key} row={open} onBack={() => setOpen(null)} />}
        {!reviews && open?.kind === 'meta' && <MetaLeadPane key={open.key} row={open} onBack={() => setOpen(null)} />}
        {!reviews && open?.kind === 'call' && <LeadPane key={open.key} row={open} onBack={() => setOpen(null)} />}
      </div>
    </div>
  );
}
