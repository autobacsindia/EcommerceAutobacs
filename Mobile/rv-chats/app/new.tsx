/**
 * Start a chat: tap one person for a 1-to-1, or tick several for a group
 * (up to 7 others — the server's limit). Re-opening with the same people
 * returns the existing chat (POST /chat/dm reuses it), never a duplicate.
 */
import { useMemo, useState } from 'react';
import { Alert, FlatList, StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import type { Person } from '../src/api/types';
import { useMe } from '../src/auth/session';
import { usePeople } from '../src/chat/hooks';
import { keys } from '../src/state/keys';
import { colors, font, radius, spacing } from '../src/theme';
import { Button, ErrorState, Loading, T } from '../src/ui';
import { Avatar } from '../src/ui/chat';
import { Pressable, Text } from '../src/ui/selectable';

const MAX_OTHERS = 7;

export default function NewChat() {
  const me = useMe();
  const qc = useQueryClient();
  const q = usePeople();
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const shown = useMemo(() => {
    const t = term.trim().toLowerCase();
    return (q.data ?? []).filter((p) => p.id !== me.userId && (!t || p.name.toLowerCase().includes(t) || (p.teamLabel ?? '').toLowerCase().includes(t)));
  }, [q.data, term, me.userId]);

  const start = async (ids: string[]) => {
    if (!ids.length || busy) return;
    setBusy(true);
    try {
      const channel = await api.openDm(ids);
      await qc.invalidateQueries({ queryKey: keys.channels });
      router.dismiss();
      router.push({ pathname: '/chat/[id]', params: { id: channel.id } });
    } catch (e) {
      Alert.alert('Could not start the chat', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (p: Person) =>
    setPicked((cur) => (cur.includes(p.id) ? cur.filter((x) => x !== p.id) : cur.length >= MAX_OTHERS ? cur : [...cur, p.id]));

  if (q.isPending) return <Loading />;
  if (q.isError) return <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>;

  const grouping = picked.length > 0;
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <View style={styles.head}>
        <TextInput
          value={term}
          onChangeText={setTerm}
          placeholder="Search name or team"
          placeholderTextColor={colors.muted}
          style={styles.input}
          autoCorrect={false}
          accessibilityLabel="Search people"
        />
        {me.canCreateSpace && !grouping ? (
          <Pressable onPress={() => router.replace('/new-space')} style={styles.spaceRow} accessibilityRole="button">
            <Ionicons name="people-circle-outline" size={22} color={colors.greenText} />
            <Text style={styles.spaceText}>New space</Text>
          </Pressable>
        ) : null}
        {!grouping ? (
          <Pressable onPress={() => router.replace('/company-groups')} style={styles.spaceRow} accessibilityRole="button">
            <Ionicons name="business-outline" size={22} color={colors.greenText} />
            <Text style={styles.spaceText}>Company groups</Text>
          </Pressable>
        ) : null}
        <T kind="small">{grouping ? `${picked.length} chosen — tap Start group when ready.` : 'Tap a name to chat, or long-press to pick several for a group.'}</T>
      </View>
      <FlatList
        data={shown}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const on = picked.includes(item.id);
          return (
            <Pressable
              onPress={() => (grouping ? toggle(item) : void start([item.id]))}
              onLongPress={() => toggle(item)}
              style={({ pressed }) => [styles.row, (pressed || on) && { backgroundColor: colors.greenSoft }]}
              accessibilityRole={grouping ? 'checkbox' : 'button'}
              accessibilityState={grouping ? { checked: on } : undefined}
            >
              <Avatar name={item.name} url={item.avatarUrl} size={40} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.team}>{[item.teamLabel, item.isHead ? 'Head' : null, item.status?.text].filter(Boolean).join(' · ')}</Text>
              </View>
              {grouping ? <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={on ? colors.green : colors.line} /> : null}
            </Pressable>
          );
        }}
      />
      {grouping ? (
        <View style={styles.foot}>
          <Button label={picked.length === 1 ? 'Start chat' : `Start group (${picked.length + 1} people)`} variant="primary" loading={busy} onPress={() => void start(picked)} />
        </View>
      ) : null}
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
  name: { fontFamily: font.medium, fontSize: 15.5, color: colors.ink },
  team: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
  foot: { padding: spacing.md, borderTopWidth: 1, borderTopColor: colors.line },
  spaceRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 4 },
  spaceText: { fontFamily: font.bold, fontSize: 15, color: colors.greenText },
});
