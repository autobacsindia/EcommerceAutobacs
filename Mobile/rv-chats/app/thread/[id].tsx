/**
 * A thread: the message it started from, then every reply, with its own
 * composer. Replies sent here are the same thread replies the web shows.
 */
import { useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { api, errorMessage } from '../../src/api';
import { useMe } from '../../src/auth/session';
import { Composer } from '../../src/chat/Composer';
import { draftKey } from '../../src/lib/drafts';
import { mentionableTeams } from '../../src/lib/mentions';
import { KeyboardSpacer } from '../../src/chat/KeyboardSpacer';
import { NO_PEOPLE, useChannel, usePeople, useReact, useSend, useThread } from '../../src/chat/hooks';
import { MessageBubble } from '../../src/chat/MessageBubble';
import { MessageList } from '../../src/chat/MessageList';
import { typingLine, useTyping } from '../../src/live/typing';
import { setOpenView } from '../../src/state/keys';
import { colors, font, spacing, useWallpaper } from '../../src/theme';
import { ErrorState, Loading, T } from '../../src/ui';
import { Text } from '../../src/ui/selectable';

export default function ThreadScreen() {
  const { id, channel } = useLocalSearchParams<{ id: string; channel: string }>();
  const me = useMe();
  const wallpaper = useWallpaper();
  const people = usePeople().data ?? NO_PEOPLE;
  const meAsPerson = useMemo(() => people.find((p) => p.id === me.userId) ?? null, [people, me.userId]);
  const q = useThread(id);
  const channelId = q.data?.root.channelId ?? channel;
  const chat = useChannel(channelId);
  const readOnly = chat?.canPost === false;
  const { send, retry, discard } = useSend(channelId, meAsPerson, id);
  const react = useReact(me.userId);
  const typing = useTyping(channelId, id);
  const names = useMemo(() => people.map((p) => p.name), [people]);

  useFocusEffect(
    useCallback(() => {
      // Only this thread's replies are being read — not the rest of the chat.
      if (channelId) setOpenView({ channelId, view: 'thread', threadRoot: id });
      return () => setOpenView(null);
    }, [channelId, id]),
  );

  if (q.isPending) return <Loading label="Loading thread…" />;
  if (q.isError || !q.data) {
    return (
      <View style={{ flex: 1, padding: spacing.lg, backgroundColor: colors.bg }}>
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      </View>
    );
  }
  const { root, replies } = q.data;
  // The server's count covers a very long thread whose oldest replies are not all loaded.
  const replyTotal = Math.max(replies.filter((m) => !m.pending).length, root.replyCount ?? 0);

  return (
    <View style={{ flex: 1, backgroundColor: wallpaper }}>
      <View style={{ flex: 1 }}>
        <MessageList
          messages={replies}
          meId={me.userId}
          names={names}
          groupChat
          runsGroup={!!chat?.canRunGroup}
          onReact={react}
          onRetry={retry}
          onDiscard={discard}
          header={
            <View style={styles.root}>
              <MessageBubble m={root} mine={root.sender?.id === me.userId} showName names={names} meId={me.userId} onLongPress={() => {}} onReact={react} />
              <Text style={styles.count}>
                {replyTotal ? `${replyTotal} ${replyTotal === 1 ? 'reply' : 'replies'}` : 'No replies yet'}
              </Text>
            </View>
          }
        />
      </View>
      {typing.length ? <Text style={styles.typing}>{typingLine(typing)}</Text> : null}
      {readOnly ? <T kind="small" style={{ textAlign: 'center', padding: 14, backgroundColor: colors.surface }}>Only group admins can send messages here.</T> : (
      <Composer
        key={`${id}:${channelId ?? ''}`}
        draftKey={draftKey(me.userId, channelId, id)}
        people={people}
        // Whole teams as in the chat, but no @all in a thread: the website has none there either.
        teams={mentionableTeams(chat)}
        meId={me.userId}
        placeholder="Reply in thread"
        onSend={send}
        onTyping={() => void api.typing(channelId, id).catch(() => {})}
      />
      )}
      <KeyboardSpacer color={wallpaper} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { borderBottomWidth: 1, borderBottomColor: colors.line, paddingTop: spacing.sm, paddingBottom: spacing.sm, marginBottom: spacing.sm, backgroundColor: colors.bg },
  count: { fontFamily: font.bold, fontSize: 12.5, color: colors.muted, paddingHorizontal: spacing.lg, paddingTop: 6 },
  typing: { fontFamily: font.medium, fontSize: 12.5, color: colors.greenText, paddingHorizontal: spacing.lg, paddingVertical: 4 },
});
