/**
 * The type-and-send box: text, @mentions (picker as you type "@": people, whole
 * teams and everyone), linked orders, and up to MAX_FILES photos / files. Sending hands everything to `onSend`; the screen
 * shows it at once and the server's copy replaces it (see useSend).
 */
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Alert, Image, Keyboard, Platform, ScrollView, StyleSheet, TextInput, View, type TextStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import type { LocalFile, Message, Person, RecentOrder } from '../api/types';
import { quoteOf } from '../lib/quote';
import { MAX_TEXT, sendButton } from '../lib/sending';
import { fileIcon, fileProblem, MAX_FILES, fitInMessage, recordVideoSeconds } from '../lib/files';
import { allMatches, insertMention, mentionedTeams, mentionIds, mentionMatches, mentionName, mentionQuery, saysAll, teamMatches } from '../lib/mentions';
import { MAX_ORDERS } from '../lib/orderLinks';
import { insertLink, toggleLines, wrapSelection } from '../lib/richText';
import { clearDraft, draftRev, getDraft, setDraft, useDrafts, type DraftMention, type DraftOrder } from '../lib/drafts';
import { colors, font, radius, spacing, useWallpaper } from '../theme';
import { COMPOSER_TEXT, useSettings } from '../settings/settings';
import { Avatar } from '../ui/chat';
import { showMenu } from '../ui/menu';
import { EmojiGrid } from './EmojiGrid';
import { MicButton } from './MicButton';
import { OrderPicker } from './OrderPicker';
import type { RecorderHandle } from './voice';
import { voice } from './voiceGate';
import { Pressable, Text } from '../ui/selectable';

/** The server's limit (Back-end config/chatLimits.js MESSAGE_MAX_LENGTH). */
const TYPING_EVERY_MS = 3000;

export type Outgoing = { text: string; mentions: string[]; files: LocalFile[]; quote?: Message | null; mentionTeams?: string[]; mentionAll?: boolean; orders?: DraftOrder[] };

const VIDEO_SECONDS = recordVideoSeconds(Platform.OS);

/**
 * The box appears once saved drafts have been read (a moment, on a cold start
 * only), so it starts with this chat's unsent words instead of catching up.
 * The key starts it again when something is put in its draft from outside.
 */
export function Composer(props: ComposerProps) {
  const { ready } = useDrafts();
  const wallpaper = useWallpaper();
  return ready ? <ComposerBox key={draftRev(props.draftKey ?? '')} {...props} /> : <View style={{ backgroundColor: wallpaper, minHeight: 60 }} />;
}

type ComposerProps = {
  /** Where this box's unsent words are kept ("" = not kept) — see lib/drafts.ts. */
  draftKey?: string;
  people: Person[];
  /** Whole teams that may be @mentioned here, and whether I may @all (lib/mentions.ts). */
  teams?: readonly string[];
  canMentionAll?: boolean;
  meId: string;
  placeholder?: string;
  onSend: (out: Outgoing) => void;
  onTyping?: () => void;
  /** Replying to this message (long-press → Reply); shown above the box until sent or cancelled. */
  quote?: Message | null;
  onClearQuote?: () => void;
  /** Open the "Create poll" sheet. Absent = no polls here (a thread). */
  onCreatePoll?: () => void;
  /** False while the chat is still loading (or failed to): typing is kept, sending waits. */
  ready?: boolean;
};

