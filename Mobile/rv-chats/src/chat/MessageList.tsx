/**
 * A scrolling list of messages, newest at the bottom (an inverted FlatList, so
 * opening a chat lands on the latest message without a jump), with day
 * dividers and "load older" when scrolled to the top. Long-press actions
 * (reply in thread, react, star, pin, share, mark unread, edit, delete) live here so the chat and the thread
 * screens behave the same.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionSheetIOS, Alert, FlatList, Modal, Platform, Pressable, Share, StyleSheet, Text, TextInput, View,
  type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import Animated, { FadeIn, FadeOut, ZoomIn } from 'react-native-reanimated';
import { keys, type Timeline } from '../state/keys';
import { api, errorMessage } from '../api';
import type { Message } from '../api/types';
import { canEditMessage, editSavable, isEditable, reminderChoices, senderName } from '../lib/format';
import { remindAbout } from '../push/push';
import { buildRows, rowIndexOf } from '../lib/rows';
import { canAskSeen, seenSummary } from '../lib/quote';
import { useLayout } from '../ui/layout';
import { colors, font, radius, spacing } from '../theme';
import { Button } from '../ui';
import { MessageBubble } from './MessageBubble';
import { MessageActions, type MessageAction } from './MessageActions';
import { pressHaptic, successHaptic } from './haptics';
import { canSaveToGallery, saveToGallery } from './openFile';
import { copyText } from './clipboard';
import { SwipeToReply } from './SwipeToReply';
import { useFeature } from '../featureFlags';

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
  onEndReached,
  onOpenThread,
  onReact,
  onRetry,
  onDiscard,
  onQuote,
  oneToOne = false,
  header,
  unreadAfterSeq,
  loadOlderUntil,
  othersReadSeq,
  focusMessageId,
  focusSeq,
}: {
  messages: Message[];
  meId: string;
  names: string[];
  groupChat: boolean;
  onEndReached?: () => void;
  onOpenThread?: (m: Message) => void;
  onReact: (m: Message, emoji: string, on: boolean) => void;
  onRetry?: (m: Message) => void;
  onDiscard?: (m: Message) => void;
  /** Reply to a message (swipe right, or long-press → Reply): quote it in the box below. */
  onQuote?: (m: Message) => void;
  /** A direct message with one other person ("Seen" rather than "Seen by 1 of 1"). */
  oneToOne?: boolean;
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
}) {
  // Feature switch "Starred" (Developer head): no Star in the menu while it is off.
  const starredOn = useFeature('starred');
  const rows = useMemo(() => buildRows(messages, groupChat, { unreadAfterSeq, meId }), [messages, groupChat, unreadAfterSeq, meId]);
  const { bubbleMax, tablet, columnWidth } = useLayout();
  const [editing, setEditing] = useState<Message | null>(null);
  const list = useRef<FlatList<(typeof rows)[number]>>(null);
  const [scrolledUp, setScrolledUp] = useState(false);
  // Inverted list: offset 0 is the newest message. Only re-render when the button flips.
  // While scrolled up, count what arrived since (the jump button's little badge).
  const [newestAtScroll, setNewestAtScroll] = useState(0);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const up = e.nativeEvent.contentOffset.y > SHOW_JUMP_AFTER;
    if (up !== scrolledUp) {
      if (up) setNewestAtScroll(messages.reduce((n, m) => Math.max(n, m.pending ? 0 : m.seq), 0));
      setScrolledUp(up);
    }
  };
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
  if (focusMessageId && focused !== focusMessageId) {
    setFocused(focusMessageId);
    if (rowIndexOf(rows, focusMessageId) >= 0) setHighlightId(focusMessageId);
    // Only wait for it when it can be fetched (by its seq); otherwise the list
    // would jump to it later, whenever the person happened to scroll that far.
    else if (focusSeq) setJumpTarget(focusMessageId);
  }
  // Not loaded yet: fetch older pages back to it (bounded in loadOlderUntil).
  useEffect(() => {
    if (focused && focusSeq && loadOlderUntil && rowIndexOf(rows, focused) < 0) {
      void loadOlderUntil(focusSeq).catch(() => setJumpTarget(null));
    }
    // Once per target, not on every new message.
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
    if (onOpenThread && !m.threadRoot && m.kind === 'user') {
      items.push({ key: 'thread', label: 'Reply in thread', icon: 'chatbubbles-outline', run: () => onOpenThread(m) });
    }
    if (m.kind === 'user' && !m.deleted && !m.pending && m.text) {
      items.push({ key: 'copy', label: 'Copy', icon: 'copy-outline', run: () => void copyText(m.text) });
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
    if (!m.deleted && !m.pending && (m.text || m.attachments.length || m.poll)) {
      items.push({ key: 'forward', label: 'Forward', icon: 'arrow-redo-outline', run: () => router.push({ pathname: '/forward', params: { msg: m.id } }) });
    }
    if (canAskSeen(m, meId)) items.push({ key: 'seen', label: 'Seen by', icon: 'eye-outline', run: () => showSeen(m) });
    if (m.kind === 'user' && !m.deleted && !m.pending) {
      if (starredOn) items.push({ key: 'star', label: m.starred ? 'Unstar' : 'Star', icon: m.starred ? 'star' : 'star-outline', run: () => star(m, !m.starred) });
      items.push({ key: 'pin', label: m.pinned ? 'Unpin' : 'Pin for everyone', icon: m.pinned ? 'pin' : 'pin-outline', run: () => pin(m, !m.pinned) });
      items.push({ key: 'remind', label: 'Remind me', icon: 'alarm-outline', run: () => askReminder(m) });
      if (!mine && !m.threadRoot) items.push({ key: 'unread', label: 'Mark unread from here', icon: 'mail-unread-outline', run: () => markUnread(m) });
    }
    if (canEditMessage(m, meId)) items.push({ key: 'edit', label: m.text ? 'Edit' : 'Add a caption', icon: 'create-outline', run: () => setEditing(m) });
    if (mine && isEditable(m)) items.push({ key: 'delete', label: 'Delete', icon: 'trash-outline', destructive: true, run: () => confirmDelete(m) });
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
            Alert.alert(ok ? 'Reminder set' : 'Could not set a reminder', ok ? `${c.label}, this phone will remind you.` : 'Allow notifications for RV Chats in your phone settings, then try again.'),
          );
        },
      })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);

  const qc = useQueryClient();
  const star = (m: Message, on: boolean) => {
    // Stars are private, so no live event comes back: update this phone's copy
    // only after the server confirmed, then refresh the Starred list.
    api.star(m.id, on)
      .then(() => {
        const flip = (x: Message) => (x.id === m.id ? { ...x, starred: on } : x);
        qc.setQueryData<Timeline>(keys.timeline(m.channelId), (t) => (t ? { ...t, messages: t.messages.map(flip) } : t));
        if (m.threadRoot) {
          qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(m.threadRoot), (t) => (t ? { ...t, replies: t.replies.map(flip) } : t));
        }
        void qc.invalidateQueries({ queryKey: keys.starred });
      })
      .catch((e) => Alert.alert(on ? 'Not starred' : 'Not unstarred', errorMessage(e)));
  };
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

  // Asked on demand (no live list): one small read, answered from read positions.
  const showSeen = (m: Message) =>
    void api.seenBy(m.id)
      .then((s) => {
        const { title, body } = seenSummary(s, oneToOne);
        Alert.alert(title, body);
      })
      .catch((e) => Alert.alert('Could not check who has seen it', errorMessage(e)));


  const confirmDelete = (m: Message) =>
    Alert.alert('Delete this message?', 'It is removed for everyone in this chat, on the phone and the website.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void api.remove(m.id).catch((e) => Alert.alert('Not deleted', errorMessage(e))) },
    ]);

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
            <SwipeToReply enabled={!!onQuote && replyable(item.m)} onReply={() => onQuote?.(item.m)}>
              <MessageBubble
                m={item.m}
                mine={item.m.sender?.id === meId}
                showName={item.showName}
                first={item.first}
                maxWidth={bubbleMax}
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
              />
            </SwipeToReply>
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
        onScrollToIndexFailed={(info) => {
          // Rows have varied heights: get near it, then try once more when it has been measured.
          list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
          setTimeout(() => list.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.5 }), 120);
        }}
        scrollEventThrottle={100}
      />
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
    </>
  );
}

