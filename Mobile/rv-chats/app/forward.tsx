/**
 * Forward a message (long-press → Forward), WhatsApp-style: pick up to
 * MAX_FORWARD chats, then Send. Each copy is marked "Forwarded" by the server
 * (POST /chat/messages/:id/forward), files are copied, mentions are not — a
 * forward never pings the people the original pinged.
 *
 * One clientId per message and target, made once per screen, so a double-tap on Send or a
 * retry after a dropped connection gives one copy per chat, never two.
 */
import { useMemo, useRef, useState } from 'react';
import { Alert, FlatList, StyleSheet, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { channelIcon } from '../src/chat/ChannelRow';
import { useChannels } from '../src/chat/hooks';
import { channelPhoto } from '../src/lib/channels';
import { forwardTargets, MAX_FORWARD } from '../src/lib/forward';
import { forwardIds } from '../src/lib/select';
import { newClientId } from '../src/lib/ids';
import { keys } from '../src/state/keys';
import { colors, font, radius, spacing } from '../src/theme';
import { Button, ErrorState, Loading, T } from '../src/ui';
import { Avatar } from '../src/ui/chat';
import { Pressable, Text } from '../src/ui/selectable';

export default function Forward() {
  const { msg } = useLocalSearchParams<{ msg: string }>();
  // One message, or several chosen together (sent in the order they were written).
  const messageIds = useMemo(() => forwardIds(msg), [msg]);
  const qc = useQueryClient();
  const q = useChannels();
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const ids = useRef(new Map<string, string>());
  const clientIdFor = (messageId: string, channelId: string) => {
    const key = `${messageId}>${channelId}`;
    let id = ids.current.get(key);
    if (!id) {
      id = newClientId();
      ids.current.set(key, id);
    }
    return id;
  };

  const shown = useMemo(() => forwardTargets(q.data ?? [], term), [q.data, term]);

  const toggle = (id: string) =>
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= MAX_FORWARD ? cur : [...cur, id]));

  const send = async () => {
    if (!picked.length || busy || !messageIds.length) return;
    setBusy(true);
    const results = await Promise.allSettled(picked.map(async (c) => {
      // One after another inside a chat, so they arrive in order. A retry repeats the ones already there harmlessly.
      for (const m of messageIds) await api.forward(m, c, clientIdFor(m, c));
    }));
    setBusy(false);
    void qc.invalidateQueries({ queryKey: keys.channels });
    const failed = picked.filter((_, i) => results[i].status === 'rejected');
    if (failed.length) {
      // Keep only the ones that failed ticked; Send again retries just those (same clientIds).
      setPicked(failed);
      const first = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      Alert.alert(
        failed.length === picked.length ? 'Not forwarded' : `Forwarded to ${picked.length - failed.length}, not to ${failed.length}`,
        `${errorMessage(first?.reason)}\nTap Send to try again.`,
      );
      return;
    }
    router.dismiss();
    if (picked.length === 1) router.push({ pathname: '/chat/[id]', params: { id: picked[0] } });
  };

  if (q.isPending) return <Loading />;
  if (q.isError && !q.data) return <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>;

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <View style={styles.head}>
        <TextInput
          value={term}
          onChangeText={setTerm}
          placeholder="Search chats"
          placeholderTextColor={colors.muted}
          style={styles.input}
          autoCorrect={false}
          accessibilityLabel="Search chats"
        />
        <T kind="small">{picked.length ? `${picked.length} of ${MAX_FORWARD} chosen` : `${messageIds.length > 1 ? `${messageIds.length} messages. ` : ''}Choose up to ${MAX_FORWARD} chats.`}</T>
      </View>
      <FlatList
        data={shown}
        keyExtractor={(c) => c.id}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const on = picked.includes(item.id);
          const full = !on && picked.length >= MAX_FORWARD;
          return (
            <Pressable
              onPress={() => toggle(item.id)}
              disabled={full}
              style={({ pressed }) => [styles.row, (pressed || on) && { backgroundColor: colors.greenSoft }, full && { opacity: 0.45 }]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: full }}
              accessibilityLabel={item.name}
            >
              <Avatar name={item.name} url={channelPhoto(item)} icon={channelIcon(item)} size={40} />
              <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
              <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={on ? colors.green : colors.line} />
            </Pressable>
          );
        }}
      />
      <View style={styles.foot}>
        <Button
          label={picked.length > 1 ? `Send to ${picked.length} chats` : 'Send'}
          variant="primary"
          loading={busy}
          disabled={!picked.length}
          onPress={() => void send()}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { padding: spacing.md, gap: 6, borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.bg },
  input: {
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 10,
    fontFamily: font.regular, fontSize: 15, color: colors.ink,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 10 },
  name: { flex: 1, fontFamily: font.medium, fontSize: 15.5, color: colors.ink },
  foot: { padding: spacing.md, borderTopWidth: 1, borderTopColor: colors.line },
});
