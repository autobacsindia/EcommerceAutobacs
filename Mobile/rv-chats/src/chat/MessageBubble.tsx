/**
 * One message, WhatsApp-style: mine on the right in soft green, others on the
 * left in white with the sender's name (in groups). System posts ("Autobacs
 * update") are a centred card: tap opens its thread. Long-press opens the
 * actions (MessageActions).
 */
import { memo, useMemo, useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Attachment, Message, Person } from '../api/types';
import { BIG_EMOJI_SIZE, bigEmoji } from '../lib/bigEmoji';
import { photosOf } from '../lib/media';
import { errorMessage } from '../api';
import { clock, dayLabel, nameColor, senderName } from '../lib/format';
import { fileIcon, isVoice, prettySize } from '../lib/files';
import { highlightNames } from '../lib/mentions';
import { voice } from './voiceGate';
import { RichText } from './RichText';
import { colors, font, radius, scheme, spacing } from '../theme';
import { CHAT_TEXT, useSettings } from '../settings/settings';
import { Avatar, ChatImage, ReadTick } from '../ui/chat';
import { tickFor } from '../lib/timeline';
import { openChatFile } from './openFile';
import { OrderChips } from './OrderChips';
import { openPhotos } from './PhotoViewer';
import { PollCard } from './Poll';
import { ReactionsSheet } from './ReactionsSheet';
import { tapHaptic } from './haptics';
import { Pressable, Text } from '../ui/selectable';

type Props = {
  m: Message;
  mine: boolean;
  showName: boolean;
  /** First of a run by this person — the squared-off "tail" corner and a little more space above. */
  first?: boolean;
  /** Widest a bubble may be, in points (layout.ts: a share of the column, capped on tablets). */
  maxWidth?: number;
  names: string[];
  meId: string;
  onLongPress: (m: Message) => void;
  onOpenThread?: (m: Message) => void;
  onReact: (m: Message, emoji: string, on: boolean) => void;
  onRetry?: (m: Message) => void;
  /** Remove a message that could not be sent. */
  onDiscard?: (m: Message) => void;
  /** Tap the quoted message to jump to the original. */
  onOpenQuote?: (q: NonNullable<Message['quote']>) => void;
  /** Briefly tinted after a jump, so the eye finds it. */
  highlight?: boolean;
  /** Direct messages: everyone else has read up to here (my ✓✓). null/undefined = spaces, threads. */
  othersReadSeq?: number | null;
  /** Group chats: the sender's photo sits beside their messages, and it (or their name) opens their card. */
  onPerson?: (p: Person) => void;
  /** Long-press on the photo or name: the person's card (Message / Voice / Video). */
  onPersonCard?: (p: Person) => void;
  /** Tap a photo: full screen, swiping through the chat's other photos. */
  onPhoto?: (m: Message, a: Attachment) => void;
};

/** Room for the sender's photo beside other people's messages in a group. */
export const GUTTER = 34;

