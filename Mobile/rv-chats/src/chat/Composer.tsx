/**
 * The type-and-send box: text, @mentions (picker as you type "@"), and up to
 * MAX_FILES photos / files. Sending hands everything to `onSend`; the screen
 * shows it at once and the server's copy replaces it (see useSend).
 */
import { useMemo, useRef, useState } from 'react';
import { ActionSheetIOS, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import type { LocalFile, Person } from '../api/types';
import { fileIcon, fileProblem, MAX_FILES } from '../lib/files';
import { insertMention, mentionIds, mentionMatches, mentionQuery } from '../lib/mentions';
import { colors, font, radius, spacing } from '../theme';
import { Avatar } from '../ui/chat';

/** The server's limit (Back-end config/chatLimits.js MESSAGE_MAX_LENGTH). */
const MAX_TEXT = 20000;
const TYPING_EVERY_MS = 3000;

export type Outgoing = { text: string; mentions: string[]; files: LocalFile[] };

export function Composer({
  people,
  meId,
  placeholder = 'Message',
  onSend,
  onTyping,
}: {
  people: Person[];
  meId: string;
  placeholder?: string;
  onSend: (out: Outgoing) => void;
  onTyping?: () => void;
}) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [chosen, setChosen] = useState<Person[]>([]);
  const lastTyping = useRef(0);

  const query = mentionQuery(text);
  const matches = useMemo(() => (query === null ? [] : mentionMatches(people, query, meId)), [people, query, meId]);

  const change = (t: string) => {
    setText(t);
    const now = Date.now();
    if (onTyping && t.trim() && now - lastTyping.current > TYPING_EVERY_MS) {
      lastTyping.current = now;
      onTyping();
    }
  };

  const addFiles = (picked: LocalFile[]) => {
    const bad = picked.map(fileProblem).filter(Boolean) as string[];
    const ok = picked.filter((f) => !fileProblem(f));
    const room = MAX_FILES - files.length;
    if (ok.length > room) bad.push(`You can send up to ${MAX_FILES} files at once.`);
    if (bad.length) Alert.alert('Some files were left out', bad.join('\n'));
    setFiles((prev) => [...prev, ...ok.slice(0, Math.max(0, room))]);
  };

  const fromCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera is off', 'Allow the camera for RV Chats in your phone settings to take photos.');
      return;
    }
    const r = await ImagePicker.launchCameraAsync({ quality: 0.7, mediaTypes: ['images'] });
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

  const attach = () => {
    const options = ['Camera', 'Photos & videos', 'Document', 'Cancel'];
    const run = (i: number) => void [fromCamera, fromGallery, fromFiles][i]?.().catch(() => {});
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions({ options, cancelButtonIndex: 3 }, run);
    } else {
      Alert.alert('Share', undefined, [
        { text: 'Camera', onPress: () => run(0) },
        { text: 'Photos & videos', onPress: () => run(1) },
        { text: 'Document', onPress: () => run(2) },
        { text: 'Cancel', style: 'cancel' },
      ]);
    }
  };

  const pick = (p: Person) => {
    setText((t) => insertMention(t, p));
    setChosen((c) => (c.some((x) => x.id === p.id) ? c : [...c, p]));
  };

  const body = text.trim();
  const canSend = (!!body || files.length > 0) && text.length <= MAX_TEXT;
  const send = () => {
    if (!canSend) return;
    onSend({ text: body, mentions: mentionIds(body, chosen), files });
    setText('');
    setFiles([]);
    setChosen([]);
  };

  return (
    <View style={styles.wrap}>
      {matches.length ? (
        <View style={styles.picker} accessibilityRole="menu">
          {matches.map((p) => (
            <Pressable key={p.id} onPress={() => pick(p)} style={styles.pickRow} accessibilityRole="menuitem">
              <Avatar name={p.name} url={p.avatarUrl} size={28} />
              <Text style={styles.pickName}>{p.name}</Text>
              <Text style={styles.pickTeam}>{p.teamLabel ?? ''}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {files.length ? (
        <ScrollView horizontal contentContainerStyle={styles.staged} keyboardShouldPersistTaps="handled">
          {files.map((f, i) => (
            <View key={`${f.uri}-${i}`} style={styles.stagedItem}>
              <Ionicons name={fileIcon(f.mime)} size={16} color={colors.green} />
              <Text style={styles.stagedName} numberOfLines={1}>{f.name}</Text>
              <Pressable onPress={() => setFiles((x) => x.filter((_, j) => j !== i))} accessibilityLabel={`Remove ${f.name}`} hitSlop={8}>
                <Ionicons name="close-circle" size={18} color={colors.muted} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : null}
      {text.length > MAX_TEXT ? <Text style={styles.limit}>Too long — {text.length - MAX_TEXT} characters over.</Text> : null}
      <View style={styles.bar}>
        <Pressable onPress={attach} style={styles.icon} accessibilityRole="button" accessibilityLabel="Attach a photo or file" hitSlop={6}>
          <Ionicons name="add-circle-outline" size={28} color={colors.green} />
        </Pressable>
        <TextInput
          value={text}
          onChangeText={change}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          multiline
          style={styles.input}
          accessibilityLabel="Message"
        />
        <Pressable
          onPress={send}
          disabled={!canSend}
          style={[styles.send, !canSend && { opacity: 0.4 }]}
          accessibilityRole="button"
          accessibilityLabel="Send"
        >
          <Ionicons name="send" size={18} color={colors.white} />
        </Pressable>
      </View>
    </View>
  );
}

function assetToFile(a: ImagePicker.ImagePickerAsset): LocalFile {
  const video = a.type === 'video';
  const mime = a.mimeType || (video ? 'video/mp4' : 'image/jpeg');
  const ext = mime.split('/')[1]?.replace('quicktime', 'mov').replace('jpeg', 'jpg') || 'jpg';
  return { uri: a.uri, name: a.fileName || `${video ? 'video' : 'photo'}-${Date.now()}.${ext}`, mime, size: a.fileSize };
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.line, paddingBottom: 4 },
  bar: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, paddingHorizontal: spacing.sm, paddingTop: 6 },
  icon: { padding: 4, paddingBottom: 7 },
  input: {
    flex: 1, minHeight: 40, maxHeight: 140, borderRadius: 20, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page,
    paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, fontFamily: font.regular, fontSize: 15.5, color: colors.ink,
  },
  send: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
  picker: { borderBottomWidth: 1, borderBottomColor: colors.line, paddingVertical: 4 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: spacing.md, paddingVertical: 7 },
  pickName: { fontFamily: font.medium, fontSize: 15, color: colors.ink },
  pickTeam: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
  staged: { gap: 6, paddingHorizontal: spacing.sm, paddingTop: 8 },
  stagedItem: {
    flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: colors.line, borderRadius: radius.pill,
    paddingHorizontal: 10, paddingVertical: 5, maxWidth: 220, backgroundColor: colors.page,
  },
  stagedName: { fontFamily: font.regular, fontSize: 13, color: colors.ink2, flexShrink: 1 },
  limit: { fontFamily: font.medium, fontSize: 12.5, color: colors.bad, paddingHorizontal: spacing.md, paddingTop: 6 },
});
