/**
 * A scrolling list of messages, newest at the bottom (an inverted FlatList, so
 * opening a chat lands on the latest message without a jump), with day
 * dividers and "load older" when scrolled to the top. Long-press actions
 * (reply in thread, react, star, pin, share, mark unread, edit, delete) live here so the chat and the thread
 * screens behave the same.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  FlatList,
  Modal,
  Share,
  StyleSheet,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type FlatListProps,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import Animated, { FadeIn, FadeOut, ZoomIn } from 'react-native-reanimated';
import { keys, type Timeline } from '../state/keys';
import { api, errorMessage } from '../api';
import type { Attachment, Message, Person } from '../api/types';
import { canEditMessage, dayLabel, editSavable, isOrderUpdate, reminderChoices, senderName } from '../lib/format';
import { remindAbout } from '../push/push';
import { buildRows, rowIndexOf, type Row } from '../lib/rows';
import { photosOf } from '../lib/media';
import { mentionsAhead, mentionsMe } from '../lib/mentions';
import { canAskSeen } from '../lib/quote';
import { canDeleteAll, canForward, canPick, copyLines, MAX_PICKED, personTap, privateReplyText } from '../lib/select';
import { copyableText } from '../lib/richText';
import { draftKey, getDraft, loadDrafts, placeDraft } from '../lib/drafts';
import { useLayout } from '../ui/layout';
import { colors, font, radius, spacing } from '../theme';
import { Button } from '../ui';
import { FloatingDate, type FloatingDateHandle } from './FloatingDate';
import { NO_PEOPLE, useHide, usePeople } from './hooks';
import { GUTTER, MessageBubble } from './MessageBubble';
import { MessageActions, type MessageAction } from './MessageActions';
import { pressHaptic, selectionHaptic, successHaptic } from './haptics';
import { canSaveToGallery, saveToGallery } from './openFile';
import { copyText } from './clipboard';
import { PersonSheet } from './PersonSheet';
import { openPhotos } from './PhotoViewer';
import { SeenSheet } from './SeenSheet';
import { TaskSheet } from './TaskSheet';
import { canMakeTask } from '../lib/makeTask';
import { SwipeToReply } from './SwipeToReply';
import { useFeature } from '../featureFlags';
import { Pressable, Text } from '../ui/selectable';

export { QUICK_REACTIONS } from './MessageActions';

/** How far up (in points) the reader must scroll before the "jump to latest" button shows. */
const SHOW_JUMP_AFTER = 400;

/** Which messages can be replied to (swipe or menu): real, sent, top-level messages. */
const replyable = (m: Message) => !m.threadRoot && m.kind === 'user' && !m.deleted && !m.pending;