function Bubble({
  m, mine, showName, first = true, maxWidth, names, meId, onLongPress, onOpenThread, onReact, onRetry, onDiscard, onOpenQuote, highlight, othersReadSeq,
  onPerson, onPersonCard, onPhoto,
}: Props) {
  const size = useSettings().textSize;
  const textSize = CHAT_TEXT[size];
  // One object per size, so the memoised RichText is not redrawn on every bubble render.
  const richStyle = useMemo(() => ({ ...styles.text, ...CHAT_TEXT[size] }), [size]);
  // The emoji whose reactors are being looked at (the sheet), or null.
  const [who, setWho] = useState<string | null>(null);
  const marked = useMemo(() => highlightNames(m, names), [m, names]);
  const chips = !m.deleted && m.refs?.length ? <OrderChips refs={m.refs} onLongPress={() => onLongPress(m)} disabled={!!m.pending} /> : null;
  // Under every message, order updates included: reactions, then the thread it started.
  const under = (align: 'flex-start' | 'center' | 'flex-end') => (
    <>
      {m.reactions.length ? (
        <View style={[styles.reactions, { justifyContent: align }]}>
          {m.reactions.map((r) => {
            const on = r.userIds.includes(meId);
            return (
              <Pressable
                key={r.emoji}
                // Tap: who reacted (WhatsApp). Hold: put mine on / take it off without opening anything.
                onPress={() => setWho(r.emoji)}
                onLongPress={() => {
                  tapHaptic();
                  onReact(m, r.emoji, !on);
                }}
                style={({ pressed }) => [styles.reaction, on && styles.reactionOn, pressed && { opacity: 0.7 }]}
                hitSlop={{ top: 6, bottom: 8 }}
                accessibilityRole="button"
                accessibilityLabel={`${r.emoji} ${r.count}${on ? ', you reacted' : ''}. Show who reacted`}
              >
                <Text style={{ fontSize: 13 }}>{r.emoji} <Text style={styles.small}>{r.count}</Text></Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {who !== null && m.reactions.length ? <ReactionsSheet m={m} meId={meId} initial={who} onReact={onReact} onClose={() => setWho(null)} /> : null}
      {m.replyCount > 0 && onOpenThread ? (
        <Pressable onPress={() => onOpenThread(m)} style={styles.threadLink} accessibilityRole="button">
          <Ionicons name="chatbubbles-outline" size={14} color={colors.green} />
          <Text style={styles.threadText}>
            {m.replyCount} {m.replyCount === 1 ? 'reply' : 'replies'}
            {m.lastReply ? ` · last ${clock(m.lastReply.at)}` : ''}
          </Text>
        </Pressable>
      ) : null}
    </>
  );
  if (m.kind === 'system') {
    return (
      <View style={[styles.systemWrap, highlight && styles.highlight]}>
        <Pressable
          onPress={onOpenThread ? () => onOpenThread(m) : undefined}
          onLongPress={onOpenThread ? () => onLongPress(m) : undefined}
          delayLongPress={300}
          disabled={!onOpenThread}
          style={({ pressed }) => [styles.system, pressed && { opacity: 0.8 }]}
          accessibilityRole={onOpenThread ? 'button' : undefined}
          accessibilityHint={onOpenThread ? 'Opens its thread. Long-press to react, pin, star or forward' : undefined}
        >
          <Text style={styles.systemTitle}>Autobacs update</Text>
          {m.text ? <RichText text={m.text} names={marked} style={richStyle} /> : null}
          {chips}
          <View style={[styles.footer, { justifyContent: 'flex-start' }]}>
            {m.starred ? <Ionicons name="star" size={11} color={colors.muted} accessibilityLabel="Starred" /> : null}
            {m.pinned ? <Ionicons name="pin" size={11} color={colors.muted} accessibilityLabel="Pinned" /> : null}
            <Text style={styles.time}>{clock(m.createdAt)}</Text>
          </View>
        </Pressable>
        {under('center')}
      </View>
    );
  }
  const images = m.attachments.filter((a) => a.kind === 'image');
  const others = m.attachments.filter((a) => a.kind !== 'image');
  const gutter = !mine && !!onPerson;
  const sender = m.sender;
  const showPhoto = (a: Attachment) => {
    if (m.pending) return;
    if (onPhoto) onPhoto(m, a);
    else openPhotos(photosOf([m]), images.indexOf(a));
  };
  // One to three emoji and nothing else: drawn big (WhatsApp).
  const big = !m.deleted && !m.poll && !m.quote && !m.attachments.length ? bigEmoji(m.text) : 0;
  return (
    <View style={[styles.row, mine ? styles.right : styles.left, first && styles.runStart, highlight && styles.highlight, gutter && { paddingLeft: 10 + GUTTER }]}>
      {gutter && first && sender ? (
        <Pressable onPress={() => onPerson?.(sender)} onLongPress={() => onPersonCard?.(sender)} style={styles.face} hitSlop={4} accessibilityRole="button" accessibilityLabel={`Message ${sender.name}`} accessibilityHint="Long-press for their card">
          <Avatar name={sender.name} url={sender.avatarUrl} size={28} />
        </Pressable>
      ) : null}
      <Pressable
        onLongPress={() => onLongPress(m)}
        delayLongPress={300}
        disabled={m.deleted || !!m.pending}
        accessibilityHint="Long-press for reply, react, edit or delete"
        style={[
          styles.bubble,
          maxWidth ? { maxWidth } : null,
          mine ? styles.mine : styles.theirs,
          first && (mine ? styles.mineTail : styles.theirsTail),
          m.pending === 'failed' && styles.failed,
        ]}
      >
        {showName && !mine ? (
          <Text
            style={[styles.name, { color: nameColor(senderName(m), scheme === 'dark') }]}
            onPress={onPerson && sender ? () => onPerson(sender) : undefined}
            onLongPress={onPersonCard && sender ? () => onPersonCard(sender) : undefined}
            suppressHighlighting
          >
            {senderName(m)}
          </Text>
        ) : null}
        {m.forwarded ? (
          <Text style={styles.meta}>
            <Ionicons name="arrow-redo-outline" size={11} /> Forwarded
          </Text>
        ) : null}
        {m.quote ? (
          <Pressable
            onPress={onOpenQuote && !m.quote.deleted ? () => onOpenQuote(m.quote!) : undefined}
            style={styles.quote}
            accessibilityRole={onOpenQuote ? 'button' : undefined}
            accessibilityLabel={`Reply to ${m.quote.by}: ${m.quote.deleted ? 'message deleted' : m.quote.preview}`}
            accessibilityHint={onOpenQuote ? 'Shows the original message' : undefined}
          >
            <Text style={styles.quoteBy}>{m.quote.by}</Text>
            <Text style={styles.small} numberOfLines={2}>{m.quote.deleted ? 'Message deleted' : m.quote.preview}</Text>
          </Pressable>
        ) : null}
        {m.deleted ? (
          <Text style={[styles.text, textSize, styles.deleted]}>
            <Ionicons name="ban-outline" size={13} /> {m.deletedByAdmin ? 'Deleted by a group admin' : 'This message was deleted'}
          </Text>
        ) : (
          <>
            {images.length === 1 ? (
              <ChatImage url={images[0].url} style={{ marginBottom: 4 }} onPress={() => showPhoto(images[0])} />
            ) : images.length > 1 ? (
              <ImageGrid images={images} onOpen={showPhoto} />
            ) : null}
            {others.map((a) => {
              const Voice = isVoice(a) ? voice() : null;
              if (Voice) return <Voice.VoicePlayer key={a.url} a={a} mine={mine} />;
              return (
              <Pressable
                key={a.url}
                onPress={() => void openChatFile(a).catch((e) => Alert.alert('Could not open', errorMessage(e)))}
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
              );
            })}
            {m.poll ? (
              <PollCard m={m} poll={m.poll} meId={meId} bubbleMax={maxWidth} />
            ) : big ? (
              <Text style={{ fontSize: BIG_EMOJI_SIZE[big], lineHeight: BIG_EMOJI_SIZE[big] * 1.3 }}>{m.text.trim()}</Text>
            ) : m.text ? (
              <RichText text={m.text} names={marked} style={richStyle} />
            ) : null}
            {chips}
            {m.preview ? <LinkCard preview={m.preview} /> : null}
            {m.editHistory?.length ? <EarlierVersions history={m.editHistory} /> : null}
          </>
        )}
        <View style={styles.footer}>
          {m.starred ? <Ionicons name="star" size={11} color={colors.muted} accessibilityLabel="Starred" /> : null}
          {m.pinned ? <Ionicons name="pin" size={11} color={colors.muted} /> : null}
          {m.edited && !m.deleted ? <Text style={styles.time}>edited</Text> : null}
          <Text style={styles.time}>{m.pending === 'sending' ? 'Sending…' : m.pending === 'failed' ? 'Not sent' : clock(m.createdAt)}</Text>
          {mine && m.pending !== 'failed' ? <ReadTick tick={tickFor(m, othersReadSeq)} /> : null}
        </View>
        {m.pending === 'failed' && m.failReason ? <Text style={styles.failReason}>{m.failReason}</Text> : null}
        {m.pending === 'failed' && (onRetry || onDiscard) ? (
          <View style={styles.failRow}>
            {onRetry ? (
              <Text onPress={() => onRetry(m)} style={styles.retry} accessibilityRole="button" suppressHighlighting>
                Tap to try again
              </Text>
            ) : null}
            {onDiscard ? (
              <Text onPress={() => onDiscard(m)} style={styles.retry} accessibilityRole="button" accessibilityLabel="Delete this unsent message" suppressHighlighting>
                Delete
              </Text>
            ) : null}
          </View>
        ) : null}
      </Pressable>
      {under(mine ? 'flex-end' : 'flex-start')}
    </View>
  );
}

/** The words before each edit. Only the company admin has them (the server sends them to nobody else). */
function EarlierVersions({ history }: { history: NonNullable<Message['editHistory']> }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 4, marginTop: 4 }}>
      <Pressable onPress={() => setOpen((v) => !v)} hitSlop={6} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <Text style={styles.earlier}>{open ? 'Hide' : 'Show'} earlier version{history.length === 1 ? '' : 's'} ({history.length})</Text>
      </Pressable>
      {open ? history.map((h, i) => (
        <View key={`${h.editedAt}-${i}`} style={styles.version}>
          <Text style={styles.versionText}>{h.text || '(no text)'}</Text>
          <Text style={styles.time}>replaced {dayLabel(h.editedAt)}, {clock(h.editedAt)}</Text>
        </View>
      )) : null}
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

/** Several photos in one message: a 2×2 grid, the fourth tile saying "+N" when there are more (WhatsApp's album). */
const GRID_TILE = 108;
function ImageGrid({ images, onOpen }: { images: Message['attachments']; onOpen: (a: Attachment) => void }) {
  const shown = images.slice(0, 4);
  const extra = images.length - shown.length;
  return (
    <View style={styles.grid} accessibilityLabel={`${images.length} photos`}>
      {shown.map((a, i) => (
        <View key={a.url}>
          <ChatImage
            url={a.url}
            style={{ width: GRID_TILE, height: GRID_TILE, borderRadius: 8 }}
            onPress={() => onOpen(a)}
          />
          {i === shown.length - 1 && extra > 0 ? (
            <View style={styles.more} pointerEvents="none">
              <Text style={styles.moreText}>+{extra}</Text>
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 10, marginVertical: 1.5, maxWidth: '100%' },
  runStart: { marginTop: 6 },
  face: { position: 'absolute', left: 8, top: 0 },
  highlight: { backgroundColor: colors.jumpTint },
  left: { alignItems: 'flex-start' },
  right: { alignItems: 'flex-end' },
  // WhatsApp-style: no outline, a hairline shadow, the corner nearest the sender squared off.
  bubble: {
    maxWidth: '82%', borderRadius: 14, paddingHorizontal: 10, paddingTop: 6, paddingBottom: 4,
    elevation: 1, shadowColor: colors.shadow, shadowOpacity: 0.08, shadowRadius: 1, shadowOffset: { width: 0, height: 1 },
  },
  mine: { backgroundColor: colors.bubbleMine },
  theirs: { backgroundColor: colors.bubbleTheirs },
  mineTail: { borderTopRightRadius: 3 },
  theirsTail: { borderTopLeftRadius: 3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, width: GRID_TILE * 2 + 3, marginBottom: 4 },
  more: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 8, backgroundColor: 'rgba(15,17,17,0.45)',
    alignItems: 'center', justifyContent: 'center',
  },
  moreText: { color: colors.white, fontFamily: font.bold, fontSize: 22 },
  failed: { borderWidth: 1, borderColor: colors.bad },
  name: { fontFamily: font.bold, fontSize: 13, marginBottom: 2 },
  text: { fontFamily: font.regular, fontSize: 15.5, lineHeight: 21, color: colors.ink },
  mention: { fontFamily: font.bold, color: colors.greenText },
  deleted: { fontStyle: 'italic', color: colors.muted },
  small: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
  meta: { fontFamily: font.medium, fontSize: 11.5, color: colors.muted, marginBottom: 2 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 },
  time: { fontFamily: font.regular, fontSize: 11, color: colors.muted },
  retry: { fontFamily: font.bold, fontSize: 12.5, color: colors.bad, marginTop: 2, paddingVertical: 4 },
  failRow: { flexDirection: 'row', gap: 18, alignItems: 'center' },
  failReason: { fontFamily: font.regular, fontSize: 12.5, color: colors.bad, marginTop: 2 },
  quote: { borderLeftWidth: 3, borderLeftColor: colors.green, backgroundColor: colors.quoteBg, borderRadius: 6, padding: 6, marginBottom: 4 },
  quoteBy: { fontFamily: font.bold, fontSize: 12, color: colors.greenText },
  file: {
    flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: radius.sm,
    backgroundColor: colors.tint, marginBottom: 4, width: 230, maxWidth: '100%',
  },
  card: { borderLeftWidth: 3, borderLeftColor: colors.info, backgroundColor: colors.tint, borderRadius: 6, padding: 6, marginTop: 4, gap: 1 },
  cardTitle: { fontFamily: font.bold, fontSize: 13.5, color: colors.ink },
  fileName: { fontFamily: font.medium, fontSize: 14, color: colors.ink },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: -2, maxWidth: '82%', paddingHorizontal: 6 },
  reaction: {
    borderWidth: 1, borderColor: colors.surface, backgroundColor: colors.surface, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2,
    elevation: 1, shadowColor: colors.shadow, shadowOpacity: 0.1, shadowRadius: 1, shadowOffset: { width: 0, height: 1 },
  },
  reactionOn: { borderColor: colors.green, backgroundColor: colors.greenSoft },
  threadLink: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3, paddingVertical: 2 },
  threadText: { fontFamily: font.bold, fontSize: 12.5, color: colors.greenText },
  earlier: { fontFamily: font.medium, fontSize: 12, color: colors.muted },
  version: { borderLeftWidth: 2, borderLeftColor: colors.line, paddingLeft: 8 },
  versionText: { fontFamily: font.regular, fontSize: 13, color: colors.ink2 },
  systemWrap: { alignItems: 'center', paddingHorizontal: spacing.lg, marginVertical: 6 },
  system: { backgroundColor: colors.infoSoft, borderRadius: radius.md, padding: 10, maxWidth: '92%', gap: 2, elevation: 1, shadowColor: colors.shadow, shadowOpacity: 0.06, shadowRadius: 1, shadowOffset: { width: 0, height: 1 } },
  systemTitle: { fontFamily: font.bold, fontSize: 12, color: colors.info },
});
