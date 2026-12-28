/**
 * New space (admins and team heads — the server checks Me.canCreateSpace
 * again): a name, an optional description, and who is in it. You are always
 * in it. Opens the new space when created.
 */
import { useMemo, useState } from 'react';
import { Alert, FlatList, StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { useMe } from '../src/auth/session';
import { usePeople } from '../src/chat/hooks';
import { spaceNameProblem } from '../src/lib/channels';
import { keys } from '../src/state/keys';
import { colors, font, radius, spacing } from '../src/theme';
import { Button, ErrorState, Loading, T } from '../src/ui';
import { Avatar } from '../src/ui/chat';
import { Pressable, Text } from '../src/ui/selectable';

export default function NewSpace() {
  const me = useMe();
  const qc = useQueryClient();
  const people = usePeople();
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const shown = useMemo(() => {
    const t = term.trim().toLowerCase();
    return (people.data ?? []).filter((p) => p.id !== me.userId && (!t || p.name.toLowerCase().includes(t) || (p.teamLabel ?? '').toLowerCase().includes(t)));
  }, [people.data, term, me.userId]);

  const problem = spaceNameProblem(name);
  const create = async () => {
    if (problem || busy) return;
    setBusy(true);
    try {
      const space = await api.createSpace({ name: name.trim(), ...(about.trim() ? { description: about.trim() } : {}), memberIds: picked });
      await qc.invalidateQueries({ queryKey: keys.channels });
      router.dismiss();
      router.push({ pathname: '/chat/[id]', params: { id: space.id } });
    } catch (e) {
      Alert.alert('Space not created', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!me.canCreateSpace) {
    return <View style={{ padding: spacing.lg }}><T>Only admins and team heads can create spaces.</T></View>;
  }
  if (people.isPending) return <Loading />;
  if (people.isError && !people.data) return <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(people.error)} onRetry={() => void people.refetch()} /></View>;

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <View style={styles.head}>
        <TextInput value={name} onChangeText={setName} placeholder="Space name, e.g. Delhi Installs" placeholderTextColor={colors.muted} style={styles.input} maxLength={60} autoCapitalize="words" accessibilityLabel="Space name" />
        <TextInput value={about} onChangeText={setAbout} placeholder="What is it for? (optional)" placeholderTextColor={colors.muted} style={styles.input} maxLength={1000} accessibilityLabel="Description" />
        <TextInput value={term} onChangeText={setTerm} placeholder="Search people to add" placeholderTextColor={colors.muted} style={styles.input} autoCorrect={false} accessibilityLabel="Search people" />
        <T kind="small">{picked.length ? `${picked.length} people + you` : 'Tap people to add them (you are in it already).'}</T>
      </View>
      <FlatList
        data={shown}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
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
        {name.trim() && problem ? <T kind="small" style={{ color: colors.bad, marginBottom: 6 }}>{problem}</T> : null}
        <Button label="Create space" variant="primary" loading={busy} disabled={!!problem} onPress={() => void create()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { padding: spacing.md, gap: 8, borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.bg },
  input: {
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 10,
    fontFamily: font.regular, fontSize: 15, color: colors.ink,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 10 },
  name: { fontFamily: font.medium, fontSize: 15.5, color: colors.ink },
  team: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
  foot: { padding: spacing.md, borderTopWidth: 1, borderTopColor: colors.line },
});
