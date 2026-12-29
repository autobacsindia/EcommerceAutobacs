/**
 * One WhatsApp message, as RV web's Bubble shows it: who wrote it (AI marked),
 * a draft / not-delivered tag, the photo, the text, "Translate" (the English is
 * kept on the message by the server, so it is never paid for twice), the note
 * and the time.
 *
 * Photos come from our API with this person's sign-in, never Waplify's link.
 * Documents (PDF, Word, Excel…) open in the phone's own viewer. Voice notes and
 * videos need a player the app does not have: a line says to open RV web.
 */
import { useState } from 'react';
import { ActivityIndicator, Image, Modal, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, gtmApi, type ChatDetail, type ChatMessage } from '../api';
import { formatTime } from '../lib/dates';
import { downloadToCache } from '../files/download';
import { openDocument } from '../lib/openPdf';
import { bubbleTone, canTranslate, isAiMessage, mediaKind, mediaNote, messageBody, openableFile, senderLabel, stateTag } from '../lib/whatsapp';
import { colors, radius, spacing } from '../theme';
import { Button, T } from '../ui';
import { waChatKey } from './keys';
import { Pressable } from '../ui/selectable';

function ChatPhoto({ phone, m }: { phone: string; m: ChatMessage }) {
  const src = useQuery({ queryKey: [...waChatKey(phone), 'media', m.id], queryFn: () => gtmApi.mediaSource(phone, m.id), staleTime: 30 * 60_000 });
  const [broken, setBroken] = useState(false);
  const [big, setBig] = useState(false);
  if (broken || src.error) return <T kind="caption">This photo could not be loaded here. Open the chat on RV web or in Waplify to see it.</T>;
  if (!src.data) return <View style={{ width: 200, height: 150, borderRadius: radius.sm, backgroundColor: colors.line }} />;
  const label = m.dir === 'in' ? 'Photo from the customer' : 'Photo you sent';
  return (
    <>
      <Pressable onPress={() => setBig(true)} accessibilityRole="imagebutton" accessibilityLabel={`${label}. Tap to enlarge.`}>
        <Image source={src.data} onError={() => setBroken(true)} resizeMode="cover" accessibilityIgnoresInvertColors
          style={{ width: 220, height: 165, borderRadius: radius.sm, backgroundColor: colors.line }} />
      </Pressable>
      <Modal visible={big} transparent animationType="fade" onRequestClose={() => setBig(false)}>
        <Pressable onPress={() => setBig(false)} accessibilityRole="button" accessibilityLabel="Close the photo"
          style={{ flex: 1, backgroundColor: colors.cam, alignItems: 'center', justifyContent: 'center', padding: spacing.md }}>
          <Image source={src.data} resizeMode="contain" style={{ width: '100%', height: '80%' }} accessibilityLabel={label} />
          <T kind="small" style={{ color: colors.camText, marginTop: spacing.sm }}>Tap anywhere to close</T>
        </Pressable>
      </Modal>
    </>
  );
}

function ChatFile({ phone, m, file }: { phone: string; m: ChatMessage; file: { mime: string; name: string } }) {
  const open = useMutation({
    mutationFn: async () => {
      const src = await gtmApi.mediaSource(phone, m.id);
      await openDocument(await downloadToCache(src.uri, src.headers, file.name), 'WhatsApp file', file.mime);
    },
  });
  return (
    <View style={{ gap: 4 }}>
      <Button label={file.mime === 'application/pdf' ? 'Open PDF' : 'Open file'} icon="document-outline" loading={open.isPending} onPress={() => open.mutate()} />
      {open.error ? <T kind="caption" style={{ color: colors.bad }}>This file could not be opened. Check your connection and try again, or open the chat in Waplify.</T> : null}
    </View>
  );
}