export function MessageList({
  messages,
  meId,
  names,
  groupChat,
  runsGroup = false,
  onEndReached,
  onOpenThread,
  onReact,
  onRetry,
  onDiscard,
  onQuote,
  header,
  unreadAfterSeq,
  loadOlderUntil,
  othersReadSeq,
  focusMessageId,
  focusSeq,
  focusKey,
}: {
  messages: Message[];
  meId: string;
  names: string[];
  groupChat: boolean;
  /** I run this group: I may delete anyone's message in it for everyone. */
  runsGroup?: boolean;
  onEndReached?: () => void;
  onOpenThread?: (m: Message) => void;
  onReact: (m: Message, emoji: string, on: boolean) => void;
  onRetry?: (m: Message) => void;
  onDiscard?: (m: Message) => void;
  /** Reply to a message (swipe right, or long-press → Reply): quote it in the box below. */
  onQuote?: (m: Message) => void;
  header?: React.ReactElement | null;
  /** Messages after this seq were unread when the chat opened — shows the "N unread messages" divider. */
  unreadAfterSeq?: number | null;
  /** Load older pages until this seq is loaded (tap a quote whose original is far up). */
  loadOlderUntil?: (seq: number) => Promise<void>;
  /** Direct messages: everyone else has read up to here — the ✓✓ on my messages. */
  othersReadSeq?: number | null;
  /** Scroll to and tint this message once it is loaded (a notification tap, a search result). */
  focusMessageId?: string | null;
  /** Its seq, when known: older pages are loaded back to it (bounded, like a quote jump). */
  focusSeq?: number | null;
  /** Changes with every tap, so opening the same search result again jumps again. */
  focusKey?: string | null;
}) {
  // Feature switch "Starred" (Developer head): no Star in the menu while it is off.
  const starredOn = useFeature('starred');
  const tasksOn = useFeature('tasks');
  const [taskFor, setTaskFor] = useState<Message | null>(null);
  const people = usePeople().data ?? NO_PEOPLE;
  const myTeam = useMemo(() => people.find((p) => p.id === meId)?.team ?? null, [people, meId]);
  const rows = useMemo(() => buildRows(messages, groupChat, { unreadAfterSeq, meId }), [messages, groupChat, unreadAfterSeq, meId]);
  const { bubbleMax, tablet, columnWidth } = useLayout();
  const [editing, setEditing] = useState<Message | null>(null);
  const list = useRef<FlatList<(typeof rows)[number]>>(null);
  const [scrolledUp, setScrolledUp] = useState(false);
  // Inverted list: offset 0 is the newest message. Only re-render when the button flips.
  // While scrolled up, count what arrived since (the jump button's little badge).
  const [newestAtScroll, setNewestAtScroll] = useState(0);
  const date = useRef<FloatingDateHandle>(null);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (e.nativeEvent.contentOffset.y > 40) date.current?.scrolled();
    const up = e.nativeEvent.contentOffset.y > SHOW_JUMP_AFTER;
    if (up !== scrolledUp) {
      if (up) setNewestAtScroll(messages.reduce((n, m) => Math.max(n, m.pending ? 0 : m.seq), 0));
      setScrolledUp(up);
    }
  };
  // The oldest row on screen (the list is upside down: highest index = top) names the floating day.
  const [seenIds, setSeenIds] = useState<ReadonlySet<string>>(() => new Set());
  const onViewable = useCallback<Viewable>(({ viewableItems }) => {
    let top: (typeof viewableItems)[number] | null = null;
    for (const v of viewableItems) if (v.isViewable && (v.index ?? -1) > (top?.index ?? -1)) top = v;
    // A mention that has been on screen needs no "@" button any more.
    const mentions = viewableItems.flatMap((v) => (v.item.kind === 'msg' && mentionsMe(v.item.m, meId, myTeam) ? [v.item.m.id] : []));
    if (mentions.length) setSeenIds((cur) => (mentions.every((id) => cur.has(id)) ? cur : new Set([...cur, ...mentions])));
    // The day's own divider at the top already says it.
    date.current?.day(top?.item.kind === 'msg' ? dayLabel(top.item.m.createdAt) : null);
  }, [meId, myTeam]);
  const arrivedSince = scrolledUp
    ? messages.filter((m) => !m.pending && m.seq > newestAtScroll && m.sender?.id !== meId).length
    : 0;

  // Tap a quote → scroll to the original and tint it for a moment.
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [jumpTarget, setJumpTarget] = useState<string | null>(null);
  const jumpNow = (id: string): boolean => {
    if (rowIndexOf(rows, id) < 0) return false;
    setHighlightId(id);
    return true;
  };
  // The original was not loaded yet: once older pages bring it in, jump (decided while rendering).
  if (jumpTarget && rowIndexOf(rows, jumpTarget) >= 0) {
    setHighlightId(jumpTarget);
    setJumpTarget(null);
  }
  // A notification named a message: tint it once it is in the list (it usually
  // is — a new message is the newest one).
  const [focused, setFocused] = useState<string | null>(null);
  const focusTap = focusMessageId ? `${focusMessageId}:${focusKey ?? ''}` : null;
  if (focusMessageId && focused !== focusTap) {
    setFocused(focusTap);
    if (rowIndexOf(rows, focusMessageId) >= 0) setHighlightId(focusMessageId);
    // Only wait for it when it can be fetched (by its seq); otherwise the list
    // would jump to it later, whenever the person happened to scroll that far.
    else if (focusSeq) setJumpTarget(focusMessageId);
  }
  // Not loaded yet: fetch older pages back to it (bounded in loadOlderUntil).
  useEffect(() => {
    if (focused && focusMessageId && focusSeq && loadOlderUntil && rowIndexOf(rows, focusMessageId) < 0) {
      void loadOlderUntil(focusSeq).catch(() => setJumpTarget(null));
    }
    // Once per tap, not on every new message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused]);
  // Scroll to the tinted message, then let the tint fade.
  useEffect(() => {
    if (!highlightId) return;
    const index = rows.findIndex((r) => r.kind === 'msg' && r.m.id === highlightId);
    if (index >= 0) list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
    const t = setTimeout(() => setHighlightId(null), 1600);
    return () => clearTimeout(t);
    // Only when a new target is chosen — not on every new message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightId]);
  const openQuote = (q: NonNullable<Message['quote']>) => {
    if (jumpNow(q.id)) return;
    if (!loadOlderUntil) return;
    setJumpTarget(q.id);
    void loadOlderUntil(q.seq)
      .then(() => {
        // Still not there after the bounded search: say so instead of jumping nowhere.
        setTimeout(() => {
          setJumpTarget((t) => {
            if (t === q.id) Alert.alert('Original message', 'That message is too far back to show here. Search for it from the Search tab.');
            return null;
          });
        }, 400);
      })
      .catch(() => setJumpTarget(null));
  };

  // The "@" button: messages that mention me and were unread when the chat opened, oldest first.
  const ahead = useMemo(() => mentionsAhead(messages, meId, myTeam, unreadAfterSeq ?? null, seenIds), [messages, meId, myTeam, unreadAfterSeq, seenIds]);
  const nextMention = () => {
    const m = ahead[0];
    if (!m) return;
    setSeenIds((cur) => new Set(cur).add(m.id));
    jumpNow(m.id);
  };

  const [person, setPerson] = useState<Person | null>(null);
  // A tap on someone's photo or name goes straight to my chat with them (the
  // server opens it, or starts it the first time); a long-press shows their card.
  const [opening, setOpening] = useState(false);
  const openChatWith = (p: Person) => {
    const what = personTap(p.id, meId, people);
    if (what === 'me' || opening) return;
    if (what === 'left') {
      Alert.alert(p.name, 'No longer on the team — you can’t message them.');
      return;
    }
    setOpening(true);
    api.openDm([p.id])
      .then(async (c) => {
        await qc.invalidateQueries({ queryKey: keys.channels });
        router.push({ pathname: '/chat/[id]', params: { id: c.id } });
      })
      .catch((e) => Alert.alert('Could not open the chat', errorMessage(e)))
      .finally(() => setOpening(false));
  };
  const [seenFor, setSeenFor] = useState<Message | null>(null);
  const showPhoto = (m: Message, a: Attachment) => {
    const photos = photosOf(messages);
    const at = photos.findIndex((p) => p.messageId === m.id && p.url === a.url);
    if (at >= 0) openPhotos(photos, at);
    else openPhotos(photosOf([m]), 0);
  };

  // Several messages at once (WhatsApp: hold one, "Select", tap more).
  const [picked, setPicked] = useState<string[] | null>(null);
  const chosen = useMemo(() => (picked ? messages.filter((m) => picked.includes(m.id) && canPick(m)) : []), [messages, picked]);
  const togglePick = (m: Message) => {
    selectionHaptic();
    setPicked((cur) => {
      if (!cur) return cur;
      if (cur.includes(m.id)) {
        const rest = cur.filter((x) => x !== m.id);
        return rest.length ? rest : null;
      }
      return cur.length >= MAX_PICKED ? cur : [...cur, m.id];
    });
  };
  const picking = !!picked;
  // Android's back button leaves selecting first, not the chat.
  useEffect(() => {
    if (!picking) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setPicked(null);
      return true;
    });
    return () => sub.remove();
  }, [picking]);
  /**
   * Delete, as on WhatsApp: "for me" always, "for everyone" while every chosen
   * message is mine and still inside the server's time limit, or I run the group.
   */
  const hide = useHide();
  const askDelete = (list: Message[]) => {
    const forAll = canDeleteAll(list, meId, runsGroup);
    const run = (how: () => Promise<unknown>) => {
      setPicked(null);
      void how();
    };
    const removeAll = () =>
      Promise.allSettled(list.map((m) => api.remove(m.id))).then((results) => {
        const failed = results.filter((x): x is PromiseRejectedResult => x.status === 'rejected');
        if (failed.length) Alert.alert(failed.length === list.length ? 'Not deleted' : `${failed.length} not deleted`, errorMessage(failed[0].reason));
      });
    Alert.alert(
      list.length === 1 ? 'Delete this message?' : `Delete ${list.length} messages?`,
      forAll ? '“For everyone” removes it from everybody’s chat. “For me” removes it from yours only.' : 'It goes from your chat only. Others still see it.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete for me', style: 'destructive', onPress: () => run(() => hide(list)) },
        ...(forAll ? [{ text: 'Delete for everyone', style: 'destructive' as const, onPress: () => run(removeAll) }] : []),
      ],
    );
  };

  // "Reply privately": opens the one-to-one chat with the group message quoted in the typing box.
  const replyPrivately = (m: Message) => {
    const to = m.sender;
    if (!to) return;
    Promise.all([api.openDm([to.id]), loadDrafts()])
      .then(async ([c]) => {
        const key = draftKey(meId, c.id);
        const had = getDraft(key);
        placeDraft(key, { ...had, text: privateReplyText(m, had?.text ?? ''), files: had?.files ?? [], mentions: had?.mentions ?? [] });
        await qc.invalidateQueries({ queryKey: keys.channels });
        router.push({ pathname: '/chat/[id]', params: { id: c.id } });
      })
      .catch((e) => Alert.alert('Could not open the chat', errorMessage(e)));
  };

  // Long-press: the reaction bar + actions card (MessageActions).
  const [selected, setSelected] = useState<Message | null>(null);
  const actions = (m: Message) => {
    pressHaptic();
    setSelected(m);
  };
  const actionsFor = (m: Message): MessageAction[] => {
    const mine = m.sender?.id === meId;
    const items: MessageAction[] = [];
    if (onQuote && replyable(m)) items.push({ key: 'reply', label: 'Reply', icon: 'arrow-undo-outline', run: () => onQuote(m) });
    const update = isOrderUpdate(m) && !m.deleted && !m.pending;
    if (onOpenThread && !m.threadRoot && (m.kind === 'user' || update)) {
      items.push({ key: 'thread', label: 'Reply in thread', icon: 'chatbubbles-outline', run: () => onOpenThread(m) });
    }
    if (groupChat && !mine && canPick(m) && m.sender) {
      items.push({ key: 'private', label: 'Reply privately', icon: 'lock-closed-outline', run: () => replyPrivately(m) });
    }
    if (canPick(m)) items.push({ key: 'select', label: 'Select', icon: 'checkmark-circle-outline', run: () => setPicked([m.id]) });
    if (m.kind === 'user' && !m.deleted && !m.pending && copyableText(m.text)) {
      items.push({ key: 'copy', label: 'Copy', icon: 'copy-outline', run: () => void copyText(copyableText(m.text)) });
      items.push({ key: 'share', label: 'Share', icon: 'share-outline', run: () => void Share.share({ message: m.text }).catch(() => {}) });
    }
    const media = m.deleted || m.pending ? [] : m.attachments.filter((a) => canSaveToGallery(a.mime));
    if (media.length) {
      items.push({
        key: 'save',
        label: media.length > 1 ? `Save ${media.length} to phone` : 'Save to phone',
        icon: 'download-outline',
        run: () => void saveAll(media),
      });
    }
    if (canForward(m)) {
      items.push({ key: 'forward', label: 'Forward', icon: 'arrow-redo-outline', run: () => router.push({ pathname: '/forward', params: { msg: m.id } }) });
    }
    if (canAskSeen(m, meId)) items.push({ key: 'seen', label: 'Message info', icon: 'eye-outline', run: () => setSeenFor(m) });
    if ((m.kind === 'user' || update) && !m.deleted && !m.pending) {
      if (starredOn) items.push({ key: 'star', label: m.starred ? 'Unstar' : 'Star', icon: m.starred ? 'star' : 'star-outline', run: () => star(m, !m.starred) });
      items.push({ key: 'pin', label: m.pinned ? 'Unpin' : 'Pin for everyone', icon: m.pinned ? 'pin' : 'pin-outline', run: () => pin(m, !m.pinned) });
      if (!update) items.push({ key: 'remind', label: 'Remind me', icon: 'alarm-outline', run: () => askReminder(m) });
      if (tasksOn && canMakeTask(m)) items.push({ key: 'task', label: 'Make a task', icon: 'checkbox-outline', run: () => setTaskFor(m) });
      if (!mine && !m.threadRoot) items.push({ key: 'unread', label: 'Mark unread from here', icon: 'mail-unread-outline', run: () => markUnread(m) });
    }
    if (canEditMessage(m, meId)) items.push({ key: 'edit', label: m.text ? 'Edit' : 'Add a caption', icon: 'create-outline', run: () => setEditing(m) });
    if (!m.pending) items.push({ key: 'delete', label: 'Delete', icon: 'trash-outline', destructive: true, run: () => askDelete([m]) });
    return items;
  };

  const saveAll = async (media: Message['attachments']) => {
    try {
      for (const a of media) {
        const problem = await saveToGallery(a);
        if (problem) {
          Alert.alert('Not saved', problem);
          return;
        }
      }
      successHaptic();
      Alert.alert('Saved', media.length > 1 ? `${media.length} saved to your phone’s gallery.` : 'Saved to your phone’s gallery.');
    } catch (e) {
      Alert.alert('Not saved', errorMessage(e));
    }
  };

  const askReminder = (m: Message) =>
    Alert.alert('Remind me about this message', undefined, [
      ...reminderChoices(new Date()).map((c) => ({
        text: c.label,
        onPress: () => {
          void remindAbout(m, c.at, senderName(m)).then((ok) =>
            Alert.alert(ok ? 'Reminder set' : 'Could not set a reminder', ok ? `${c.label}, this phone will remind you.` : 'Allow notifications for RV Chat in your phone settings, then try again.'),
          );
        },
      })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);

  const qc = useQueryClient();
  const star = (m: Message, on: boolean) =>
    // Stars are private, so no live event comes back: update this phone's copy
    // only after the server confirmed, then refresh the Starred list.
    void api.star(m.id, on)
      .then(() => {
        const flip = (x: Message) => (x.id === m.id ? { ...x, starred: on } : x);
        qc.setQueryData<Timeline>(keys.timeline(m.channelId), (t) => (t ? { ...t, messages: t.messages.map(flip) } : t));
        if (m.threadRoot) {
          qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(m.threadRoot), (t) => (t ? { ...t, replies: t.replies.map(flip) } : t));
        }
        void qc.invalidateQueries({ queryKey: keys.starred });
      })
      .catch((e) => Alert.alert(on ? 'Not starred' : 'Not unstarred', errorMessage(e)));
  // Pins reach every phone (this one included) through the live stream.
  const pin = (m: Message, on: boolean) =>
    void api.pin(m.id, on)
      .then(() => qc.invalidateQueries({ queryKey: keys.pins(m.channelId) }))
      .catch((e) => Alert.alert(on ? 'Not pinned' : 'Not unpinned', errorMessage(e)));
  const markUnread = (m: Message) =>
    void api.markUnread(m.id)
      .then(() => {
        void qc.invalidateQueries({ queryKey: keys.channels });
        // Leave the chat, as on WhatsApp: staying would mark it read again.
        if (router.canGoBack()) router.back();
      })
      .catch((e) => Alert.alert('Not marked unread', errorMessage(e)));

  return (
    <>
      <FlatList
        ref={list}
        inverted
        data={rows}
        keyExtractor={(r) => (r.kind !== 'msg' ? r.key : r.m.clientId ? `c-${r.m.clientId}` : r.m.id)}
        renderItem={({ item }) =>
          item.kind === 'day' ? (
            <View style={styles.dayWrap}>
              <Text style={styles.day}>{item.label}</Text>
            </View>
          ) : item.kind === 'unread' ? (
            <View style={styles.unreadWrap} accessibilityRole="header">
              <Text style={styles.unread}>{item.count === 1 ? '1 unread message' : `${item.count} unread messages`}</Text>
            </View>
          ) : (
            <View>
            <SwipeToReply enabled={!picked && !!onQuote && replyable(item.m)} onReply={() => onQuote?.(item.m)}>
              <MessageBubble
                m={item.m}
                mine={item.m.sender?.id === meId}
                showName={item.showName}
                first={item.first}
                maxWidth={groupChat && item.m.sender?.id !== meId ? bubbleMax - GUTTER : bubbleMax}
                names={names}
                meId={meId}
                onLongPress={actions}
                onOpenThread={onOpenThread}
                onReact={onReact}
                onRetry={onRetry}
                onDiscard={onDiscard}
                onOpenQuote={openQuote}
                highlight={highlightId === item.m.id}
                othersReadSeq={othersReadSeq}
                onPerson={groupChat ? openChatWith : undefined}
                onPersonCard={groupChat ? setPerson : undefined}
                onPhoto={showPhoto}
              />
            </SwipeToReply>
            {/* While selecting, the whole row is one tick box: photos, links and polls under it stay still. */}
            {picked && canPick(item.m) ? (
              <Pressable
                onPress={() => togglePick(item.m)}
                style={[StyleSheet.absoluteFill, styles.pickRow, picked.includes(item.m.id) && { backgroundColor: colors.jumpTint }]}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: picked.includes(item.m.id) }}
                accessibilityLabel={`${senderName(item.m)}: ${item.m.text || 'file'}`}
              >
                <View style={[styles.tick, item.m.sender?.id === meId ? { left: 12 } : { right: 12 }, picked.includes(item.m.id) && styles.tickOn]}>
                  {picked.includes(item.m.id) ? <Ionicons name="checkmark" size={16} color={colors.white} /> : null}
                </View>
              </Pressable>
            ) : null}
            </View>
          )
        }
        onEndReached={onEndReached}
        onEndReachedThreshold={0.4}
        ListFooterComponent={header ?? undefined}
        contentContainerStyle={[{ paddingVertical: spacing.sm }, tablet ? { width: columnWidth, alignSelf: 'center' } : null]}
        initialNumToRender={18}
        maxToRenderPerBatch={12}
        windowSize={11}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={onScroll}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={VIEWABLE}
        onScrollToIndexFailed={(info) => {
          // Rows have varied heights: get near it, then try once more when it has been measured.
          list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
          setTimeout(() => list.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.5 }), 120);
        }}
        scrollEventThrottle={100}
      />
      <FloatingDate ref={date} />
      {picked ? (
        <View style={styles.pickBar} accessibilityRole="toolbar">
          <BarButton icon="close" label="Stop selecting" onPress={() => setPicked(null)} />
          <Text style={styles.pickCount}>{chosen.length}{chosen.length >= MAX_PICKED ? ` (most at once)` : ''}</Text>
          {chosen.some((m) => m.text) ? (
            <BarButton icon="copy-outline" label="Copy" onPress={() => { void copyText(copyLines(chosen)); setPicked(null); }} />
          ) : null}
          {starredOn ? (
            <BarButton
              icon={chosen.every((m) => m.starred) ? 'star' : 'star-outline'}
              label={chosen.every((m) => m.starred) ? 'Unstar' : 'Star'}
              onPress={() => {
                const on = !chosen.every((m) => m.starred);
                chosen.filter((m) => !!m.starred !== on).forEach((m) => star(m, on));
                setPicked(null);
              }}
            />
          ) : null}
          {chosen.length ? <BarButton icon="trash-outline" label="Delete" tint={colors.bad} onPress={() => askDelete(chosen)} /> : null}
          {chosen.length && chosen.every(canForward) ? (
            <BarButton
              icon="arrow-redo-outline"
              label="Forward"
              onPress={() => {
                router.push({ pathname: '/forward', params: { msg: chosen.map((m) => m.id).join(',') } });
                setPicked(null);
              }}
            />
          ) : null}
        </View>
      ) : null}
      {ahead.length ? (
        <Animated.View entering={ZoomIn.duration(160)} exiting={FadeOut.duration(120)} style={[styles.jump, scrolledUp && { bottom: spacing.md + 52 }]}>
          <Pressable
            onPress={nextMention}
            style={styles.jumpBtn}
            accessibilityRole="button"
            accessibilityLabel={`You were mentioned ${ahead.length === 1 ? 'once' : `${ahead.length} times`}. Go to it`}
            hitSlop={4}
          >
            <Ionicons name="at" size={22} color={colors.greenText} />
          </Pressable>
          {ahead.length > 1 ? (
            <View style={styles.jumpBadge} pointerEvents="none"><Text style={styles.jumpBadgeText}>{ahead.length}</Text></View>
          ) : null}
        </Animated.View>
      ) : null}
      {scrolledUp ? (
        <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)} style={styles.jump}>
          <Pressable
            onPress={() => list.current?.scrollToOffset({ offset: 0, animated: true })}
            style={styles.jumpBtn}
            accessibilityRole="button"
            accessibilityLabel={arrivedSince ? `${arrivedSince} new. Jump to the latest message` : 'Jump to the latest message'}
            hitSlop={6}
          >
            <Ionicons name="chevron-down" size={22} color={colors.ink2} />
          </Pressable>
          {arrivedSince ? (
            <Animated.View entering={ZoomIn.duration(160)} style={styles.jumpBadge} pointerEvents="none">
              <Text style={styles.jumpBadgeText}>{arrivedSince > 99 ? '99+' : arrivedSince}</Text>
            </Animated.View>
          ) : null}
        </Animated.View>
      ) : null}
      <EditModal message={editing} onClose={() => setEditing(null)} />
      <MessageActions
        message={selected}
        meId={meId}
        actions={selected ? actionsFor(selected) : []}
        onReact={onReact}
        onClose={() => setSelected(null)}
      />
      {seenFor ? <SeenSheet m={seenFor} onClose={() => setSeenFor(null)} /> : null}
      {taskFor ? <TaskSheet m={taskFor} meId={meId} onClose={() => setTaskFor(null)} /> : null}
      {person ? <PersonSheet person={person} meId={meId} onClose={() => setPerson(null)} /> : null}
    </>
  );
}

