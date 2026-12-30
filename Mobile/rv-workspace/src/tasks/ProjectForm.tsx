/**
 * Start a project or change one (RV web's ProjectForm). The draft is made when
 * the form opens and is never replaced by a refresh. Only changed fields are
 * sent; if someone saved first (409) the draft stays and is sent again only
 * when the person presses Save again.
 */
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, errorMessage, tasksApi, taskToolsApi, type Job } from '../api';
import type { FromTemplate } from '../api/taskTools';
import { useMe } from '../auth/session';
import { newClientId } from '../lib/device';
import {
  fromTemplateWords, LISTS_MAX, MEMBERS_MAX, PROJECT_NAME_MAX, projectBody, projectChanges, projectDraft, projectProblem, rowKey, STAGE_NAME_MAX,
  STAGE_TYPES, STAGES_MAX, starterStages, type ListDraft, type ProjectDraft, type StageDraft,
} from '../lib/projectForm';
import { colors, radius, spacing } from '../theme';
import { Button, Card, Field, Segmented, T } from '../ui';
import { DateField } from '../ui/DateField';
import { FilterSelect } from '../ui/FilterSelect';
import { Avatar, SearchBar } from '../ui/premium';
import { Pressable } from '../ui/selectable';
import { showToast } from '../ui/toast';
import { ColourPicker } from './ColourPicker';
import { JOB_TEMPLATES_KEY, jobKey, JOBS_KEY, PEOPLE_KEY, PROJECT_PICK_KEY } from './keys';

const STATUS = [{ value: 'auto', label: 'From its tasks' }, { value: 'on_track', label: 'On track' }, { value: 'at_risk', label: 'At risk' }, { value: 'late', label: 'Late' }, { value: 'done', label: 'Done' }];

/** Rows that can be renamed, moved up and removed; `extra` draws the rest of a row. */
function Rows<R extends ListDraft>({ rows, onChange, what, max, nameMax, blank, extra }: {
  rows: R[]; onChange: (r: R[]) => void; what: string; max: number; nameMax: number; blank: () => R; extra?: (r: R, set: (p: Partial<R>) => void) => React.ReactNode;
}) {
  const set = (key: string, p: Partial<R>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const up = (i: number) => { const next = [...rows]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; onChange(next); };
  return (
    <View style={{ gap: spacing.md }}>
      {rows.map((r, i) => (
        <View key={r.key} style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm }}>
            <View style={{ flex: 1 }}><Field label={`${what} ${i + 1}`} value={r.name} onChangeText={(name) => set(r.key, { name } as Partial<R>)} maxLength={nameMax} /></View>
            <Pressable disabled={!i} onPress={() => up(i)} accessibilityRole="button" accessibilityLabel={`Move ${r.name || what} up`} style={{ padding: 10, opacity: i ? 1 : 0.3 }}><Ionicons name="arrow-up" size={20} color={colors.ink} /></Pressable>
            <Pressable onPress={() => onChange(rows.filter((x) => x.key !== r.key))} accessibilityRole="button" accessibilityLabel={`Remove ${r.name || what}`} style={{ padding: 10 }}><Ionicons name="trash-outline" size={20} color={colors.bad} /></Pressable>
          </View>
          {extra?.(r, (p) => set(r.key, p))}
        </View>
      ))}
      {rows.length < max ? <Button label={`Add a ${what.toLowerCase()}`} icon="add" onPress={() => onChange([...rows, blank()])} /> : null}
    </View>
  );
}