function ComposerBox({
  people,
  teams = NO_TEAMS,
  canMentionAll = false,
  meId,
  placeholder = 'Message',
  onSend,
  onTyping,
  draftKey = '',
  quote = null,
  onClearQuote,
  onCreatePoll,
  ready = true,
}: ComposerProps) {
  const { textSize, enterToSend } = useSettings();
  const wallpaper = useWallpaper();
  const [text, setText] = useState(() => getDraft(draftKey)?.text ?? '');
  const [files, setFiles] = useState<LocalFile[]>(() => getDraft(draftKey)?.files ?? []);
  const [chosen, setChosen] = useState<DraftMention[]>(() => getDraft(draftKey)?.mentions ?? []);
  const [chosenTeams, setChosenTeams] = useState<string[]>(() => getDraft(draftKey)?.mentionTeams ?? []);
  const [orders, setOrders] = useState<DraftOrder[]>(() => getDraft(draftKey)?.orders ?? []);
  const [pickingOrder, setPickingOrder] = useState(false);
  // Keep the draft as it changes (memory at once, the file a moment later).
  const sentRef = useRef(false);
  useEffect(() => {
    if (sentRef.current) return;
    setDraft(draftKey, { text, files, mentions: chosen, mentionTeams: chosenTeams, orders });
  }, [draftKey, text, files, chosen, chosenTeams, orders]);
  const lastTyping = useRef(0);
  // Where the caret is. The picker reads (and a pick replaces) the "@…" that
  // ends here — not at the end of the message.
  const [sel, setSel] = useState({ start: 0, end: 0 });
  // Set only for the one render after a pick, to put the caret after the name.
  const [forceSel, setForceSel] = useState<{ start: number; end: number } | undefined>(undefined);

  const [showFormat, setShowFormat] = useState(false);
  /** Apply a toolbar edit to the selection and put the caret/selection where it belongs. */
  const apply = (next: { text: string; selection: { start: number; end: number } }) => {
    sentRef.current = false;
    setText(next.text);
    setSel(next.selection);
    setForceSel(next.selection);
  };
  const runTool = (op: ToolOp) => {
    const { start, end } = sel;
    if (op === 'link') apply(insertLink(text, start, end));
    else if (op === 'bullets' || op === 'numbers' || op === 'quote') apply(toggleLines(text, start, end, op));
    else apply(wrapSelection(text, start, end, MARKERS[op]));
  };

  // The emoji panel sits where the keyboard was; one of the two is open at a time.
  const [emojiOpen, setEmojiOpen] = useState(false);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const toggleEmoji = () => {
    if (emojiOpen) input.current?.focus();
    else Keyboard.dismiss();
    setEmojiOpen(!emojiOpen);
  };
  const addEmoji = (e: string) => {
    const at = sel.start + e.length;
    apply({ text: `${text.slice(0, sel.start)}${e}${text.slice(sel.end)}`, selection: { start: at, end: at } });
  };

  const query = sel.start === sel.end ? mentionQuery(text, sel.start) : null;
  const matches = useMemo(() => (query === null ? [] : mentionMatches(people, query, meId)), [people, query, meId]);
  const teamHits = query === null ? [] : teamMatches(teams, query);
  const allHit = query !== null && canMentionAll && allMatches(query);

  const change = (t: string) => {
    sentRef.current = false;
    setText(t);
    // Android reports the new selection after the text; keep a sane caret until it does.
    setSel((s) => (s.start > t.length ? { start: t.length, end: t.length } : s));
    const now = Date.now();
    if (onTyping && t.trim() && now - lastTyping.current > TYPING_EVERY_MS) {
      lastTyping.current = now;
      onTyping();
    }
  };

  const addFiles = (picked: LocalFile[]) => {
    sentRef.current = false;
    const bad = picked.map(fileProblem).filter(Boolean) as string[];
    const ok = picked.filter((f) => !fileProblem(f));
    const { fit, tooMany, tooBig } = fitInMessage(files, ok);
    if (tooMany) bad.push(`You can send up to ${MAX_FILES} files at once.`);
    if (tooBig) bad.push('One message can carry up to 40 MB of files together. Send the rest in another message.');
    if (bad.length) Alert.alert('Some files were left out', bad.join('\n'));
    setFiles((prev) => [...prev, ...fit]);
  };

  const fromCamera = async (video = false) => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera is off', 'Allow the camera for RV Chat in your phone settings to take photos and videos.');
      return;
    }
    const r = await ImagePicker.launchCameraAsync(
      // Keeps a video under the 40 MB a message can carry (recordVideoSeconds).
      video
        ? { mediaTypes: ['videos'], videoMaxDuration: VIDEO_SECONDS, videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium }
        : { quality: 0.7, mediaTypes: ['images'] },
    );
    if (!r.canceled) addFiles(r.assets.map(assetToFile));
  };
  const fromGallery = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({
      quality: 0.7, mediaTypes: ['images', 'videos'], allowsMultipleSelection: true, selectionLimit: MAX_FILES,
      // iPhone photos are HEIC; ask for JPEG, which the server accepts.
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    });
    if (!r.canceled) addFiles(r.assets.map(assetToFile));
  };
  const fromFiles = async () => {
    const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (!r.canceled) addFiles(r.assets.map((a) => ({ uri: a.uri, name: a.name, mime: a.mimeType || 'application/octet-stream', size: a.size })));
  };

  const fail = (what: string) => (e: unknown) =>
    Alert.alert(`Could not open ${what}`, e instanceof Error ? e.message : 'Please try again.');
  // Shown with showMenu (an action sheet on iOS, a small menu on Android — an Alert would drop past three).
  const attach = () =>
    showMenu([
      { label: 'Take photo', run: () => void fromCamera().catch(fail('the camera')) },
      { label: `Record video (up to ${VIDEO_SECONDS === 120 ? '2 minutes' : `${VIDEO_SECONDS} seconds`})`, run: () => void fromCamera(true).catch(fail('the camera')) },
      { label: 'Photos & videos', run: () => void fromGallery().catch(fail('your photos')) },
      { label: 'Document', run: () => void fromFiles().catch(fail('your files')) },
      { label: 'Order', run: () => setPickingOrder(true) },
      ...(onCreatePoll ? [{ label: 'Poll', run: onCreatePoll }] : []),
    ]);

  const addOrder = (o: RecentOrder) => {
    setPickingOrder(false);
    if (orders.some((x) => x.id === o.id)) return;
    if (orders.length >= MAX_ORDERS) {
      Alert.alert('Order not added', `One message can link up to ${MAX_ORDERS} orders.`);
      return;
    }
    sentRef.current = false;
    setOrders((prev) => [...prev, { id: o.id, code: o.code }]);
  };

  const putMention = (name: string) => {
    const next = insertMention(text, { name }, sel.start);
    setText(next.text);
    const caret = { start: next.caret, end: next.caret };
    setSel(caret);
    setForceSel(caret);
  };
  const pick = (p: Person) => {
    putMention(p.name);
    setChosen((c) => (c.some((x) => x.id === p.id) ? c : [...c, { id: p.id, name: p.name }]));
  };

  const pickTeam = (team: string) => {
    putMention(mentionName(team));
    setChosenTeams((c) => (c.includes(team) ? c : [...c, team]));
  };

  const body = text.trim();
  // Nothing typed and no files: the round button is a microphone (WhatsApp). Tap to record.
  const Voice = voice();
  const button = sendButton(ready, text, files.length, !!Voice);
  const canSend = button === 'send';
  /** held: the finger is on the microphone; locked: hands free, with its own bin and send buttons. */
  const [recording, setRecording] = useState<false | 'held' | 'locked'>(false);
  const recorder = useRef<RecorderHandle>(null);
  /** Let go. A very short hold can end before the recorder is on screen: then just close the bar. */
  const endHold = (keep: boolean) => (recorder.current ? recorder.current.finish(keep) : setRecording(false));
  const micMode = button === 'mic';
  const send = () => {
    if (!canSend) return;
    onSend({
      text: body, mentions: mentionIds(body, chosen), files, quote, orders,
      // The same rule as the website: a chosen team still in the words, and "@all" written as a word where I may use it.
      mentionTeams: mentionedTeams(body, chosenTeams),
      mentionAll: canMentionAll && saysAll(body),
    });
    onClearQuote?.();
    // Sent: drop the draft, and stop the effect above writing the old words back.
    sentRef.current = true;
    clearDraft(draftKey);
    setText('');
    setFiles([]);
    setChosen([]);
    setChosenTeams([]);
    setOrders([]);
    setSel({ start: 0, end: 0 });
  };

  return (
    <View style={[styles.wrap, { backgroundColor: wallpaper }]}>
      {allHit || teamHits.length || matches.length ? (
        <ScrollView style={styles.picker} contentContainerStyle={{ paddingVertical: 4 }} keyboardShouldPersistTaps="always" accessibilityRole="menu">
          {allHit ? <GroupRow label="@all" hint="everyone here" onPress={() => putMention('all')} /> : null}
          {teamHits.map((t) => <GroupRow key={t} label={`@${mentionName(t)}`} hint="whole team" onPress={() => pickTeam(t)} />)}
          {matches.map((p) => (
            <Pressable
              key={p.id}
              onPress={() => pick(p)}
              style={({ pressed }) => [styles.pickRow, pressed && { backgroundColor: colors.chatBg }]}
              accessibilityRole="menuitem"
              accessibilityLabel={`Mention ${p.name}`}
              hitSlop={{ top: 2, bottom: 2 }}
            >
              <Avatar name={p.name} url={p.avatarUrl} size={28} />
              <Text style={styles.pickName} numberOfLines={1}>{p.name}</Text>
              <Text style={styles.pickTeam} numberOfLines={1}>{p.teamLabel ?? ''}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {quote ? (
        <View style={styles.quoting}>
          <View style={{ flex: 1 }}>
            <Text style={styles.quotingBy} numberOfLines={1}>Replying to {quoteOf(quote).by}</Text>
            <Text style={styles.stagedName} numberOfLines={2}>{quoteOf(quote).preview}</Text>
          </View>
          <Pressable onPress={onClearQuote} accessibilityRole="button" accessibilityLabel="Cancel reply" hitSlop={8}>
            <Ionicons name="close-circle" size={20} color={colors.muted} />
          </Pressable>
        </View>
      ) : null}
      {files.length ? (
        <ScrollView horizontal contentContainerStyle={styles.staged} keyboardShouldPersistTaps="handled">
          {files.map((f, i) => (
            <View key={`${f.uri}-${i}`} style={styles.stagedItem}>
              {f.mime.startsWith('image/') ? (
                <Image source={{ uri: f.uri }} style={styles.thumb} accessibilityLabel={f.name} accessibilityIgnoresInvertColors />
              ) : (
                <View style={[styles.thumb, styles.thumbFile]}>
                  <Ionicons name={fileIcon(f.mime)} size={22} color={colors.green} />
                  <Text style={styles.thumbName} numberOfLines={2}>{f.name}</Text>
                </View>
              )}
              <Pressable style={styles.thumbX} onPress={() => setFiles((x) => x.filter((_, j) => j !== i))} accessibilityLabel={`Remove ${f.name}`} hitSlop={8}>
                <Ionicons name="close-circle" size={18} color={colors.muted} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : null}
      {orders.length ? (
        <View style={styles.orders}>
          {orders.map((o) => (
            <View key={o.id} style={styles.order}>
              <Ionicons name="cube-outline" size={16} color={colors.info} />
              <Text style={styles.orderCode} numberOfLines={1}>{o.code}</Text>
              <Pressable onPress={() => setOrders((prev) => prev.filter((x) => x.id !== o.id))} accessibilityRole="button" accessibilityLabel={`Remove order ${o.code}`} hitSlop={8}>
                <Ionicons name="close-circle" size={18} color={colors.muted} />
              </Pressable>
            </View>
          ))}
          {body || files.length ? null : <Text style={styles.stagedName}>Write something to send with the order.</Text>}
        </View>
      ) : null}
      {showFormat ? (
        <View style={styles.tools} accessibilityRole="toolbar" accessibilityLabel="Formatting">
          {TOOLS.map((t) => (
            <Pressable
              key={t.label}
              onPress={() => runTool(t.op)}
              style={({ pressed }) => [styles.tool, pressed && { backgroundColor: colors.greenSoft }]}
              accessibilityRole="button"
              accessibilityLabel={t.label}
              hitSlop={4}
            >
              {t.icon ? <Ionicons name={t.icon} size={20} color={colors.ink} /> : <Text style={[styles.toolGlyph, t.glyphStyle]}>{t.glyph}</Text>}
            </Pressable>
          ))}
        </View>
      ) : null}
      {text.length > MAX_TEXT ? <Text style={styles.limit}>Too long — {text.length - MAX_TEXT} characters over.</Text> : null}
      <View style={styles.bar}>
        {recording && Voice ? (
          <Voice.VoiceRecorder
            ref={recorder}
            held={recording === 'held'}
            onCancel={() => setRecording(false)}
            onSend={(f) => {
              setRecording(false);
              onSend({ text: '', mentions: [], files: [f], quote });
              onClearQuote?.();
            }}
          />
        ) : (
        <View style={styles.box}>
          <Pressable
            onPress={toggleEmoji}
            style={[styles.icon, { marginLeft: -8 }]}
            accessibilityRole="button"
            accessibilityLabel={emojiOpen ? 'Show the keyboard' : 'Emoji'}
            hitSlop={4}
          >
            <Ionicons name={emojiOpen ? 'keypad-outline' : 'happy-outline'} size={23} color={colors.muted} />
          </Pressable>
          <TextInput
            ref={input}
            onFocus={() => setEmojiOpen(false)}
            value={text}
            onChangeText={change}
            onSelectionChange={(e) => {
              setSel(e.nativeEvent.selection);
              setForceSel(undefined);
            }}
            selection={forceSel}
            placeholder={placeholder}
            placeholderTextColor={colors.muted}
            multiline
            // Settings → "Enter key sends": Enter sends instead of starting a new line.
            submitBehavior={enterToSend ? 'submit' : 'newline'}
            returnKeyType={enterToSend ? 'send' : 'default'}
            onSubmitEditing={enterToSend ? send : undefined}
            style={[styles.input, COMPOSER_TEXT[textSize]]}
            accessibilityLabel="Message"
          />
          <Pressable
            onPress={() => setShowFormat((v) => !v)}
            style={styles.icon}
            accessibilityRole="button"
            accessibilityLabel={showFormat ? 'Hide formatting' : 'Formatting'}
            accessibilityState={{ selected: showFormat }}
            hitSlop={4}
          >
            <Text style={[styles.aa, showFormat && { color: colors.greenText }]}>Aa</Text>
          </Pressable>
          <Pressable onPress={attach} style={styles.icon} accessibilityRole="button" accessibilityLabel={onCreatePoll ? 'Attach a photo, file or order, or create a poll' : 'Attach a photo, file or order'} hitSlop={4}>
            <Ionicons name="attach" size={24} color={colors.muted} style={{ transform: [{ rotate: '-45deg' }] }} />
          </Pressable>
          {text.trim() ? null : (
            <Pressable
              onPress={() => void fromCamera().catch(fail('the camera'))}
              style={styles.icon}
              accessibilityRole="button"
              accessibilityLabel="Take a photo"
              hitSlop={4}
            >
              <Ionicons name="camera-outline" size={23} color={colors.muted} />
            </Pressable>
          )}
        </View>
        )}
        {/* The microphone stays in place while it is held: the finger is on it. */}
        {recording === 'locked' ? null : micMode ? (
          <MicButton
            holding={recording === 'held'}
            onTap={() => setRecording('locked')}
            onHold={() => setRecording('held')}
            onLock={() => setRecording((v) => (v ? 'locked' : v))}
            onRelease={() => endHold(true)}
            onCancel={() => endHold(false)}
          />
        ) : (
          <Pressable
            onPress={send}
            disabled={!canSend}
            style={[styles.send, !canSend && { opacity: 0.4 }]}
            accessibilityRole="button"
            accessibilityLabel="Send"
          >
            <Ionicons name="send" size={19} color={colors.white} style={{ marginLeft: 3 }} />
          </Pressable>
        )}
      </View>
      {emojiOpen && !recording ? <View style={styles.emoji}><EmojiGrid onPick={addEmoji} height={230} /></View> : null}
      {pickingOrder ? <OrderPicker onPick={addOrder} onClose={() => setPickingOrder(false)} /> : null}
    </View>
  );
}

const NO_TEAMS: readonly string[] = [];

/** "@all" or a whole team in the mention picker. */
function GroupRow({ label, hint, onPress }: { label: string; hint: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.pickRow, pressed && { backgroundColor: colors.chatBg }]}
      accessibilityRole="menuitem"
      accessibilityLabel={`Mention ${label}, ${hint}`}
      hitSlop={{ top: 2, bottom: 2 }}
    >
      <View style={styles.at}><Ionicons name="people" size={16} color={colors.greenText} /></View>
      <Text style={styles.pickName} numberOfLines={1}>{label}</Text>
      <Text style={styles.pickTeam} numberOfLines={1}>{hint}</Text>
    </Pressable>
  );
}

type ToolOp = 'bold' | 'italic' | 'underline' | 'strike' | 'link' | 'bullets' | 'numbers' | 'quote';
const MARKERS = { bold: '*', italic: '_', underline: '__', strike: '~' } as const;
const TOOLS: { op: ToolOp; label: string; icon?: keyof typeof Ionicons.glyphMap; glyph?: string; glyphStyle?: TextStyle }[] = [
  { op: 'bold', label: 'Bold', glyph: 'B', glyphStyle: { fontFamily: font.bold } },
  { op: 'italic', label: 'Italic', glyph: 'I', glyphStyle: { fontStyle: 'italic' } },
  { op: 'underline', label: 'Underline', glyph: 'U', glyphStyle: { textDecorationLine: 'underline' } },
  { op: 'strike', label: 'Strikethrough', glyph: 'S', glyphStyle: { textDecorationLine: 'line-through' } },
  { op: 'link', label: 'Link', icon: 'link' },
  { op: 'bullets', label: 'Bulleted list', icon: 'list' },
  { op: 'numbers', label: 'Numbered list', glyph: '1.' },
  { op: 'quote', label: 'Quote', icon: 'chatbox-ellipses-outline' },
];

function assetToFile(a: ImagePicker.ImagePickerAsset): LocalFile {
  const video = a.type === 'video';
  const mime = a.mimeType || (video ? 'video/mp4' : 'image/jpeg');
  const ext = mime.split('/')[1]?.replace('quicktime', 'mov').replace('jpeg', 'jpg') || 'jpg';
  return { uri: a.uri, name: a.fileName || `${video ? 'video' : 'photo'}-${Date.now()}.${ext}`, mime, size: a.fileSize };
}

const styles = StyleSheet.create({
  // WhatsApp-style: the bar floats on the chat wallpaper; the typing box is a white pill with
  // attach + camera inside it, and the round send button sits beside it.
  wrap: { paddingBottom: 6 },
  emoji: { marginTop: 6, paddingTop: 6, backgroundColor: colors.surface },
  bar: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, paddingHorizontal: 6, paddingTop: 6 },
  box: {
    flex: 1, flexDirection: 'row', alignItems: 'flex-end', backgroundColor: colors.surface, borderRadius: 24, paddingLeft: 14, paddingRight: 4,
    minHeight: 48, elevation: 1, shadowColor: colors.shadow, shadowOpacity: 0.08, shadowRadius: 1, shadowOffset: { width: 0, height: 1 },
  },
  icon: { width: 38, height: 48, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1, minHeight: 48, maxHeight: 140, paddingTop: 13, paddingBottom: 13, paddingHorizontal: 0,
    fontFamily: font.regular, fontSize: 16, lineHeight: 22, color: colors.ink, textAlignVertical: 'center',
  },
  send: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
  // Never taller than about six rows: the keyboard is open under it. flexGrow 0 keeps it as short as its rows.
  picker: {
    maxHeight: 260, flexGrow: 0, marginHorizontal: 6, marginTop: 6, backgroundColor: colors.surface, borderRadius: radius.md,
    elevation: 2, shadowColor: colors.shadow, shadowOpacity: 0.1, shadowRadius: 3, shadowOffset: { width: 0, height: 1 },
  },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: spacing.md, paddingVertical: 7 },
  pickName: { flexShrink: 1, fontFamily: font.medium, fontSize: 15, color: colors.ink },
  pickTeam: { flexShrink: 2, fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
  at: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
  orders: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, paddingHorizontal: spacing.sm, paddingTop: 8 },
  order: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.surface },
  orderCode: { fontFamily: font.medium, fontSize: 13.5, color: colors.ink },
  staged: { gap: 6, paddingHorizontal: spacing.sm, paddingTop: 8 },
  stagedItem: { paddingTop: 6, paddingRight: 6 },
  thumb: { width: 72, height: 72, borderRadius: radius.md, backgroundColor: colors.surface },
  thumbFile: { alignItems: 'center', justifyContent: 'center', gap: 2, padding: 4 },
  thumbName: { fontFamily: font.regular, fontSize: 10.5, color: colors.ink2, textAlign: 'center' },
  thumbX: { position: 'absolute', top: 0, right: 0, backgroundColor: colors.surface, borderRadius: 10 },
  stagedName: { fontFamily: font.regular, fontSize: 13, color: colors.ink2, flexShrink: 1 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginHorizontal: 6, marginTop: 6, padding: 4, backgroundColor: colors.surface, borderRadius: radius.md },
  tool: { width: 40, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  toolGlyph: { fontFamily: font.medium, fontSize: 17, color: colors.ink },
  aa: { fontFamily: font.bold, fontSize: 15, color: colors.muted },
  quoting: {
    flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 6, marginTop: 6, padding: 8, borderRadius: radius.md,
    backgroundColor: colors.surface, borderLeftWidth: 4, borderLeftColor: colors.green,
  },
  quotingBy: { fontFamily: font.bold, fontSize: 12.5, color: colors.greenText },
  limit: { fontFamily: font.medium, fontSize: 12.5, color: colors.bad, paddingHorizontal: spacing.md, paddingTop: 6 },
});
