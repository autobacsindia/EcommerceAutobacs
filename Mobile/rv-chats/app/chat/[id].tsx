/**
 * One conversation. Live: new messages, edits, deletes and reactions arrive
 * through the stream (useChatLive) into the same cache this screen reads.
 * Opening it marks it read up to the newest message (for the web too).
 * A notification for a thread reply opens here with ?thread=<root>, which goes
 * straight on to that thread.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { api, errorMessage } from '../../src/api';
import type { Message } from '../../src/api/types';
import { useMe } from '../../src/auth/session';
import { channelIcon } from '../../src/chat/ChannelRow';
import { Composer } from '../../src/chat/Composer';
import { KeyboardSpacer } from '../../src/chat/KeyboardSpacer';
import { useChannel, useMarkRead, NO_MESSAGES, NO_PEOPLE, usePeople, useReact, useSend, useTimeline } from '../../src/chat/hooks';
import { MessageList } from '../../src/chat/MessageList';
import { draftKey } from '../../src/lib/drafts';
import { typingLine, useTyping } from '../../src/live/typing';
import { channelSubtitle } from '../../src/lib/channels';
import { setOpenChannel } from '../../src/state/keys';
import { colors, font, spacing } from '../../src/theme';
import { ErrorState, Loading } from '../../src/ui';
import { Avatar } from '../../src/ui/chat';

export default function ChatScreen() {
  const { id, thread } = useLocalSearchParams<{ id: string; thread?: string }>();
  const me = useMe();
  // The header title shares its row with the back arrow; keep it clear of it on narrow phones.
  const titleWidth = useWindowDimensions().width - 96;
  const channel = useChannel(id);
  const people = usePeople().data ?? NO_PEOPLE;
  const meAsPerson = useMemo(() => people.find((p) => p.id === me.userId) ?? null, [people, me.userId]);
  const timeline = useTimeline(id);
  const { send, retry } = useSend(id, meAsPerson);
  const react = useReact();
  const typing = useTyping(id, null);
  const [quote, setQuote] = useState<Message | null>(null);

  // While this chat is on screen its messages are read and its banners are quiet.
  useFocusEffect(
    useCallback(() => {
      setOpenChannel(id);
      return () => setOpenChannel(null);
    }, [id]),
  );

  // A thread notification: open the chat, then the thread on top of it.
  useEffect(() => {
    if (thread) router.push({ pathname: '/thread/[id]', params: { id: thread, channel: id } });
  }, [thread, id]);

  const messages = timeline.data?.messages ?? NO_MESSAGES;
  const newestSeq = useMemo(() => messages.reduce((n, m) => Math.max(n, m.pending ? 0 : m.seq), 0) || null, [messages]);
  useMarkRead(id, Math.max(newestSeq ?? 0, channel?.lastMessageSeq ?? 0) || null);

  const names = useMemo(() => people.map((p) => p.name), [people]);
  const groupChat = !channel || channel.kind === 'space' || !!channel.group;
  const openThread = useCallback((m: Message) => router.push({ pathname: '/thread/[id]', params: { id: m.id, channel: id } }), [id]);

  const title = channel?.name ?? '';
  const sub = typing.length ? typingLine(typing) : channel ? channelSubtitle(channel) : '';

  return (
    <View style={{ flex: 1, backgroundColor: colors.chatBg }}>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <Pressable
              onPress={() => router.push({ pathname: '/info/[id]', params: { id } })}
              style={[styles.titleRow, { maxWidth: titleWidth }]}
              accessibilityRole="button"
              accessibilityLabel={`${title}. Chat info`}
            >
              {channel ? <Avatar name={channel.name} url={channel.partner?.avatarUrl} icon={channelIcon(channel)} size={34} /> : null}
              <View style={{ flexShrink: 1 }}>
                <Text style={styles.title} numberOfLines={1}>{title}</Text>
                {sub ? <Text style={[styles.sub, typing.length ? { color: colors.green } : null]} numberOfLines={1}>{sub}</Text> : null}
              </View>
            </Pressable>
          ),
        }}
      />
      <View style={{ flex: 1 }}>
        {timeline.isPending ? (
          <Loading label="Loading messages…" />
        ) : timeline.isError && !timeline.data ? (
          <View style={{ padding: spacing.lg, flex: 1 }}>
            <ErrorState message={errorMessage(timeline.error)} onRetry={() => void timeline.refetch()} />
          </View>
        ) : (
          <MessageList
            messages={messages}
            meId={me.userId}
            names={names}
            groupChat={groupChat}
            onEndReached={() => void timeline.loadOlder()}
            onOpenThread={openThread}
            onReact={react}
            onRetry={retry}
            onQuote={setQuote}
            oneToOne={!!channel && channel.kind === 'dm' && !channel.group}
            header={
              messages.length === 0 ? (
                <Text style={styles.empty}>No messages yet. Say hello 👋</Text>
              ) : timeline.data?.nextBefore ? (
                <Text style={styles.empty}>Scroll up for older messages</Text>
              ) : null
            }
          />
        )}
      </View>
      <Composer
        key={id}
        draftKey={draftKey(me.userId, id)}
        people={people}
        meId={me.userId}
        onSend={send}
        onTyping={() => void api.typing(id).catch(() => {})}
        quote={quote}
        onClearQuote={() => setQuote(null)}
      />
      <KeyboardSpacer color={colors.chatBg} />
    </View>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontFamily: font.heading, fontSize: 16, color: colors.ink },
  sub: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
  empty: {
    alignSelf: 'center', textAlign: 'center', fontFamily: font.regular, fontSize: 12.5, color: colors.ink2, margin: spacing.lg,
    backgroundColor: colors.warnSoft, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6, overflow: 'hidden',
  },
});