function Members({ d, onChange }: { d: ProjectDraft; onChange: (ids: string[]) => void }) {
  const [find, setFind] = useState('');
  const people = useQuery({ queryKey: PEOPLE_KEY, queryFn: () => tasksApi.people(), staleTime: 10 * 60_000 });
  const all = (people.data ?? []).filter((p) => p.id !== d.ownerId);
  const shown = find.trim() ? all.filter((p) => `${p.name} ${p.teamLabel}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 8) : all.filter((p) => d.memberIds.includes(p.id));
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">{`Members (${d.memberIds.filter((x) => x !== d.ownerId).length})`}</T>
      <SearchBar value={find} onChange={setFind} placeholder="Find people to add" />
      {people.error && !people.data ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(people.error)}</T> : null}
      {shown.map((p) => {
        const on = d.memberIds.includes(p.id);
        const full = !on && d.memberIds.length >= MEMBERS_MAX;
        return (
          <Pressable key={p.id} disabled={full} onPress={() => onChange(on ? d.memberIds.filter((x) => x !== p.id) : [...d.memberIds, p.id])} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: full }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, opacity: full ? 0.4 : 1 }}>
            <Avatar name={p.name} size={30} />
            <View style={{ flex: 1 }}><T kind="bodyBold">{p.name}</T><T kind="caption">{p.teamLabel}</T></View>
            <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={on ? colors.green : colors.line} />
          </Pressable>
        );
      })}
      <T kind="caption">Members, and the heads of their teams, can read and comment on every task in the project. Who can change a task stays the same.</T>
    </View>
  );
}

export function ProjectForm({ project, canPickOwner, onDone, onCancel, reload }: {
  project?: Job;
  canPickOwner: boolean;
  onDone: (p: Job) => void;
  onCancel: () => void;
  /** Editing: reads the project again after a conflict. */
  reload?: () => Promise<Job | undefined>;
}) {
  const me = useMe();
  const qc = useQueryClient();
  const clientId = useRef(newClientId());
  const [before] = useState(() => projectDraft(project, me.id));
  const [d, setD] = useState(before);
  const [rev, setRev] = useState(project?.rev);
  const [error, setError] = useState('');
  const set = (p: Partial<ProjectDraft>) => setD({ ...d, ...p });
  const people = useQuery({ queryKey: PEOPLE_KEY, queryFn: () => tasksApi.people(), enabled: canPickOwner, staleTime: 10 * 60_000 });
  const templates = useQuery({ queryKey: JOB_TEMPLATES_KEY, queryFn: () => taskToolsApi.jobTemplates(), enabled: !project, retry: 0 });
  const changes = projectChanges(before, d);
  const problem = projectProblem(d);
  const save = useMutation({
    mutationFn: async (): Promise<{ project: Job; fromTemplate?: FromTemplate }> =>
      (project ? { project: await taskToolsApi.updateProject({ id: project.id, rev }, changes as Parameters<typeof taskToolsApi.updateProject>[1]) } : taskToolsApi.createProject(projectBody(d), clientId.current)),
    meta: { haptic: true },
    onSuccess: async (r) => {
      showToast({ text: r.fromTemplate ? fromTemplateWords(r.fromTemplate) : project ? 'Project saved' : 'Project created' });
      qc.setQueryData(jobKey(r.project.id), r.project);
      await Promise.all([qc.invalidateQueries({ queryKey: JOBS_KEY }), qc.invalidateQueries({ queryKey: PROJECT_PICK_KEY }), qc.invalidateQueries({ queryKey: jobKey(r.project.id) })]);
      onDone(r.project);
    },
    onError: async (e) => {
      setError(errorMessage(e));
      if (e instanceof ApiError && e.status === 409 && reload) {
        const now = await reload();
        if (now) setRev(now.rev);
        setError('Someone changed this project just now. What you typed is still here: check it and save again.');
      }
    },
  });
  const nothing = !!project && !Object.keys(changes).length;
  const owners = canPickOwner ? (people.data ?? []).map((p) => ({ value: p.id, label: `${p.name}, ${p.teamLabel}` })) : [];
  return (
    <Card style={{ gap: spacing.lg, borderColor: colors.green }}>
      <T kind="h2">{project ? 'Edit project' : 'New project'}</T>
      <Field label="Project name" value={d.name} onChangeText={(name) => set({ name })} maxLength={PROJECT_NAME_MAX} placeholder="e.g. Diwali 2026 launch" />
      <Field label="Description (optional)" value={d.description} onChangeText={(description) => set({ description })} maxLength={20000} multiline placeholder="What is it for?" />
      <DateField label="Start date" value={d.startOn} onChange={(startOn) => set({ startOn })} max={d.dueOn || undefined} />
      {d.startOn ? <Button label="No start date" variant="ghost" onPress={() => set({ startOn: '' })} /> : null}
      <DateField label="Deadline" value={d.dueOn} onChange={(dueOn) => set({ dueOn })} min={d.startOn || undefined} />
      {d.dueOn ? <Button label="No deadline" variant="ghost" onPress={() => set({ dueOn: '' })} /> : null}
      <View style={{ gap: 6 }}>
        <T kind="label">Owner</T>
        {canPickOwner ? <View style={{ flexDirection: 'row' }}><FilterSelect label="Owner" value={d.ownerId} onChange={(ownerId) => set({ ownerId })} options={owners} /></View>
          : <T>{project ? `${project.owner.name} (only the admin can change the owner)` : 'You (you own the projects you start)'}</T>}
      </View>
      <Members d={d} onChange={(memberIds) => set({ memberIds })} />
      <View style={{ gap: 8 }}><T kind="label">Colour</T><ColourPicker value={d.colour} onChange={(colour) => set({ colour })} /></View>
      {project ? (
        <View style={{ gap: 6 }}><T kind="label">Status</T><View style={{ flexDirection: 'row' }}><FilterSelect label="Status" value={d.statusOverride} onChange={(statusOverride) => set({ statusOverride })} options={STATUS} /></View></View>
      ) : templates.data?.length ? (
        <View style={{ gap: 6 }}><T kind="label">Start from</T><View style={{ flexDirection: 'row' }}><FilterSelect label="Start from" allLabel="A blank project" value={d.templateId} onChange={(templateId) => set({ templateId })} options={templates.data.map((x) => ({ value: x.id, label: x.name }))} /></View></View>
      ) : null}
      {d.templateId ? <T kind="caption">The lists and statuses come from the template. You can change them after the project is made.</T> : (
        <>
          <View style={{ gap: spacing.sm }}>
            <T kind="label">Lists (optional)</T>
            <Rows rows={d.lists} onChange={(lists) => set({ lists })} what="List" max={LISTS_MAX} nameMax={60} blank={() => ({ key: rowKey(), name: '' })} />
          </View>
          <View style={{ gap: spacing.sm }}>
            <T kind="label">Its own statuses (optional)</T>
            {d.stages.length ? (
              <Rows<StageDraft> rows={d.stages} onChange={(stages) => set({ stages })} what="Status" max={STAGES_MAX} nameMax={STAGE_NAME_MAX} blank={() => ({ key: rowKey(), name: '', colour: 'gray', type: 'in_progress' })}
                extra={(r, change) => (
                  <View style={{ gap: spacing.sm, borderRadius: radius.md, backgroundColor: colors.bg, padding: spacing.sm }}>
                    <T kind="caption">Counts as</T>
                    <Segmented value={r.type} onChange={(type) => change({ type })} options={STAGE_TYPES} />
                    <ColourPicker value={r.colour} onChange={(colour) => change({ colour })} />
                  </View>
                )} />
            ) : <><T kind="caption">Without them it uses To do, In progress and Done.</T><Button label="Set its own statuses" onPress={() => set({ stages: starterStages() })} /></>}
          </View>
        </>
      )}
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" style={{ flex: 1 }} disabled={save.isPending} onPress={onCancel} />
        <Button label={nothing ? 'No changes yet' : project ? 'Save' : 'Create project'} variant="primary" style={{ flex: 1 }} loading={save.isPending} disabled={nothing || !!problem} onPress={() => save.mutate()} />
      </View>
    </Card>
  );
}
