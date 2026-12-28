/**
 * Sales inbox (RV web /team/sales-inbox): every lead source in one WhatsApp-style
 * list — All · WhatsApp · Instagram · Meta ads · Calls · Website · Partners · Reviews — with
 * the red "new waiting" number per tab, amber "late" follow-ups, Everyone / My
 * leads, and a search. Newest first, cursor paging.
 *
 * A row opens the same record RV web opens beside the list: the WhatsApp or Instagram chat,
 * the website / partner lead card, the Meta lead card, or Calls (recording and
 * Called back). Reviews: delivered customers with no Google review on file —
 * call or message them, then upload the screenshot.
 *
 * Who: GTM (the server's canUseInbox; RV web has no admin page). The server
 * decides which sources each person sees. Badges and the list check every 30 s
 * while in front, as RV web does.
 */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, gtmApi, type InboxReviewRow, type InboxRow } from '../src/api';
import { useAccess } from '../src/auth/session';
import { SALES_INBOX_KEY } from '../src/chats/keys';
import { formatDay, formatWhen, istDate } from '../src/lib/dates';
import {
  askedText, badgeText, INBOX_REFRESH_MS, inboxTarget, kindIcon, kindLabel, ownerLine, reviewChatPhone, rowTime, STATUS_CHIP,
  type InboxTab, type InboxView,
} from '../src/lib/salesInbox';
import { inboxRowsFor, inboxTabCountsFor, inboxTabsFor } from '../src/lib/metaSwitch';
import { SALES_ACTIVITY_KEY } from '../src/work/keys';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, Chip, Screen, Segmented, T, type IconName } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { ReviewWhatsApp } from '../src/orders/ReviewWhatsApp';
import { Avatar, ChipRow, FilterChip, SearchBar } from '../src/ui/premium';
import { useDebounced } from '../src/ui/useDebounced';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { useScreenFocused } from '../src/ui/useScreenFocused';
import { Pressable } from '../src/ui/selectable';

const VIEWS: { value: InboxView; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'mine', label: 'My leads' },
];

function KindAvatar({ name, kind }: { name: string; kind: InboxRow['kind'] }) {
  return (
    <View>
      <Avatar name={name || '#'} size={44} />
      <View style={{
        position: 'absolute', right: -2, bottom: -2, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.green,
        borderWidth: 2, borderColor: colors.card, alignItems: 'center', justifyContent: 'center',
      }} accessibilityLabel={kindLabel(kind)}>
        <Ionicons name={kindIcon(kind) as IconName} size={11} color={colors.onPrimary} />
      </View>
    </View>
  );
}

function LeadLine({ row }: { row: InboxRow }) {
  const chip = STATUS_CHIP[row.status];
  const target = inboxTarget(row);
  const sub = target ? ownerLine(row) : 'Open this one on RV web, or update the app';
  return (
    <Pressable
      onPress={() => { if (target) router.push(target); }}
      disabled={!target}
      accessibilityRole="button"
      accessibilityLabel={`${kindLabel(row.kind)}: ${row.name}`}
      style={({ pressed }) => ({ flexDirection: 'row', gap: spacing.md, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line, opacity: pressed ? 0.7 : 1 })}
    >
      <KindAvatar name={row.name} kind={row.kind} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <T kind="bodyBold" numberOfLines={1} style={{ flex: 1 }}>{row.name}</T>
          <T kind="caption" style={row.waiting ? { color: colors.green } : undefined}>{rowTime(row.at)}</T>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <T kind="small" numberOfLines={1} style={{ flex: 1 }}>{row.preview || ' '}</T>
          {chip ? <Chip label={chip.text} tone={chip.tone} /> : null}
          {row.overdue ? <Chip label="Late" tone="bad" /> : null}
          {row.waiting ? <View accessibilityLabel="Waiting for us" style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.green }} /> : null}
        </View>
        {sub ? <T kind="caption" numberOfLines={1}>{sub}</T> : null}
      </View>
    </Pressable>
  );
}

/** One customer to ask for a Google review. "Asked by" is what the server saved (never optimistic). */
function ReviewLine({ row }: { row: InboxReviewRow }) {
  const qc = useQueryClient();
  const access = useAccess();
  const [open, setOpen] = useState(false);
  const asked = useMutation({
    mutationFn: (via: 'call' | 'whatsapp') => gtmApi.reviewAsked(row.id, via),
    // A second ask drops the customer off the list, so the tab's red number moves too.
    onSettled: () => qc.invalidateQueries({ queryKey: SALES_INBOX_KEY }),
  });
  const last = asked.data?.lastAsk ?? row.lastAsk;
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: colors.line, paddingVertical: 10, gap: spacing.sm }}>
      <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={{ flexDirection: 'row', gap: spacing.md }}>
        <Avatar name={row.name || '#'} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <T kind="bodyBold" numberOfLines={1} style={{ flex: 1 }}>{row.name || row.phone}</T>
            <T kind="caption">{row.deliveredAt ? formatDay(istDate(new Date(row.deliveredAt))) : ''}</T>
          </View>
          <T kind="small" numberOfLines={1}>Delivered · {row.orderRef}</T>
          <T kind="caption" style={last ? { color: colors.warn } : undefined}>{last ? askedText(last, formatWhen) : 'Not asked yet'}</T>
        </View>
      </Pressable>
      {open ? (
        <View style={{ gap: spacing.sm, backgroundColor: colors.page, borderRadius: radius.md, padding: spacing.md }}>
          <T kind="small">Phone {row.phone} · Order {row.orderRef}{last ? ` · Last asked: ${askedText(last, formatWhen)} (${last.count} of 2)` : ''}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            <Button label="Call" icon="call-outline" variant="primary" onPress={() => {
              asked.mutate('call');
              void Linking.openURL(`tel:+91${row.phone}`);
            }} />
            {access.whatsappChats ? (
              <Button label="WhatsApp" icon="logo-whatsapp" onPress={() => {
                asked.mutate('whatsapp');
                router.push({ pathname: '/whatsapp-chat/[phone]', params: { phone: reviewChatPhone(row.phone) } });
              }} />
            ) : null}
            {access.googleReviews ? <Button label="Upload the review screenshot" icon="cloud-upload-outline" onPress={() => router.push({ pathname: '/google-reviews', params: { send: '1', name: row.name ?? '', phone: row.phone, order: row.orderRef } })} /> : null}
          </View>
          <ReviewWhatsApp orderId={row.id} />
          {asked.error ? <T kind="small" style={{ color: colors.bad }}>Could not save that you asked: {errorMessage(asked.error)} The call itself is fine.</T> : null}
          <T kind="caption">Anyone in sales can call. “Last asked” only tells the next person. The customer leaves this list once their review screenshot is uploaded, or after 2 asks.</T>
        </View>
      ) : null}
    </View>
  );
}

