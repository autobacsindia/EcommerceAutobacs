/**
 * One conversation. Live: new messages, edits, deletes and reactions arrive
 * through the stream (useChatLive) into the same cache this screen reads.
 * Opening it marks it read up to the newest message (for the web too).
 * A notification for a thread reply opens here with ?thread=<root>, which goes
 * straight on to that thread.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { api, errorMessage } from '../../src/api';
import type { Channel, Message } from '../../src/api/types';
import { useMe } from '../../src/auth/session';
import { channelIcon } from '../../src/chat/ChannelRow';
import { Composer } from '../../src/chat/Composer';
import { KeyboardSpacer } from '../../src/chat/KeyboardSpacer';
import { MeetSheet, openMeet } from '../../src/chat/MeetSheet';
import { PinnedStrip } from '../../src/chat/PinnedStrip';
import { useChannel, useCreatePoll, useMarkRead, NO_MESSAGES, NO_PEOPLE, usePeople, useReact, useMute, useSend, useTimeline } from '../../src/chat/hooks';
import { PollSheet } from '../../src/chat/Poll';
import { MessageList } from '../../src/chat/MessageList';
import { chatUnread, isOrderUpdate, lastSeenShort, updatesUnread } from '../../src/lib/format';
import { callMessage, usesMeet } from '../../src/lib/meet';
import { mayMentionAll, mentionableTeams } from '../../src/lib/mentions';
import { isMuted } from '../../src/lib/mute';
import { jumpParams } from '../../src/lib/openView';
import { draftKey } from '../../src/lib/drafts';
import { typingLine, useTyping } from '../../src/live/typing';
import { channelPhoto, channelSubtitle, dmPartnerId } from '../../src/lib/channels';
import { useLastSeen, useOnline } from '../../src/chat/presence';
import { setOpenView } from '../../src/state/keys';
import { clearChatNotifications } from '../../src/push/push';
import { colors, font, spacing, useWallpaper } from '../../src/theme';
import { ErrorState } from '../../src/ui';
import { showMenu } from '../../src/ui/menu';
import { MessagesSkeleton } from '../../src/ui/Skeleton';
import { Avatar } from '../../src/ui/chat';
import { useCalls } from '../../src/calls/CallProvider';
import { useFeature } from '../../src/featureFlags';
import { Pressable, Text } from '../../src/ui/selectable';

export default function ChatScreen() {
  // msg: show this message (a notification, a search result); at: its seq, to load back to it.
  // view=updates: this space's automatic order updates only (the Order updates tab); otherwise the chat without them.
  // jump: new on every tap of a search result, so the same one can be opened twice.
  const { id, thread, msg, at, view, jump } = useLocalSearchParams<{ id: string; thread?: string; msg?: string; at?: string; view?: string; jump?: string }>();
  const updatesView = view === 'updates';
  const me = useMe();
  // The header title shares its row with the back arrow; keep it clear of it on narrow phones.
  const windowWidth = useWindowDimensions().width;
  const calls = useCalls();
  const channel = useChannel(id);
  const people = usePeople().data ?? NO_PEOPLE;
  const meAsPerson = useMemo(() => people.find((p) => p.id === me.userId) ?? null, [people, me.userId]);
  const timeline = useTimeline(id);
  const { send, retry, discard } = useSend(id, meAsPerson);
  const react = useReact(me.userId);
  const mute = useMute();
  const createPoll = useCreatePoll(id);
  const [pollOpen, setPollOpen] = useState(false);
  const [meetOpen, setMeetOpen] = useState(false);
  const typing = useTyping(id, null);
  const [quote, setQuote] = useState<Message | null>(null);
  const online = useOnline();
  const lastSeen = useLastSeen();
  // Where "N unread messages" goes: what was read when this chat opened (captured once —
  // opening marks it read, and the divider must not then vanish under the reader).
  const [unreadAfterSeq, setUnreadAfterSeq] = useState<number | null | undefined>(undefined);
  if (unreadAfterSeq === undefined && channel) {
    setUnreadAfterSeq(
      updatesView
        ? updatesUnread(channel) > 0 ? channel.lastReadUpdatesSeq ?? channel.lastReadSeq : null
        : chatUnread(channel) > 0 ? channel.lastReadSeq : null,
    );
  }

  // While this chat is on screen its messages are read and its banners are quiet.
  // A call filling the screen hides the chat just as another screen would.
  const callOnTop = !!calls && !calls.state.minimised && !['idle', 'ended', 'rejoin'].includes(calls.state.phase);
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setOpenView({ channelId: id, view: updatesView ? 'updates' : 'chat' });
      setFocused(true);
      // Reading it: its notifications leave the shade (WhatsApp does the same).
      void clearChatNotifications(id);
      return () => {
        setOpenView(null);
        setFocused(false);
      };
    }, [id, updatesView]),
  );
  // The app itself must be in front too (a message arriving behind the lock screen is not read).
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setAppActive(s === 'active'));
    return () => sub.remove();
  }, []);

  // A thread notification: open the chat, then the thread on top of it.
  useEffect(() => {
    if (thread) router.push({ pathname: '/thread/[id]', params: { id: thread, channel: id } });
    // jump: the same thread chosen again opens it again.
  }, [thread, id, jump]);

  const loaded = timeline.data?.messages ?? NO_MESSAGES;
  // One loaded timeline, two views of it (like the website): the chat, or its order updates.
  const messages = useMemo(() => loaded.filter((m) => isOrderUpdate(m) === updatesView), [loaded, updatesView]);
  const newestSeq = useMemo(() => loaded.reduce((n, m) => Math.max(n, m.pending ? 0 : m.seq), 0) || null, [loaded]);
  useMarkRead(id, Math.max(newestSeq ?? 0, channel?.lastMessageSeq ?? 0) || null, focused && appActive && !callOnTop, updatesView ? 'updates' : 'chat');

  const names = useMemo(() => people.map((p) => p.name), [people]);
  const groupChat = !channel || channel.kind === 'space' || !!channel.group;
  const openThread = useCallback((m: Message) => router.push({ pathname: '/thread/[id]', params: { id: m.id, channel: id } }), [id]);

  const title = channel ? (updatesView ? `${channel.name} · Order updates` : channel.name) : '';
  const partner = channel ? dmPartnerId(channel) : null;
  // Calls are one-to-one only (same as the website): a phone and a camera in a 1-to-1 chat's header.
  // Feature switch "Calls" (Developer head): no call buttons while it is off. Incoming calls still ring.
  const callsOn = useFeature('calls');
  const canCall = callsOn && (!!partner && !!calls && !updatesView);
  // Groups and spaces call in Google Meet: the chat carries the link (same as the website).
  const canPost = channel?.canPost !== false;
  const canMeet = !!channel && !updatesView && usesMeet(channel) && (canPost || !!channel.meetUrl);
  const shareCall = (text: string) => send({ text, mentions: [], files: [] });
  const meetCall = () => {
    const saved = channel?.meetUrl;
    if (!saved) return setMeetOpen(true);
    // Who may not write here cannot announce a call; they can still join the saved one.
    if (!canPost) return openMeet(saved);
    showMenu([
      {
        label: 'Start a call and tell this chat',
        run: () => {
          shareCall(callMessage(saved));
          openMeet(saved);
        },
      },
      ...(channel?.canSetMeet ? [{ label: 'Change the call link', run: () => setMeetOpen(true) }] : []),
    ]);
  };
  // A pinned message: here, in its thread, or in this space's other view.
  const jumpToPin = (m: Message) => {
    const to = jumpParams(m, id);
    if (to.thread) openThread({ ...m, id: to.thread });
    else if ((to.view === 'updates') === updatesView) router.setParams({ msg: to.msg, at: to.at, jump: to.jump, thread: undefined });
    else router.push({ pathname: '/chat/[id]', params: to });
  };
  const titleWidth = windowWidth - (canCall ? 226 : canMeet ? 179 : 132);
  const wallpaper = useWallpaper();
  const menu = () => {
    if (!channel) return;
    showMenu([
      { label: 'Search', run: () => router.push({ pathname: '/search-chat/[id]', params: { id } }) },
      { label: 'Media, links and docs', run: () => router.push({ pathname: '/media/[id]', params: { id } }) },
      { label: isMuted(channel) ? 'Unmute notifications' : 'Mute notifications', run: () => mute(channel) },
      { label: 'Wallpaper', run: () => router.push('/settings') },
      { label: 'Chat info', run: () => router.push({ pathname: '/info/[id]', params: { id } }) },
    ]);
  };
  const sub = typing.length
    ? typingLine(typing)
    : partner && online.has(partner)
      ? 'online'
      : (partner && lastSeenShort(lastSeen[partner])) || (channel ? channelSubtitle(channel) : '');

  return (
    <View style={{ flex: 1, backgroundColor: wallpaper }}>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <Pressable
              onPress={() => router.push({ pathname: '/info/[id]', params: { id } })}
              style={[styles.titleRow, { maxWidth: titleWidth }]}
              accessibilityRole="button"
              accessibilityLabel={`${title}. Chat info`}
            >
              {channel ? <Avatar name={channel.name} url={channelPhoto(channel)} icon={channelIcon(channel)} size={34} /> : null}
              <View style={{ flexShrink: 1 }}>
                <Text style={styles.title} numberOfLines={1}>{title}</Text>
                {sub ? (
                  <Text style={[styles.sub, typing.length || sub === 'online' ? { color: colors.greenText } : null]} numberOfLines={1}>
                    {sub}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ),
          headerRight: () => (
                <View style={styles.callBtns}>
                  {(canCall ? (['video', 'audio'] as const) : []).map((m) => (
                    <Pressable
                      key={m}
                      onPress={() => void calls?.start(id, m)}
                      disabled={calls?.busy}
                      hitSlop={6}
                      style={({ pressed }) => [styles.callBtn, pressed && { backgroundColor: colors.greenSoft }, calls?.busy && { opacity: 0.4 }]}
                      accessibilityRole="button"
                      accessibilityLabel={`${m === 'video' ? 'Video' : 'Voice'} call ${title}`}
                      accessibilityHint={calls?.busy ? 'You are already in a call' : undefined}
                    >
                      <Ionicons name={m === 'video' ? 'videocam-outline' : 'call-outline'} size={m === 'video' ? 24 : 21} color={colors.ink} />
                    </Pressable>
                  ))}
                  {canMeet ? (
                    <Pressable
                      onPress={meetCall}
                      hitSlop={6}
                      style={({ pressed }) => [styles.callBtn, pressed && { backgroundColor: colors.greenSoft }]}
                      accessibilityRole="button"
                      accessibilityLabel="Start a call (Google Meet)"
                    >
                      <Ionicons name="call-outline" size={21} color={colors.ink} />
                    </Pressable>
                  ) : null}
                  <Pressable onPress={menu} hitSlop={6} style={({ pressed }) => [styles.callBtn, pressed && { backgroundColor: colors.greenSoft }]} accessibilityRole="button" accessibilityLabel="More">
                    <Ionicons name="ellipsis-vertical" size={20} color={colors.ink} />
                  </Pressable>
                </View>
          ),
        }}
      />
      <PinnedStrip key={`pins-${id}`} channelId={id} onJump={jumpToPin} />
      <View style={{ flex: 1 }}>
        {timeline.isPending ? (
          <MessagesSkeleton />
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
            runsGroup={!!channel?.canRunGroup}
            // Offline: the next scroll to the top tries again.
            onEndReached={() => void timeline.loadOlder().catch(() => {})}
            onOpenThread={openThread}
            onReact={react}
            onRetry={retry}
            onDiscard={discard}
            onQuote={setQuote}
            unreadAfterSeq={unreadAfterSeq ?? null}
            loadOlderUntil={timeline.loadOlderUntil}
            othersReadSeq={channel?.kind === 'dm' ? channel.othersReadSeq ?? null : null}
            focusMessageId={msg ?? null}
            focusKey={jump ?? null}
            focusSeq={at && /^\d+$/.test(at) ? Number(at) : null}
            header={
              timeline.data?.nextBefore ? (
                <Text style={styles.empty}>Scroll up for older messages</Text>
              ) : channel ? (
                // The very top of the conversation: who this is with, instead of a blank wall.
                <ChatIntro channel={channel} online={!!partner && online.has(partner)} empty={messages.length === 0} />
              ) : null
            }
          />
        )}
      </View>
      {updatesView ? (
        <View style={styles.updatesNote}>
          <Text style={styles.updatesNoteText}>Automatic order updates. Tap one to reply in its thread.</Text>
        </View>
      ) : channel?.canPost === false ? (
        <View style={styles.updatesNote}>
          <Text style={styles.updatesNoteText}>Only group admins can send messages here.</Text>
        </View>
      ) : (
      <Composer
        key={id}
        draftKey={draftKey(me.userId, id)}
        people={people}
        teams={mentionableTeams(channel)}
        canMentionAll={mayMentionAll(channel, meAsPerson)}
        meId={me.userId}
        onSend={send}
        onTyping={() => void api.typing(id).catch(() => {})}
        quote={quote}
        onClearQuote={() => setQuote(null)}
        onCreatePoll={() => setPollOpen(true)}
        // Until the messages are here a send would have nowhere to show (and be lost if it failed).
        ready={!!timeline.data}
      />
      )}
      {pollOpen ? <PollSheet onCreate={createPoll} onClose={() => setPollOpen(false)} /> : null}
      {meetOpen && channel ? <MeetSheet channel={channel} onShare={shareCall} onClose={() => setMeetOpen(false)} /> : null}
      <KeyboardSpacer color={wallpaper} />
    </View>
  );
}

function ChatIntro({ channel, online, empty }: { channel: Channel; online: boolean; empty: boolean }) {
  const oneToOne = channel.kind === 'dm' && !channel.group;
  const who = oneToOne
    ? [channel.partner?.teamLabel, channel.partner?.isHead ? 'Head' : null].filter(Boolean).join(' · ')
    : channelSubtitle(channel);
  return (
    <View style={styles.intro}>
      <Avatar name={channel.name} url={channelPhoto(channel)} icon={channelIcon(channel)} size={72} />
      <Text style={styles.introName}>{channel.name}</Text>
      {who ? <Text style={styles.introSub}>{who}{online ? ' · online' : ''}</Text> : null}
      {oneToOne && channel.partner?.status?.text ? <Text style={styles.introStatus}>“{channel.partner.status.text}”</Text> : null}
      <Text style={styles.introNote}>
        {empty ? 'No messages yet. Say hello 👋' : 'This is the start of the conversation.'} Messages here are the same on the RV web panel.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  updatesNote: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  updatesNoteText: { fontFamily: font.regular, fontSize: 13, color: colors.muted, textAlign: 'center' },
  callBtns: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  callBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  intro: {
    alignSelf: 'center', alignItems: 'center', gap: 4, marginHorizontal: spacing.xl, marginTop: spacing.xl, marginBottom: spacing.md,
    paddingVertical: spacing.lg, paddingHorizontal: spacing.xl, borderRadius: 18, backgroundColor: colors.chip, maxWidth: 340,
  },
  introName: { fontFamily: font.heading, fontSize: 17, color: colors.ink, marginTop: 6, textAlign: 'center' },
  introSub: { fontFamily: font.medium, fontSize: 13, color: colors.muted, textAlign: 'center' },
  introStatus: { fontFamily: font.regular, fontSize: 13, color: colors.ink2, fontStyle: 'italic', textAlign: 'center' },
  introNote: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted, textAlign: 'center', marginTop: 6, lineHeight: 18 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontFamily: font.heading, fontSize: 16, color: colors.ink },
  sub: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
  empty: {
    alignSelf: 'center', textAlign: 'center', fontFamily: font.regular, fontSize: 12.5, color: colors.ink2, margin: spacing.lg,
    backgroundColor: colors.warnSoft, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6, overflow: 'hidden',
  },
});