export type MenuItem = { label: string; run: () => void; destructive?: boolean };

/**
 * A list of choices: the native action sheet on iPhone, a bottom sheet on
 * Android. Use this rather than Alert for more than two choices — an Android
 * alert shows three buttons at most and silently drops the rest.
 */
export function showMenu(items: MenuItem[]) {
  if (Platform.OS === 'ios') {
    const labels = [...items.map((i) => i.label), 'Cancel'];
    const destructiveButtonIndex = items.findIndex((i) => i.destructive);
    ActionSheetIOS.showActionSheetWithOptions(
      { options: labels, cancelButtonIndex: labels.length - 1, ...(destructiveButtonIndex >= 0 ? { destructiveButtonIndex } : {}) },
      (i) => items[i]?.run(),
    );
    return;
  }
  // Android alerts take three buttons at most: show the list as a small menu instead.
  if (menuHandler) menuHandler(items);
  else Alert.alert('', undefined, items.slice(0, 3).map((i) => ({ text: i.label, onPress: i.run })));
}

/** The Android/web menu is a modal rendered by <ActionMenuHost/> (mounted once in the root layout). */
let menuHandler: ((items: MenuItem[]) => void) | null = null;

export function ActionMenuHost() {
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const { bottom } = useSafeAreaInsets();
  useEffect(() => {
    menuHandler = setItems;
    return () => {
      menuHandler = null;
    };
  }, []);
  return (
    <Modal visible={!!items} transparent animationType="fade" onRequestClose={() => setItems(null)} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={styles.backdrop} onPress={() => setItems(null)} accessibilityLabel="Close menu">
        <View style={[styles.menu, { paddingBottom: bottom + spacing.md }]}>
          <View style={styles.grabber} />
          {(items ?? []).map((i, n) => (
            <Pressable
              key={`${n}-${i.label}`}
              onPress={() => {
                setItems(null);
                i.run();
              }}
              style={({ pressed }) => [styles.menuItem, pressed && { backgroundColor: colors.page }]}
              accessibilityRole="menuitem"
            >
              <Text style={[styles.menuText, i.destructive && { color: colors.bad }]}>{i.label}</Text>
            </Pressable>
          ))}
        </View>
      </Pressable>
    </Modal>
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
  menu: { backgroundColor: colors.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: spacing.sm },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: spacing.sm },
  menuItem: { paddingHorizontal: spacing.xl, paddingVertical: 14 },
  menuText: { fontFamily: font.medium, fontSize: 16, color: colors.ink },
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
