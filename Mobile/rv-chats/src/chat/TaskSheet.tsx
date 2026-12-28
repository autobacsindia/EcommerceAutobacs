/**
 * "Make a task" from a message: a short form into the staff Tasks list (the same
 * one as the RV web panel and RV Workspace). For more — steps, followers, files —
 * open the task there. One clientId per form, so trying again after a lost
 * answer never makes a second task.
 */
import { useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../api';
import type { Message, TaskPerson } from '../api/types';
import { newClientId } from '../lib/ids';
import { DEFAULT_RULES, dueChoices, istToday, NOTES_MAX, taskFrom, TITLE_MAX, TITLE_MIN, type Priority } from '../lib/makeTask';
import { colors, font, radius, spacing } from '../theme';
import { Button, Loading, T } from '../ui';
import { Avatar } from '../ui/chat';
import { Sheet } from '../ui/Sheet';
import { successHaptic } from './haptics';
import { Pressable, Text } from '../ui/selectable';

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'urgent', label: 'Urgent' },
  { value: 'high', label: 'High' },
  { value: 'normal', label: 'Normal' },
  { value: 'low', label: 'Low' },
];
const TEN_MIN = 10 * 60_000;

export function TaskSheet({ m, meId, onClose }: { m: Message; meId: string; onClose: () => void }) {
  const [start] = useState(() => ({ ...taskFrom(m), clientId: newClientId() }));
  const [title, setTitle] = useState(start.title);
  const [notes, setNotes] = useState(start.notes);
  const [priority, setPriority] = useState<Priority>('normal');
  const [dueOn, setDueOn] = useState<string | null>(null);
  const [who, setWho] = useState<TaskPerson | null>(null); // null = me
  const [choosing, setChoosing] = useState(false);
  const [term, setTerm] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const people = useQuery({ queryKey: ['task-people'], queryFn: () => api.taskPeople(), enabled: choosing, staleTime: TEN_MIN });
  const rules = useQuery({ queryKey: ['task-rules'], queryFn: () => api.taskRules(), staleTime: TEN_MIN });
  const days = dueChoices(istToday(), priority, rules.data ?? DEFAULT_RULES);
  // A day this priority does not allow (or yesterday's "today") is not kept.
  const due = days.some((d) => d.value === dueOn) ? dueOn : null;

  const shown = useMemo(() => {
    const t = term.trim().toLowerCase();
    return (people.data ?? []).filter((p) => p.id !== meId && (!t || `${p.name} ${p.teamLabel ?? ''}`.toLowerCase().includes(t)));
  }, [people.data, term, meId]);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const task = await api.makeTask({ title: title.trim(), description: notes.trim(), priority, dueOn: due, assigneeIds: [who?.id ?? meId], clientId: start.clientId });
      successHaptic();
      onClose();
      Alert.alert('Task created', `${task.code} is with ${who ? who.name : 'you'}. Open Tasks in RV Workspace or the RV website to follow it.`);
    } catch (e) {
      setProblem(errorMessage(e));
      setBusy(false);
    }
  };

  if (choosing) {
    const pick = (p: TaskPerson | null) => {
      setWho(p);
      setChoosing(false);
      setTerm('');
    };
    return (
      <Sheet title="Who does it" onClose={() => setChoosing(false)}>
        <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.sm }}>
          <TextInput value={term} onChangeText={setTerm} placeholder="Search people" placeholderTextColor={colors.muted} style={styles.input} autoCorrect={false} accessibilityLabel="Search people" />
        </View>
        <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
          <PersonRow name="Me" on={!who} onPress={() => pick(null)} />
          {people.isPending ? <Loading /> : people.isError && !people.data ? (
            <T kind="small" style={{ color: colors.bad, padding: spacing.lg }}>{errorMessage(people.error)}</T>
          ) : shown.map((p) => <PersonRow key={p.id} name={p.name} team={p.teamLabel} on={who?.id === p.id} onPress={() => pick(p)} />)}
        </ScrollView>
      </Sheet>
    );
  }

  return (
    <Sheet title="Make a task" onClose={onClose}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <T kind="label">Task</T>
        <TextInput value={title} onChangeText={setTitle} placeholder="What needs to be done?" placeholderTextColor={colors.muted} style={styles.input} maxLength={TITLE_MAX} multiline submitBehavior="blurAndSubmit" accessibilityLabel="Task" />
        <T kind="label">Notes</T>
        <TextInput value={notes} onChangeText={setNotes} placeholder="Optional" placeholderTextColor={colors.muted} style={[styles.input, styles.notes]} maxLength={NOTES_MAX} multiline accessibilityLabel="Notes" />
        <T kind="label">Who does it</T>
        <Pressable onPress={() => setChoosing(true)} style={[styles.input, styles.who]} accessibilityRole="button" accessibilityLabel={`Who does it: ${who?.name ?? 'Me'}. Change`}>
          <Text style={styles.name} numberOfLines={1}>{who?.name ?? 'Me'}</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
        <T kind="label">Priority</T>
        <View style={styles.chips}>
          {PRIORITIES.map((p) => <Chip key={p.value} label={p.label} on={p.value === priority} onPress={() => setPriority(p.value)} />)}
        </View>
        <T kind="label">Due</T>
        <View style={styles.chips}>
          {days.map((d) => <Chip key={d.label} label={d.label} on={d.value === due} onPress={() => setDueOn(d.value)} />)}
        </View>
        {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
        <Button label="Create task" variant="primary" loading={busy} disabled={title.trim().length < TITLE_MIN} onPress={() => void create()} />
      </ScrollView>
    </Sheet>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, on && styles.chipOn]} accessibilityRole="radio" accessibilityState={{ selected: on }}>
      <Text style={[styles.chipText, on && { color: colors.onPrimary }]}>{label}</Text>
    </Pressable>
  );
}

function PersonRow({ name, team, on, onPress }: { name: string; team?: string | null; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.greenSoft }]} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={name}>
      <Avatar name={name} size={36} />
      <View style={{ flex: 1 }}>
        <Text style={styles.name} numberOfLines={1}>{name}</Text>
        {team ? <T kind="small">{team}</T> : null}
      </View>
      {on ? <Ionicons name="checkmark-circle" size={22} color={colors.green} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: 8 },
  input: {
    backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10,
    fontFamily: font.regular, fontSize: 15, color: colors.ink,
  },
  notes: { minHeight: 64, maxHeight: 140, textAlignVertical: 'top' },
  who: { flexDirection: 'row', alignItems: 'center' },
  name: { flex: 1, fontFamily: font.medium, fontSize: 15, color: colors.ink },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: colors.surface },
  chipOn: { backgroundColor: colors.green, borderColor: colors.green },
  chipText: { fontFamily: font.medium, fontSize: 13.5, color: colors.ink },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 9 },
});
