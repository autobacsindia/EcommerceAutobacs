/**
 * The WhatsApp chat list (RV web WhatsAppChatsPage): the assistant's banner, a
 * search by name or number, All · My chats · Waiting for a reply · Resolved ·
 * Hidden (GTM head and admin), newest first with cursor paging. A chat opens on its own
 * screen (app/whatsapp-chat/[phone]) to read and reply.
 *
 * Shown by the WhatsApp chats screen and by Follow-ups → Waplify (RV web shows
 * the same page in both). `focused`: poll only while the screen is in front.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { gtmApi, type ChatRow } from '../api';
import { useAccess } from '../auth/session';
import { CHAT_LIST_POLL_MS, SUMMARY_POLL_MS, WA_LISTS_KEY, WA_SUMMARY_KEY } from './keys';
import { rowTime } from '../lib/salesInbox';
import { emptyText, modeBanner, previewText, waitingLabel, type ChatFilter } from '../lib/whatsapp';
import { colors, radius, spacing } from '../theme';
import { Card, T } from '../ui';
import { Empty, PagedList } from '../ui/kit';
import { Avatar, ChipRow, FilterChip, SearchBar } from '../ui/premium';
import { useDebounced } from '../ui/useDebounced';
import { Pressable } from '../ui/selectable';

function ChatLine({ c }: { c: ChatRow }) {
  const waiting = waitingLabel(c);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/whatsapp-chat/[phone]', params: { phone: c.phone } })}
      accessibilityRole="button"
      accessibilityLabel={`Chat with ${c.name || c.phone}`}
      style={({ pressed }) => ({ flexDirection: 'row', gap: spacing.md, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line, opacity: pressed ? 0.7 : 1 })}
    >
      <Avatar name={c.name || '#'} size={44} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <T kind="bodyBold" numberOfLines={1} style={{ flex: 1 }}>{c.name || c.phone}</T>
          <T kind="caption" style={waiting ? { color: colors.green } : undefined}>{rowTime(c.lastMessageAt)}</T>
        </View>
        <T kind="small" numberOfLines={1}>{previewText(c) || ' '}</T>
        <T kind="caption" numberOfLines={1}>{c.owner ? `Owner: ${c.owner.name}` : 'No owner yet'}</T>
        {waiting ? (
          <View style={{ alignSelf: 'flex-start', backgroundColor: colors.badSoft, borderRadius: radius.sm, paddingHorizontal: 8, paddingVertical: 2 }}>
            <T kind="caption" style={{ color: colors.bad }}>{waiting}</T>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

export function ChatInbox({ focused }: { focused: boolean }) {
  const access = useAccess();
  const [filter, setFilter] = useState<ChatFilter>('all');
  const [text, setText] = useState('');
  const search = useDebounced(text.trim(), 300);

  const summary = useQuery({ queryKey: WA_SUMMARY_KEY, queryFn: () => gtmApi.chatSummary(), refetchInterval: focused ? SUMMARY_POLL_MS : false });
  const list = useInfiniteQuery({
    queryKey: [...WA_LISTS_KEY, filter, search],
    queryFn: ({ pageParam }) => gtmApi.chats({ filter, q: search, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || undefined,
    refetchInterval: focused ? CHAT_LIST_POLL_MS : false,
  });

  const banner = modeBanner(summary.data);
  const waiting = summary.data?.needsHuman ?? 0;
  const filters: { key: ChatFilter; label: string; count?: number }[] = [
    { key: 'all', label: 'All chats' },
    { key: 'mine', label: 'My chats' },
    { key: 'needs_human', label: 'Waiting for a reply', count: waiting || undefined },
    { key: 'resolved', label: 'Resolved' },
    ...(access.whatsappHide ? [{ key: 'hidden' as const, label: 'Hidden' }] : []),
  ];

  return (
    <>
      <T kind="small">Customers’ WhatsApp chats. Read and reply here; use the Waplify app only for WhatsApp calls.</T>
      {banner ? (
        <Card style={{ backgroundColor: banner.live ? colors.greenSoft : colors.warnSoft }}>
          <T kind="small" style={{ color: banner.live ? colors.green : colors.warn }}>{banner.text}</T>
        </Card>
      ) : null}
      <SearchBar value={text} onChange={setText} placeholder="Search name or number" />
      <ChipRow>
        {filters.map((f) => <FilterChip key={f.key} label={f.label} count={f.count} on={f.key === filter} onPress={() => setFilter(f.key)} />)}
      </ChipRow>
      <View key={`${filter}:${search}`}>
        <PagedList
          query={list}
          what="WhatsApp chats"
          rowsOf={(p) => p.chats}
          empty={<Empty icon="chatbubbles-outline" title={emptyText(filter, search)} />}
          render={(rows) => <Card style={{ paddingVertical: 0 }}>{rows.map((c) => <ChatLine key={c.phone} c={c} />)}</Card>}
        />
      </View>
    </>
  );
}