function Reviews({ focused }: { focused: boolean }) {
  const list = useInfiniteQuery({
    queryKey: [...SALES_INBOX_KEY, 'reviews'],
    queryFn: ({ pageParam }) => gtmApi.reviews(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || undefined,
    refetchInterval: focused ? 60_000 : false,
  });
  return (
    <PagedList
      query={list}
      what="Reviews"
      rowsOf={(p) => p.rows}
      empty={<Empty icon="star-outline" title="Every delivered customer has a review on file, or was asked twice." />}
      render={(rows) => <Card style={{ paddingVertical: 0 }}>{rows.map((r) => <ReviewLine key={r.key} row={r} />)}</Card>}
    />
  );
}

export default function SalesInbox() {
  const qc = useQueryClient();
  const focused = useScreenFocused(() => void qc.invalidateQueries({ queryKey: SALES_INBOX_KEY }));
  const metaOn = useAccess().metaLeads;
  const [picked, setTab] = useState<InboxTab>('all');
  const [view, setView] = useState<InboxView>('all');
  const [text, setText] = useState('');
  const search = useDebounced(text.trim(), 300);
  const pull = usePullRefresh(
    () => qc.invalidateQueries({ queryKey: SALES_INBOX_KEY }),
    () => qc.invalidateQueries({ queryKey: SALES_ACTIVITY_KEY }),
  );

  const counts = useQuery({ queryKey: [...SALES_INBOX_KEY, 'counts'], queryFn: () => gtmApi.inboxCounts(), refetchInterval: focused ? INBOX_REFRESH_MS : false });
  const shownTabs = inboxTabsFor(metaOn, counts.data?.tabs);
  // A tab the server or a switch has taken away falls back to All.
  const tab = shownTabs.some((t) => t.key === picked) ? picked : 'all';
  const reviews = tab === 'reviews';
  const list = useInfiniteQuery({
    queryKey: [...SALES_INBOX_KEY, 'list', tab, view, search],
    queryFn: ({ pageParam }) => gtmApi.inbox({ tab, view, q: search, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || undefined,
    refetchInterval: focused ? INBOX_REFRESH_MS : false,
    enabled: !reviews, // the Reviews tab has its own list
  });

  const cap = counts.data?.cap ?? 100;
  const tabs = inboxTabCountsFor(counts.data, metaOn);
  const overdue = counts.data?.overdue ?? {};
  const hint = shownTabs.find((t) => t.key === tab)?.hint;
  const first = list.data?.pages[0];

  return (
    <Screen {...pull}>
      <ChipRow>
        {shownTabs.map((t) => {
          const badge = badgeText(tabs[t.key], cap);
          const late = t.key === 'website' || t.key === 'meta' ? overdue[t.key] ?? 0 : 0;
          const label = `${t.label}${badge ? ` · ${badge}` : ''}${late ? ` · ${late} late` : ''}`;
          return <FilterChip key={t.key} label={label} on={t.key === tab} onPress={() => setTab(t.key)} />;
        })}
      </ChipRow>
      {hint ? <T kind="small">{hint}</T> : null}
      {!reviews ? (
        <>
          <Segmented value={view} onChange={setView} options={VIEWS} />
          <SearchBar value={text} onChange={setText} placeholder="Search name, phone, product or order ID" />
          {first?.searchSkipsCalls ? (
            <Card style={{ backgroundColor: colors.warnSoft }}><T kind="small" style={{ color: colors.warn }}>Calls can’t be searched yet. Open the Calls tab to see them.</T></Card>
          ) : null}
        </>
      ) : null}
      {/* key: a new tab / view / search is a new list (fresh paging), never the old one's pages. */}
      <View key={`${tab}:${view}:${search}`}>
        {reviews ? <Reviews focused={focused} /> : (
          <PagedList
            query={list}
            what="Sales inbox"
            rowsOf={(p) => inboxRowsFor(p.rows, metaOn)}
            empty={<Empty icon="chatbubbles-outline" title={list.hasNextPage ? 'Nothing here yet. Show more looks further back.' : search ? 'No lead matches that search.' : 'No leads here yet.'} />}
            render={(rows) => <Card style={{ paddingVertical: 0 }}>{rows.map((r) => <LeadLine key={r.key} row={r} />)}</Card>}
          />
        )}
      </View>
    </Screen>
  );
}