function Translate({ phone, m }: { phone: string; m: ChatMessage }) {
  const qc = useQueryClient();
  const [english, setEnglish] = useState(false);
  const run = useMutation({
    mutationFn: () => gtmApi.translateMessage(phone, m.id),
    onSuccess: (res) => {
      if ('alreadyEnglish' in res) { setEnglish(true); return; }
      qc.setQueryData<ChatDetail>(waChatKey(phone), (old) => (old
        ? { ...old, messages: old.messages.map((x) => (x.id === m.id ? { ...x, translation: res.translation } : x)) }
        : old));
    },
  });
  if (m.translation) {
    return (
      <View style={{ marginTop: 4, paddingTop: 4, borderTopWidth: 1, borderTopColor: colors.line, gap: 2 }}>
        <T kind="caption">English{m.translation.language ? ` (from ${m.translation.language})` : ''}</T>
        <T selectable>{m.translation.text}</T>
      </View>
    );
  }
  if (!canTranslate(m)) return null;
  if (english) return <T kind="caption">Already in English.</T>;
  return (
    <View>
      <Pressable onPress={() => run.mutate()} disabled={run.isPending} hitSlop={8} accessibilityRole="button" accessibilityLabel="Translate this message to English"
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingVertical: 2 }}>
        {run.isPending ? <ActivityIndicator size="small" color={colors.info} /> : <Ionicons name="language-outline" size={14} color={colors.info} />}
        <T kind="caption" style={{ color: colors.info }}>{run.isPending ? 'Translating…' : 'Translate'}</T>
      </Pressable>
      {run.error ? <T kind="caption" style={{ color: colors.bad }}>{errorMessage(run.error)}</T> : null}
    </View>
  );
}

const TONE = {
  in: { bg: colors.card, border: colors.line, fg: colors.ink },
  sent: { bg: colors.greenSoft, border: colors.greenSoft, fg: colors.ink },
  bad: { bg: colors.badSoft, border: colors.bad, fg: colors.bad },
  draft: { bg: colors.warnSoft, border: colors.warn, fg: colors.ink },
} as const;

export function ChatBubble({ m, phone, assistantName, showSender }: { m: ChatMessage; phone: string; assistantName: string; showSender: boolean }) {
  const mine = m.dir === 'out';
  const tone = TONE[bubbleTone(m)];
  const tag = stateTag(m);
  const kind = mediaKind(m);
  const file = openableFile(m);
  const body = messageBody(m);
  return (
    <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '86%' }}>
      <View style={{
        backgroundColor: tone.bg, borderWidth: 1, borderColor: tone.border, borderStyle: bubbleTone(m) === 'draft' ? 'dashed' : 'solid',
        borderRadius: radius.lg, ...(mine ? { borderBottomRightRadius: 4 } : { borderBottomLeftRadius: 4 }),
        paddingHorizontal: 10, paddingVertical: 7, gap: 4,
      }}>
        {showSender || tag || m.template ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {isAiMessage(m) ? (
              <View style={{ backgroundColor: colors.purple, borderRadius: 4, paddingHorizontal: 5 }} accessibilityLabel="Written by the AI, not by a person">
                <T kind="caption" style={{ color: colors.onPrimary }}>AI</T>
              </View>
            ) : null}
            <T kind="label" style={{ color: colors.muted }}>{senderLabel(m, assistantName)}{m.template ? ' · template' : ''}</T>
            {tag ? <T kind="caption" style={{ color: tone.fg === colors.bad ? colors.bad : colors.warn }}>{tag}</T> : null}
          </View>
        ) : null}
        {kind === 'image' ? <ChatPhoto phone={phone} m={m} /> : null}
        {file ? <ChatFile phone={phone} m={m} file={file} /> : null}
        {kind && kind !== 'image' && !file ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name={kind === 'audio' ? 'mic-outline' : kind === 'video' ? 'videocam-outline' : 'document-outline'} size={16} color={colors.muted} />
            <T kind="small" style={{ flexShrink: 1 }}>{mediaNote(kind)}</T>
          </View>
        ) : null}
        {body ? <T selectable style={{ color: tone.fg }}>{body}</T> : null}
        <Translate phone={phone} m={m} />
        {m.note ? <T kind="caption">{m.note}</T> : null}
        <T kind="caption" style={{ alignSelf: 'flex-end' }}>{formatTime(m.at)}</T>
      </View>
    </View>
  );
}
