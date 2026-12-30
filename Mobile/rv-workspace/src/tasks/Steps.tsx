/**
 * A task's checklist: tick, add, rename, remove, and turn a step into a
 * sub-task. Ticking goes by `can.status` (the people doing it), changing the
 * list by `can.checklist`: the server's own two rules.
 */
import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { tasksApi, type Task } from '../api';
import type { ChecklistItem } from '../api/tasks';
import { newClientId } from '../lib/device';
import { colors, font, spacing } from '../theme';
import { Button, Card, T } from '../ui';
import { ProgressBar, SectionTitle } from '../ui/premium';
import { Pressable } from '../ui/selectable';
import { showToast } from '../ui/toast';

const box = { flex: 1, fontFamily: font.regular, fontSize: 15, color: colors.ink, paddingVertical: 6 } as const;

export function Steps({ t, onSaved, onFail }: { t: Task; onSaved: (next: Task) => Promise<void>; onFail: (e: unknown) => void }) {
  const [step, setStep] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState('');
  // One id per step being written or moved: a retry never adds it twice.
  const clientId = useRef(newClientId());
  const live = t.bucket !== 'archived';
  const canTick = live && t.can.status;
  const canChange = live && t.can.checklist;
  const run = useMutation({
    mutationFn: ({ fn }: { fn: () => Promise<Task>; id?: string; done?: () => void }) => fn(),
    meta: { haptic: true },
    onSuccess: async (next, { done }) => { clientId.current = newClientId(); done?.(); await onSaved(next); },
    onError: onFail,
  });
  if (!t.checklistItems.length && !canChange) return null;
  const add = () => { const text = step.trim(); if (text && !run.isPending) run.mutate({ fn: () => tasksApi.addStep(t.id, text, clientId.current), done: () => setStep('') }); };
  const close = () => setOpen(null);
  const row = (c: ChecklistItem) => (
    <View key={c.id} style={{ opacity: run.isPending && run.variables?.id === c.id ? 0.5 : 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Pressable
          disabled={!canTick || run.isPending}
          onPress={() => run.mutate({ id: c.id, fn: () => tasksApi.tickStep(t.id, c.id, !c.done) })}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: c.done, disabled: !canTick }}
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 8 }}
        >
          <Ionicons name={c.done ? 'checkbox' : 'square-outline'} size={22} color={c.done ? colors.green : colors.muted} />
          <T style={[{ flex: 1 }, c.done && { textDecorationLine: 'line-through', color: colors.muted }]}>{c.text}</T>
        </Pressable>
        {canChange ? (
          <Pressable onPress={() => { setName(c.text); setOpen(open === c.id ? null : c.id); }} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Change the step ${c.text}`} style={{ padding: 6 }}>
            <Ionicons name="ellipsis-horizontal" size={18} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {open === c.id && canChange ? (
        <View style={{ gap: spacing.sm, paddingBottom: spacing.sm }}>
          <TextInput value={name} onChangeText={setName} maxLength={200} accessibilityLabel="Step name" style={{ ...box, flex: 0, borderBottomWidth: 1, borderBottomColor: colors.line }} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            <Button label="Rename" disabled={run.isPending || !name.trim() || name.trim() === c.text} onPress={() => run.mutate({ id: c.id, fn: () => tasksApi.renameStep(t.id, c.id, name.trim()), done: close })} />
            {t.can.subtask && !c.done ? (
              <Button label="Make it a sub-task" disabled={run.isPending} onPress={() => run.mutate({ id: c.id, fn: () => tasksApi.stepToSubtask(t.id, c.id, clientId.current), done: () => { close(); showToast({ text: 'The step is a sub-task now' }); } })} />
            ) : null}
            <Button label="Remove" variant="danger" disabled={run.isPending} onPress={() => run.mutate({ id: c.id, fn: () => tasksApi.removeStep(t.id, c.id), done: close })} />
          </View>
        </View>
      ) : null}
    </View>
  );
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionTitle title="Steps" count={t.checklist.total || undefined} />
      <Card style={{ gap: 4 }}>
        {t.checklist.total ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <ProgressBar value={t.checklist.done / t.checklist.total} />
            <T kind="caption">{`${t.checklist.done}/${t.checklist.total}`}</T>
          </View>
        ) : null}
        {t.checklistItems.map(row)}
        {canChange && t.checklistItems.length < 30 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingTop: 4 }}>
            <Ionicons name="add" size={22} color={colors.green} />
            <TextInput value={step} onChangeText={setStep} placeholder="Add a step" placeholderTextColor={colors.muted} maxLength={200} editable={!run.isPending} onSubmitEditing={add} returnKeyType="done" style={box} accessibilityLabel="Add a step" />
          </View>
        ) : null}
      </Card>
    </View>
  );
}
