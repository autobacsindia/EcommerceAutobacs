/**
 * One message, WhatsApp-style: mine on the right in soft green, others on the
 * left in white with the sender's name (in groups). System posts ("Autobacs
 * update") are a centred card. Long-press opens the actions (ChatActions).
 */
import { memo } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Message } from '../api/types';
import { avatarColor, clock, senderName } from '../lib/format';
import { fileIcon, prettySize } from '../lib/files';
import { RichText } from './RichText';
import { colors, font, radius, spacing } from '../theme';
import { ChatImage } from '../ui/chat';
import { openChatFile } from './openFile';

type Props = {
  m: Message;
  mine: boolean;
  showName: boolean;
  names: string[];
  meId: string;
  onLongPress: (m: Message) => void;
  onOpenThread?: (m: Message) => void;
  onReact: (m: Message, emoji: string, on: boolean) => void;
  onRetry?: (m: Message) => void;
};

function Bubble({ m, mine, showName, names, meId, onLongPress, onOpenThread, onReact, onRetry }: Props) {
  if (m.kind === 'system') {
    return (
      <View style={styles.systemWrap}>
        <View style={styles.system}>
          <Text style={styles.systemTitle}>Autobacs update</Text>
          <Text style={styles.text}>{m.text}</Text>
          <Text style={styles.time}>{clock(m.createdAt)}</Text>
        </View>
      </View>
    );
  }
  const images = m.attachments.filter((a) => a.kind === 'image');
  const others = m.attachments.filter((a) => a.kind !== 'image');
  return (
    <View style={[styles.row, mine ? styles.right : styles.left]}>
      <Pressable
        onLongPress={() => onLongPress(m)}
        delayLongPress={300}
        disabled={m.deleted || !!m.pending}
        accessibilityHint="Long-press for reply, react, edit or delete"
        style={[styles.bubble, mine ? styles.mine : styles.theirs, m.pending === 'failed' && styles.failed]}
      >
        {showName && !mine ? <Text style={[styles.name, { color: avatarColor(senderName(m)) }]}>{senderName(m)}</Text> : null}
        {m.forwarded ? (
          <Text style={styles.meta}>
            <Ionicons name="arrow-redo-outline" size={11} /> Forwarded
          </Text>
        ) : null}
        {m.quote ? (
          <View style={styles.quote}>
            <Text style={styles.quoteBy}>{m.quote.by}</Text>
            <Text style={styles.small} numberOfLines={2}>{m.quote.deleted ? 'Message deleted' : m.quote.preview}</Text>
          </View>
        ) : null}
        {m.deleted ? (
          <Text style={[styles.text, styles.deleted]}>
            <Ionicons name="ban-outline" size={13} /> This message was deleted
          </Text>
        ) : (
          <>
            {images.map((a) => (
              <ChatImage key={a.url} url={a.url} style={{ marginBottom: 4 }} onPress={() => void openChatFile(a).catch(() => {})} />
            ))}
            {others.map((a) => (
              <Pressable
                key={a.url}
                onPress={() => void openChatFile(a).catch(() => {})}
                style={styles.file}
                accessibilityRole="button"
                accessibilityLabel={`Open ${a.name}`}
              >
                <Ionicons name={fileIcon(a.mime)} size={22} color={colors.green} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.fileName} numberOfLines={1}>{a.name}</Text>
                  <Text style={styles.small}>{prettySize(a.size)}</Text>
                </View>
                <Ionicons name="download-outline" size={18} color={colors.muted} />
              </Pressable>
            ))}
            {m.text ? (
              <RichText text={m.text} names={names} style={styles.text} />
            ) : null}
            {m.preview ? <LinkCard preview={m.preview} /> : null}
          </>
        )}
        <View style={styles.footer}>
          {m.starred ? <Ionicons name="star" size={11} color={colors.muted} accessibilityLabel="Starred" /> : null}
          {m.pinned ? <Ionicons name="pin" size={11} color={colors.muted} /> : null}
          {m.edited && !m.deleted ? <Text style={styles.time}>edited</Text> : null}
          <Text style={styles.time}>{m.pending === 'sending' ? 'Sending…' : m.pending === 'failed' ? 'Not sent' : clock(m.createdAt)}</Text>
          {mine && !m.pending ? <Ionicons name="checkmark-done" size={13} color={colors.green} /> : null}
        </View>
        {m.pending === 'failed' && onRetry ? (
          <Text onPress={() => onRetry(m)} style={styles.retry} accessibilityRole="button">
            Tap to try again
          </Text>
        ) : null}
      </Pressable>
      {m.reactions.length ? (
        <View style={[styles.reactions, mine ? { justifyContent: 'flex-end' } : null]}>
          {m.reactions.map((r) => {
            const on = r.userIds.includes(meId);
            return (
              <Pressable
                key={r.emoji}
                onPress={() => onReact(m, r.emoji, !on)}
                style={[styles.reaction, on && styles.reactionOn]}
                accessibilityLabel={`${r.emoji} ${r.count}${on ? ', you reacted' : ''}`}
              >
                <Text style={{ fontSize: 13 }}>{r.emoji} <Text style={styles.small}>{r.count}</Text></Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {m.replyCount > 0 && onOpenThread ? (
        <Pressable onPress={() => onOpenThread(m)} style={styles.threadLink} accessibilityRole="button">
          <Ionicons name="chatbubbles-outline" size={14} color={colors.green} />
          <Text style={styles.threadText}>
            {m.replyCount} {m.replyCount === 1 ? 'reply' : 'replies'}
            {m.lastReply ? ` · last ${clock(m.lastReply.at)}` : ''}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** The card under a message with a web link: site, title and a line of description. Tap opens it. */
function LinkCard({ preview }: { preview: NonNullable<Message['preview']> }) {
  if (!preview.title && !preview.description) return null;
  return (
    <Pressable
      onPress={() => void Linking.openURL(preview.url).catch(() => {})}
      style={styles.card}
      accessibilityRole="link"
      accessibilityLabel={`${preview.title || preview.site}. Open link`}
    >
      {preview.site ? <Text style={styles.small} numberOfLines={1}>{preview.site}</Text> : null}
      {preview.title ? <Text style={styles.cardTitle} numberOfLines={2}>{preview.title}</Text> : null}
      {preview.description ? <Text style={styles.small} numberOfLines={2}>{preview.description}</Text> : null}
    </Pressable>
  );
}

export const MessageBubble = memo(Bubble);

const styles = StyleSheet.create({
  row: { paddingHorizontal: 10, marginVertical: 1.5, maxWidth: '100%' },
  left: { alignItems: 'flex-start' },
  right: { alignItems: 'flex-end' },
  // WhatsApp-style: no outline, a hairline shadow, the corner nearest the sender squared off.
  bubble: {
    maxWidth: '82%', borderRadius: 10, paddingHorizontal: 9, paddingTop: 6, paddingBottom: 4,
    elevation: 1, shadowColor: colors.ink, shadowOpacity: 0.08, shadowRadius: 1, shadowOffset: { width: 0, height: 1 },
  },
  mine: { backgroundColor: colors.bubbleMine, borderTopRightRadius: 2 },
  theirs: { backgroundColor: colors.bubbleTheirs, borderTopLeftRadius: 2 },
  failed: { borderWidth: 1, borderColor: colors.bad },
  name: { fontFamily: font.bold, fontSize: 13, marginBottom: 2 },
  text: { fontFamily: font.regular, fontSize: 15.5, lineHeight: 21, color: colors.ink },
  mention: { fontFamily: font.bold, color: colors.green },
  deleted: { fontStyle: 'italic', color: colors.muted },
  small: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
  meta: { fontFamily: font.medium, fontSize: 11.5, color: colors.muted, marginBottom: 2 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 },
  time: { fontFamily: font.regular, fontSize: 11, color: colors.muted },
  retry: { fontFamily: font.bold, fontSize: 12.5, color: colors.bad, marginTop: 2 },
  quote: { borderLeftWidth: 3, borderLeftColor: colors.green, backgroundColor: 'rgba(10,92,51,0.06)', borderRadius: 6, padding: 6, marginBottom: 4 },
  quoteBy: { fontFamily: font.bold, fontSize: 12, color: colors.green },
  file: {
    flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: radius.sm,
    backgroundColor: 'rgba(15,17,17,0.05)', marginBottom: 4, width: 230, maxWidth: '100%',
  },
  card: { borderLeftWidth: 3, borderLeftColor: colors.info, backgroundColor: 'rgba(15,17,17,0.05)', borderRadius: 6, padding: 6, marginTop: 4, gap: 1 },
  cardTitle: { fontFamily: font.bold, fontSize: 13.5, color: colors.ink },
  fileName: { fontFamily: font.medium, fontSize: 14, color: colors.ink },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: -2, maxWidth: '82%', paddingHorizontal: 6 },
  reaction: {
    borderWidth: 1, borderColor: colors.white, backgroundColor: colors.white, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2,
    elevation: 1, shadowColor: colors.ink, shadowOpacity: 0.1, shadowRadius: 1, shadowOffset: { width: 0, height: 1 },
  },
  reactionOn: { borderColor: colors.green, backgroundColor: colors.greenSoft },
  threadLink: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3, paddingVertical: 2 },
  threadText: { fontFamily: font.bold, fontSize: 12.5, color: colors.green },
  systemWrap: { alignItems: 'center', paddingHorizontal: spacing.lg, marginVertical: 6 },
  system: { backgroundColor: colors.infoSoft, borderRadius: radius.md, padding: 10, maxWidth: '92%', gap: 2, elevation: 1, shadowColor: colors.ink, shadowOpacity: 0.06, shadowRadius: 1, shadowOffset: { width: 0, height: 1 } },
  systemTitle: { fontFamily: font.bold, fontSize: 12, color: colors.info },
});
