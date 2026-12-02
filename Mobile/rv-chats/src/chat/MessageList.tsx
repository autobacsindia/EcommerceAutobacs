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
import { keys, type Timeline } from '../state/keys';
import { api, errorMessage } from '../api';
import type { Message } from '../api/types';
import { isEditable } from '../lib/format';
import { buildRows } from '../lib/rows';
import { canAskSeen, seenSummary } from '../lib/quote';
import { colors, font, radius, spacing } from '../theme';
import { Button } from '../ui';
import { MessageBubble } from './MessageBubble';

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🙏', '✅', '👀'];

/** How far up (in points) the reader must scroll before the "jump to latest" button shows. */
const SHOW_JUMP_AFTER = 400;

export function MessageList({
  messages,
  meId,
  names,
  groupChat,
  onEndReached,
  onOpenThread,
  onReact,
  onRetry,
  onQuote,
  oneToOne = false,
  header,
}: {
  messages: Message[];
  meId: string;
  names: string[];
  groupChat: boolean;
  onEndReached?: () => void;
  onOpenThread?: (m: Message) => void;
  onReact: (m: Message, emoji: string, on: boolean) => void;
  onRetry?: (m: Message) => void;
  /** Long-press → Reply: quote this message in the box below. */
  onQuote?: (m: Message) => void;
  /** A direct message with one other person ("Seen" rather than "Seen by 1 of 1"). */
  oneToOne?: boolean;
  header?: React.ReactElement | null;
}) {
  const rows = useMemo(() => buildRows(messages, groupChat), [messages, groupChat]);
  const [editing, setEditing] = useState<Message | null>(null);
  const list = useRef<FlatList<(typeof rows)[number]>>(null);
  const [scrolledUp, setScrolledUp] = useState(false);
  // Inverted list: offset 0 is the newest message. Only re-render when the button flips.
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const up = e.nativeEvent.contentOffset.y > SHOW_JUMP_AFTER;
    if (up !== scrolledUp) setScrolledUp(up);
  };

  const actions = (m: Message) => {
    const mine = m.sender?.id === meId;
    const items: { label: string; run: () => void; destructive?: boolean }[] = [];
    if (onQuote && !m.threadRoot && m.kind === 'user' && !m.deleted && !m.pending) items.push({ label: 'Reply', run: () => onQuote(m) });
    if (onOpenThread && !m.threadRoot && m.kind === 'user') items.push({ label: 'Reply in thread', run: () => onOpenThread(m) });
    if (canAskSeen(m, meId)) items.push({ label: 'Seen by', run: () => showSeen(m) });
    items.push({ label: 'React', run: () => reactSheet(m) });
    if (m.kind === 'user' && !m.deleted && !m.pending) {
      items.push({ label: m.starred ? 'Unstar' : 'Star', run: () => star(m, !m.starred) });
      items.push({ label: m.pinned ? 'Unpin' : 'Pin for everyone', run: () => pin(m, !m.pinned) });
      if (m.text) items.push({ label: 'Share / copy text', run: () => void Share.share({ message: m.text }).catch(() => {}) });
      if (!mine && !m.threadRoot) items.push({ label: 'Mark unread from here', run: () => markUnread(m) });
    }
    if (mine && isEditable(m) && m.text) items.push({ label: 'Edit', run: () => setEditing(m) });
    if (mine && isEditable(m)) items.push({ label: 'Delete', destructive: true, run: () => confirmDelete(m) });
    showMenu(items);
  };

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

  const reactSheet = (m: Message) =>
    showMenu(QUICK_REACTIONS.map((e) => {
      const on = m.reactions.some((r) => r.emoji === e && r.userIds.includes(meId));
      return { label: on ? `${e}  (remove)` : e, run: () => onReact(m, e, !on) };
    }));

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
        keyExtractor={(r) => (r.kind === 'day' ? r.key : r.m.clientId ? `c-${r.m.clientId}` : r.m.id)}
        renderItem={({ item }) =>
          item.kind === 'day' ? (
            <View style={styles.dayWrap}>
              <Text style={styles.day}>{item.label}</Text>
            </View>
          ) : (
            <MessageBubble
              m={item.m}
              mine={item.m.sender?.id === meId}
              showName={item.showName}
              names={names}
              meId={meId}
              onLongPress={actions}
              onOpenThread={onOpenThread}
              onReact={onReact}
              onRetry={onRetry}
            />
          )
        }
        onEndReached={onEndReached}
        onEndReachedThreshold={0.4}
        ListFooterComponent={header ?? undefined}
        contentContainerStyle={{ paddingVertical: spacing.sm }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={onScroll}
        scrollEventThrottle={100}
      />
      {scrolledUp ? (
        <Pressable
          onPress={() => list.current?.scrollToOffset({ offset: 0, animated: true })}
          style={styles.jump}
          accessibilityRole="button"
          accessibilityLabel="Jump to the latest message"
          hitSlop={6}
        >
          <Ionicons name="chevron-down" size={22} color={colors.ink2} />
        </Pressable>
      ) : null}
      <EditModal message={editing} onClose={() => setEditing(null)} />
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
  const save = async () => {
    if (!message || !text.trim()) return;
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
          <Text style={styles.editTitle}>Edit message</Text>
          <TextInput value={text} onChangeText={setText} multiline autoFocus style={styles.editInput} accessibilityLabel="Message text" />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" onPress={onClose} style={{ flex: 1 }} />
            <Button label="Save" variant="primary" loading={busy} disabled={!text.trim()} onPress={() => void save()} style={{ flex: 1 }} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  dayWrap: { alignItems: 'center', marginVertical: 8 },
  day: {
    fontFamily: font.medium, fontSize: 12, color: colors.ink2, backgroundColor: colors.white,
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 3, overflow: 'hidden',
  },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,17,17,0.35)', justifyContent: 'flex-end' },
  menu: { backgroundColor: colors.white, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: spacing.sm },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: spacing.sm },
  menuItem: { paddingHorizontal: spacing.xl, paddingVertical: 14 },
  menuText: { fontFamily: font.medium, fontSize: 16, color: colors.ink },
  edit: { backgroundColor: colors.white, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: spacing.lg, gap: spacing.md },
  jump: {
    position: 'absolute', right: spacing.md, bottom: spacing.md, width: 40, height: 40, borderRadius: 20, backgroundColor: colors.white,
    alignItems: 'center', justifyContent: 'center', elevation: 3,
    shadowColor: colors.ink, shadowOpacity: 0.15, shadowRadius: 4, shadowOffset: { width: 0, height: 1 },
  },
  editTitle: { fontFamily: font.heading, fontSize: 16, color: colors.ink },
  editInput: {
    minHeight: 90, maxHeight: 220, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 12,
    fontFamily: font.regular, fontSize: 15.5, color: colors.ink, textAlignVertical: 'top',
  },
});
