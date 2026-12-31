/**
 * Add people to a custom group (Chat info → Add people). Only shown to whoever
 * may manage the group (the admin, or its creator); the server checks again.
 */
import { useMemo, useState } from 'react';
import { Alert, FlatList, StyleSheet, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../src/api';
import { usePeople } from '../../src/chat/hooks';
import { keys } from '../../src/state/keys';
import { colors, font, radius, spacing } from '../../src/theme';
import { Button, ErrorState, Loading, T } from '../../src/ui';
import { Avatar } from '../../src/ui/chat';
import { Pressable, Text } from '../../src/ui/selectable';

export default function AddMembers() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const people = usePeople();
  const members = useQuery({ queryKey: keys.members(id), queryFn: () => api.members(id) });
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const shown = useMemo(() => {
    const inside = new Set((members.data ?? []).map((p) => p.id));
    const t = term.trim().toLowerCase();
    return (people.data ?? []).filter((p) => !inside.has(p.id) && (!t || p.name.toLowerCase().includes(t) || (p.teamLabel ?? '').toLowerCase().includes(t)));
  }, [people.data, members.data, term]);

  const add = async () => {
    if (!picked.length || busy) return;
    setBusy(true);
    try {
      const list = await api.addMembers(id, picked);
      qc.setQueryData(keys.members(id), list);
      void qc.invalidateQueries({ queryKey: keys.channels });
      void qc.invalidateQueries({ queryKey: keys.groupSettings(id) });
      router.back();
    } catch (e) {
      Alert.alert('Not added', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (people.isPending || members.isPending) return <Loading />;
  const err = (people.isError && !people.data && people.error) || (members.isError && !members.data && members.error);
  if (err) {
    return (
      <View style={{ padding: spacing.lg }}>
        <ErrorState message={errorMessage(err)} onRetry={() => void Promise.all([people.refetch(), members.refetch()])} />
      </View>
    );
  }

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
        <T kind="small">{picked.length ? `${picked.length} chosen` : 'Tap the people to add.'}</T>
      </View>
      <FlatList
        data={shown}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={<T kind="small" style={{ padding: spacing.lg }}>Everyone is already in this group.</T>}
        renderItem={({ item }) => {
          const on = picked.includes(item.id);
          return (
            <Pressable
              onPress={() => setPicked((cur) => (on ? cur.filter((x) => x !== item.id) : [...cur, item.id]))}
              style={({ pressed }) => [styles.row, (pressed || on) && { backgroundColor: colors.greenSoft }]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={item.name}
            >
              <Avatar name={item.name} url={item.avatarUrl} size={40} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.team}>{[item.teamLabel, item.isHead ? 'Head' : null].filter(Boolean).join(' · ')}</Text>
              </View>
              <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={on ? colors.green : colors.line} />
            </Pressable>
          );
        }}
      />
      <View style={styles.foot}>
        <Button label={picked.length ? `Add ${picked.length}` : 'Add'} variant="primary" loading={busy} disabled={!picked.length} onPress={() => void add()} />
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
  name: { fontFamily: font.medium, fontSize: 15.5, color: colors.ink },
  team: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
  foot: { padding: spacing.md, borderTopWidth: 1, borderTopColor: colors.line },
});
