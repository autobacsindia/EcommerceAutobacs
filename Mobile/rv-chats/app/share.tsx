/**
 * "Send to…": something shared into RV Chat from another app. Pick a chat and
 * it goes into that chat's typing box as a draft, beside anything already
 * there. Nothing is sent until Send is tapped in the chat. Closing this
 * screen drops the shared item.
 */
import { useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, StyleSheet, TextInput, View } from 'react-native';
import { router, useNavigation } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage } from '../src/api';
import type { Channel, LocalFile } from '../src/api/types';
import { useMe } from '../src/auth/session';
import { channelIcon } from '../src/chat/ChannelRow';
import { useChannels } from '../src/chat/hooks';
import { channelPhoto } from '../src/lib/channels';
import { draftKey, flushDrafts, getDraft, loadDrafts, placeDraft } from '../src/lib/drafts';
import { fileIcon } from '../src/lib/files';
import { forwardTargets } from '../src/lib/forward';
import { keepFiles } from '../src/lib/keptFiles';
import { chatIsUnder, checkFiles, describeShare, fitDraft, joinText } from '../src/share/shared';
import { clearShare, onShare, readShare, setShareOpen } from '../src/share/useShareIn';
import { colors, font, radius, spacing } from '../src/theme';
import { Button, ErrorState, Loading, T } from '../src/ui';
import { Avatar } from '../src/ui/chat';
import { Pressable, Text } from '../src/ui/selectable';

type Item = { text: string; files: LocalFile[]; problems: string[] };

export default function Share() {
  const me = useMe();
  const q = useChannels();
  const nav = useNavigation();
  const [item, setItem] = useState<Item | null>(null);
  const [term, setTerm] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let latest = 0;
    setShareOpen(true);
    const read = () => {
      latest += 1;
      const mine = latest;
      readShare()
        .then(({ text, files, lost }) => {
          const { ok, problems } = checkFiles(files);
          if (lost) problems.push(lost === 1 ? 'One file could not be read. Try sharing it again.' : `${lost} files could not be read. Try sharing them again.`);
          if (mine === latest) setItem({ text, files: ok, problems });
        })
        .catch(() => {
          if (mine === latest) setItem({ text: '', files: [], problems: ['This could not be read. Try sharing it again, or attach it from inside the chat.'] });
        });
    };
    read();
    // Something else shared while this is still open: that one takes its place.
    const stop = onShare(read);
    return () => {
      latest = -1;
      stop();
      setShareOpen(false);
      clearShare();
    };
  }, []);

  const chats = useMemo(() => forwardTargets(q.data ?? [], term).filter((c) => c.canPost !== false), [q.data, term]);

  const pick = async (c: Channel) => {
    if (busy || !item) return;
    setBusy(true);
    try {
      await loadDrafts();
      const key = draftKey(me.userId, c.id);
      const had = getDraft(key);
      const { fit, problems } = fitDraft(had?.files ?? [], item.files);
      if (!fit.length && !item.text) {
        Alert.alert('Not added', `${c.name} already has files waiting to be sent. ${problems.join(' ')}`);
        return;
      }
      // Our own copies: the shared ones sit in the cache and go when this screen closes.
      const files = await keepFiles(fit);
      if (!files) {
        Alert.alert('Not added', 'The files could not be copied. Free some space on this phone and share them again.');
        return;
      }
      placeDraft(key, { ...had, text: joinText(had?.text ?? '', item.text), files: [...(had?.files ?? []), ...files], mentions: had?.mentions ?? [] });
      await flushDrafts();
      const there = chatIsUnder(nav.getState()?.routes, c.id);
      router.dismiss();
      if (!there) router.push({ pathname: '/chat/[id]', params: { id: c.id } });
      if (problems.length) Alert.alert('Some files were left out', problems.join('\n'));
    } catch (e) {
      Alert.alert('Not added', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!item) return <Loading label="Getting it ready…" />;
  const nothing = !item.text && !item.files.length;
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <View style={styles.head}>
        {nothing ? null : (
          <View style={styles.what} accessible accessibilityLabel={`Sharing ${describeShare(item.text, item.files)}`}>
            <Ionicons name={item.files.length ? fileIcon(item.files[0].mime) : 'chatbox-ellipses-outline'} size={20} color={colors.greenText} />
            <Text style={styles.whatText} numberOfLines={2}>{describeShare(item.text, item.files)}</Text>
          </View>
        )}
        {item.problems.map((p, i) => <T key={i} kind="small" style={{ color: colors.bad }}>{p}</T>)}
        {nothing ? null : (
          <>
            <TextInput
              value={term}
              onChangeText={setTerm}
              placeholder="Search chats"
              placeholderTextColor={colors.muted}
              style={styles.input}
              autoCorrect={false}
              accessibilityLabel="Search chats"
            />
            <T kind="small">Choose a chat. You can add a message before you send it.</T>
          </>
        )}
      </View>
      {nothing ? (
        <View style={{ padding: spacing.lg, gap: spacing.md }}>
          {item.problems.length ? null : <T>There is nothing here to send.</T>}
          <Button label="Close" onPress={() => router.dismiss()} />
        </View>
      ) : q.isPending ? <Loading /> : q.isError && !q.data ? (
        <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>
      ) : (
        <FlatList
          data={chats}
          keyExtractor={(c) => c.id}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<T kind="small" style={{ padding: spacing.lg, textAlign: 'center' }}>No chats found.</T>}
          renderItem={({ item: c }) => (
            <Pressable
              onPress={() => void pick(c)}
              disabled={busy}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.greenSoft }, busy && { opacity: 0.5 }]}
              accessibilityRole="button"
              accessibilityLabel={c.name}
            >
              <Avatar name={c.name} url={channelPhoto(c)} icon={channelIcon(c)} size={40} />
              <Text style={styles.name} numberOfLines={1}>{c.name}</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { padding: spacing.md, gap: 8, borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.bg },
  what: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surface },
  whatText: { flex: 1, fontFamily: font.medium, fontSize: 14.5, color: colors.ink },
  input: {
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 10,
    fontFamily: font.regular, fontSize: 15, color: colors.ink,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 10 },
  name: { flex: 1, fontFamily: font.medium, fontSize: 15.5, color: colors.ink },
});