type Viewable = NonNullable<FlatListProps<Row>['onViewableItemsChanged']>;
/** A row counts as on screen when half of it shows (stable object: FlatList refuses a changing one). */
const VIEWABLE = { itemVisiblePercentThreshold: 50 };

function BarButton({ icon, label, onPress, tint = colors.ink }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; tint?: string }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.barBtn, pressed && { backgroundColor: colors.greenSoft }]} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}>
      <Ionicons name={icon} size={22} color={tint} />
    </Pressable>
  );
}

function EditModal({ message, onClose }: { message: Message | null; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [shownFor, setShownFor] = useState<string | null>(null);
  const { bottom } = useSafeAreaInsets();
  if (message && shownFor !== message.id) {
    setShownFor(message.id);
    setText(message.text);
  }
  // Closed: forget it, so opening the same message again starts from its real text, not abandoned typing.
  if (!message && shownFor !== null) setShownFor(null);
  const save = async () => {
    if (!message || !editSavable(text, message)) return;
    setBusy(true);
    try {
      await api.edit(message.id, text.trim());
      onClose();
    } catch (e) {
      Alert.alert('Not saved', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal visible={!!message} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
        <View style={[styles.edit, { paddingBottom: bottom + spacing.lg }]}>
          <Text style={styles.editTitle}>{message?.text ? 'Edit message' : 'Add a caption'}</Text>
          <TextInput value={text} onChangeText={setText} multiline autoFocus style={styles.editInput} accessibilityLabel="Message text" />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" onPress={onClose} style={{ flex: 1 }} />
            <Button label="Save" variant="primary" loading={busy} disabled={!message || !editSavable(text, message)} onPress={() => void save()} style={{ flex: 1 }} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  dayWrap: { alignItems: 'center', marginVertical: 8 },
  day: {
    fontFamily: font.medium, fontSize: 12, color: colors.ink2, backgroundColor: colors.chip,
    borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, overflow: 'hidden',
  },
  backdrop: { flex: 1, backgroundColor: colors.backdrop, justifyContent: 'flex-end' },
  pickRow: { justifyContent: 'center' },
  tick: {
    position: 'absolute', width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.muted, backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center',
  },
  tickOn: { backgroundColor: colors.green, borderColor: colors.green },
  pickBar: {
    position: 'absolute', top: 0, left: 0, right: 0, height: 52, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.sm,
    backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, elevation: 3,
  },
  pickCount: { flex: 1, fontFamily: font.bold, fontSize: 17, color: colors.ink, paddingLeft: 4 },
  barBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  edit: { backgroundColor: colors.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: spacing.lg, gap: spacing.md },
  jump: { position: 'absolute', right: spacing.md, bottom: spacing.md },
  jumpBtn: {
    width: 42, height: 42, borderRadius: 21, backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center', elevation: 3,
    shadowColor: colors.shadow, shadowOpacity: 0.15, shadowRadius: 4, shadowOffset: { width: 0, height: 1 },
  },
  jumpBadge: {
    position: 'absolute', top: -6, right: -4, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5,
    backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center',
  },
  jumpBadgeText: { color: colors.white, fontFamily: font.bold, fontSize: 11 },
  unreadWrap: { alignItems: 'center', marginVertical: 8, backgroundColor: colors.chip, paddingVertical: 4 },
  unread: {
    fontFamily: font.bold, fontSize: 12.5, color: colors.greenText, backgroundColor: colors.surface,
    borderRadius: 999, paddingHorizontal: 12, paddingVertical: 3, overflow: 'hidden',
  },
  editTitle: { fontFamily: font.heading, fontSize: 16, color: colors.ink },
  editInput: {
    minHeight: 90, maxHeight: 220, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 12,
    fontFamily: font.regular, fontSize: 15.5, color: colors.ink, textAlignVertical: 'top',
  },
});
