/**
 * Quick add (Todoist-style): type "Call Arjun tomorrow 5pm !high" and the date,
 * time and priority are picked out as you type (lib/quickAdd.ts) — shown as
 * chips you can tap to remove. One-tap Today / Tomorrow / Next week, who does
 * it (you by default), optional steps, and "More details" for the rest (notes,
 * start date, estimate, tags, repeat, order, project, list). Personal keeps it
 * in your private list. One clientId per task being written,
 * so a retry after a lost answer is the same task, never two.
 */
import { useMemo, useRef, useState } from 'react';
import { ScrollView, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, tasksApi, type Assignee } from '../../src/api';
import { useMe } from '../../src/auth/session';
import { newClientId } from '../../src/lib/device';
import { addDays, formatDay, istDate } from '../../src/lib/dates';
import { parseQuickAdd, type Priority } from '../../src/lib/quickAdd';
import { followerCandidates } from '../../src/lib/tasks';
import { DEFAULT_TASK_RULES, dueCheck } from '../../src/lib/taskDueRules';
import { draftProblem, EMPTY_DRAFT, extrasOf } from '../../src/lib/taskDetails';
import { DetailsFields } from '../../src/tasks/DetailsFields';
import { PEOPLE_KEY, TASK_RULES_KEY } from '../../src/tasks/keys';
import { useRefreshTask } from '../../src/tasks/useRefreshTask';
import { colors, font, radius, spacing } from '../../src/theme';
import { Button, Card, Screen, Segmented, T } from '../../src/ui';
import { Avatar, FilterChip, SearchBar } from '../../src/ui/premium';
import { showToast } from '../../src/ui/toast';
import { FeatureScreen } from '../../src/featureFlags';
import { Pressable, Text } from '../../src/ui/selectable';

const PRIORITIES: { value: Priority; label: string; color: string }[] = [
  { value: 'urgent', label: 'Urgent', color: colors.bad },
  { value: 'high', label: 'High', color: colors.orange },
  { value: 'normal', label: 'Normal', color: colors.muted },
  { value: 'low', label: 'Low', color: colors.muted },
];

function Pill({ icon, text, onClear }: { icon: keyof typeof Ionicons.glyphMap; text: string; onClear: () => void }) {
  return (
    <Pressable onPress={onClear} accessibilityRole="button" accessibilityLabel={`${text}. Remove`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.greenSoft, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 }}>
      <Ionicons name={icon} size={13} color={colors.green} />
      <Text style={{ fontFamily: font.bold, fontSize: 12.5, color: colors.green }}>{text}</Text>
      <Ionicons name="close" size={13} color={colors.green} />
    </Pressable>
  );
}

function NewTaskContent() {
  const me = useMe();
  const refresh = useRefreshTask();
  const params = useLocalSearchParams<{ personal?: string; project?: string }>();
  const [personal, setPersonal] = useState(params.personal === '1');
  const [more, setMore] = useState(false);
  const [together, setTogether] = useState(true);
  const [details, setDetails] = useState({ ...EMPTY_DRAFT, projectId: params.project || null });
  const today = istDate();
  const [text, setText] = useState('');
  // Explicit picks win over what the text says; `null` = "use the text", `false` = "cleared".
  const [pickedDate, setPickedDate] = useState<string | null | false>(null);
  const [pickedPriority, setPickedPriority] = useState<Priority | null>(null);
  const [ignoreTime, setIgnoreTime] = useState(false);
  const [people, setPeople] = useState<Assignee[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [find, setFind] = useState('');
  // Followers: kept in the loop (its updates and comments) without doing it.
  const [followers, setFollowers] = useState<Assignee[]>([]);
  const [choosingF, setChoosingF] = useState(false);
  const [findF, setFindF] = useState('');
  const [steps, setSteps] = useState<string[]>([]);
  const [step, setStep] = useState('');
  const clientId = useRef(newClientId());

  const parsed = useMemo(() => parseQuickAdd(text, today), [text, today]);
  const dueOn = pickedDate === false ? null : pickedDate ?? parsed.dueOn;
  const dueTime = ignoreTime || !dueOn ? null : parsed.dueTime;
  const priority = pickedPriority ?? parsed.priority ?? 'normal';
  const title = parsed.title || text.trim();

  const everyone = useQuery({ queryKey: PEOPLE_KEY, queryFn: () => tasksApi.people(), enabled: choosing || choosingF, staleTime: 10 * 60_000 });
  // Someone doing it already hears about it (and with nobody picked, that is me).
  const doing = people.length ? people : [{ id: me.id }];
  const followerMatches = followerCandidates(everyone.data ?? [], doing)
    .filter((p) => `${p.name} ${p.teamLabel}`.toLowerCase().includes(findF.trim().toLowerCase())).slice(0, 8);
  const followerIds = followerCandidates(followers, doing).map((p) => p.id);
  const matches = (everyone.data ?? []).filter((p) => p.id !== me.id && `${p.name} ${p.teamLabel}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 8);

  const create = useMutation({
    mutationFn: () => tasksApi.create({
      ...extrasOf(personal ? { ...details, projectId: null, projectListId: null, listId: null } : details),
      title, dueOn, dueTime, priority, clientId: clientId.current,
      ...(personal ? { personal: true } : {
        ...(people.length ? { assigneeIds: people.map((p) => p.id), ...(people.length > 1 ? { shared: together } : {}) } : {}),
        ...(followerIds.length ? { followerIds } : {}),
      }),
      ...(steps.length ? { checklist: steps } : {}),
    }),
    meta: { haptic: true },
    onSuccess: async (t) => {
      await refresh(t);
      showToast({
        text: `${t.code} created${people.length && !personal ? ` for ${people.map((p) => p.name.split(' ')[0]).join(', ')}` : ''}`,
        action: { label: 'Open', run: () => router.push({ pathname: '/tasks/[id]', params: { id: t.id } }) },
      });
      router.back();
    },
  });

  const quickDates: { label: string; value: string | false }[] = [
    { label: 'Today', value: today },
    { label: 'Tomorrow', value: addDays(today, 1) },
    { label: 'Next week', value: addDays(today, ((8 - new Date(`${today}T00:00:00Z`).getUTCDay()) % 7) || 7) },
    { label: 'No date', value: false },
  ];
  // The priority's date limit, checked here so the server's refusal is not the first word.
  const rules = useQuery({ queryKey: TASK_RULES_KEY, queryFn: () => tasksApi.rules(), staleTime: 10 * 60_000 });
  const { tooLate } = dueCheck(dueOn, priority, today, rules.data ?? DEFAULT_TASK_RULES);
  const problem = title.length < 2 ? '' : draftProblem({ ...details, title }, dueOn);
  const ok = title.length >= 2 && !create.isPending && !tooLate && !problem;

  return (
    <Screen>
      <Card style={{ gap: spacing.md }}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="e.g. Call Arjun tomorrow 5pm !high"
          placeholderTextColor={colors.muted}
          autoFocus
          multiline
          maxLength={300}
          style={{ fontFamily: font.bold, fontSize: 18, lineHeight: 24, color: colors.ink, minHeight: 56, textAlignVertical: 'top' }}
          accessibilityLabel="What needs doing"
        />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {dueOn ? <Pill icon="calendar" text={`${dueOn === today ? 'Today' : dueOn === addDays(today, 1) ? 'Tomorrow' : formatDay(dueOn)}${dueTime ? ` ${dueTime}` : ''}`} onClear={() => { setPickedDate(false); setIgnoreTime(true); }} /> : null}
          {priority !== 'normal' ? <Pill icon="flag" text={PRIORITIES.find((p) => p.value === priority)!.label} onClear={() => setPickedPriority('normal')} /> : null}
          {!dueOn && priority === 'normal' ? <T kind="caption">Try “fri 4pm”, “in 3 days”, “25 dec”, “!urgent”.</T> : null}
        </View>
      </Card>

      <T kind="label">When</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {quickDates.map((d) => (
          <FilterChip key={d.label} label={d.label} on={d.value === false ? !dueOn : dueOn === d.value} onPress={() => { setPickedDate(d.value); setIgnoreTime(d.value === false); }} />
        ))}
      </View>

      <T kind="label">Priority</T>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {PRIORITIES.map((p) => <FilterChip key={p.value} label={p.label} on={priority === p.value} onPress={() => setPickedPriority(p.value)} icon="flag-outline" />)}
      </View>
      {tooLate ? <Card style={{ borderColor: colors.bad }}><T style={{ color: colors.bad }}>{tooLate}</T></Card> : null}

      <T kind="label">Who sees it</T>
      <Segmented value={personal ? 'me' : 'team'} onChange={(v) => setPersonal(v === 'me')} options={[{ value: 'team', label: 'Shared' }, { value: 'me', label: 'Only me' }]} />
      {personal ? <T kind="caption">It stays in your private list. Nobody else can open it, not even the admin.</T> : null}

      {personal ? null : <>
      <T kind="label">Who does it</T>
      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {people.length ? people.map((p) => (
            <Pressable key={p.id} onPress={() => setPeople(people.filter((x) => x.id !== p.id))} accessibilityLabel={`${p.name}. Remove`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.bg, borderRadius: radius.pill, paddingRight: 10 }}>
              <Avatar name={p.name} size={26} /><T kind="small">{p.name}</T><Ionicons name="close" size={13} color={colors.muted} />
            </Pressable>
          )) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Avatar name={me.name} size={26} /><T kind="small">Me</T></View>
          )}
          <Pressable onPress={() => setChoosing(!choosing)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 }}>
            <Ionicons name={choosing ? 'chevron-up' : 'person-add-outline'} size={16} color={colors.green} />
            <T kind="label" style={{ color: colors.green }}>{choosing ? 'Done' : 'Give to someone'}</T>
          </Pressable>
        </View>
        {choosing ? (
          <View style={{ gap: 6 }}>
            <SearchBar value={find} onChange={setFind} placeholder="Find a person or team" />
            {everyone.isPending ? <T kind="small">Loading people…</T> : everyone.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(everyone.error)}</T> : (
              <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                {matches.map((p) => {
                  const on = people.some((x) => x.id === p.id);
                  return (
                    <Pressable key={p.id} onPress={() => setPeople(on ? people.filter((x) => x.id !== p.id) : [...people, p])} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
                      <Avatar name={p.name} size={30} />
                      <View style={{ flex: 1 }}><T kind="bodyBold">{p.name}</T><T kind="caption">{p.teamLabel}</T></View>
                      <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={on ? colors.green : colors.line} />
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        ) : null}
      </Card>

      {people.length > 1 ? (
        <>
          <Segmented value={together ? 'one' : 'each'} onChange={(v) => setTogether(v === 'one')} options={[{ value: 'one', label: 'One task together' }, { value: 'each', label: 'A copy each' }]} />
          <T kind="caption">{together ? 'They share one task. When one marks it done, it is done for all.' : 'Each person gets their own task to finish.'}</T>
        </>
      ) : null}

      <T kind="label">{`Followers${followerIds.length ? ` (${followerIds.length})` : ' (optional)'}`}</T>
      <Card style={{ gap: spacing.sm }}>
        <T kind="caption">They get this task’s updates and comments without doing it. Nobody else is told.</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {followers.filter((f) => followerIds.includes(f.id)).map((p) => (
            <Pressable key={p.id} onPress={() => setFollowers(followers.filter((x) => x.id !== p.id))} accessibilityLabel={`${p.name}. Remove follower`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.bg, borderRadius: radius.pill, paddingRight: 10 }}>
              <Avatar name={p.name} size={26} /><T kind="small">{p.name}</T><Ionicons name="close" size={13} color={colors.muted} />
            </Pressable>
          ))}
          <Pressable onPress={() => setChoosingF(!choosingF)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 }}>
            <Ionicons name={choosingF ? 'chevron-up' : 'eye-outline'} size={16} color={colors.green} />
            <T kind="label" style={{ color: colors.green }}>{choosingF ? 'Done' : 'Add followers'}</T>
          </Pressable>
        </View>
        {choosingF ? (
          <View style={{ gap: 6 }}>
            <SearchBar value={findF} onChange={setFindF} placeholder="Find a person or team" />
            {everyone.isPending ? <T kind="small">Loading people…</T> : everyone.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(everyone.error)}</T> : (
              <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                {followerMatches.map((p) => {
                  const on = followers.some((x) => x.id === p.id);
                  return (
                    <Pressable key={p.id} onPress={() => setFollowers(on ? followers.filter((x) => x.id !== p.id) : [...followers, p])} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
                      <Avatar name={p.name} size={30} />
                      <View style={{ flex: 1 }}><T kind="bodyBold">{p.name}</T><T kind="caption">{p.teamLabel}</T></View>
                      <Ionicons name={on ? 'eye' : 'eye-outline'} size={22} color={on ? colors.green : colors.line} />
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        ) : null}
      </Card>

      </>}

      <T kind="label">{`Steps${steps.length ? ` (${steps.length})` : ' (optional)'}`}</T>
      <Card style={{ gap: 6 }}>
        {steps.map((s, i) => (
          <View key={`${s}-${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="square-outline" size={18} color={colors.muted} />
            <T style={{ flex: 1 }}>{s}</T>
            <Pressable onPress={() => setSteps(steps.filter((_, n) => n !== i))} hitSlop={8} accessibilityLabel={`Remove step ${s}`}><Ionicons name="close" size={16} color={colors.muted} /></Pressable>
          </View>
        ))}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="add" size={18} color={colors.green} />
          <TextInput
            value={step}
            onChangeText={setStep}
            placeholder="Add a step"
            placeholderTextColor={colors.muted}
            maxLength={200}
            onSubmitEditing={() => { if (step.trim() && steps.length < 30) { setSteps([...steps, step.trim()]); setStep(''); } }}
            blurOnSubmit={false}
            returnKeyType="done"
            style={{ flex: 1, fontFamily: font.regular, fontSize: 15, color: colors.ink, paddingVertical: 6 }}
          />
        </View>
      </Card>

      <Button label={more ? 'Fewer details' : 'More details'} variant="ghost" icon={more ? 'chevron-up' : 'chevron-down'} onPress={() => setMore(!more)} />
      {more ? (
        <Card><DetailsFields d={details} onChange={setDetails} dueOn={dueOn} personal={personal} canRepeat listTeam={people.length ? people[0].team : me.staff?.team ?? null} /></Card>
      ) : null}
      {problem ? <T kind="small" style={{ color: colors.bad, textAlign: 'center' }}>{problem}</T> : null}

      {create.error ? <Card style={{ borderColor: colors.bad }}><T style={{ color: colors.bad }}>{errorMessage(create.error)}</T></Card> : null}
      {title.length < 2 && !create.isPending ? (
        // As on RV web (#950): the one thing still missing is said beside Create, never left to guess.
        <T kind="small" style={{ color: colors.muted, textAlign: 'center' }}>{title.trim() ? 'The title needs at least 2 letters.' : 'Add a title to continue.'}</T>
      ) : null}
      <Button label={people.length && !personal ? `Create and send to ${people.length === 1 ? people[0].name.split(' ')[0] : `${people.length} people`}` : 'Create task'} variant="primary" icon="checkmark" onPress={() => create.mutate()} disabled={!ok} loading={create.isPending} />
    </Screen>
  );
}

/** Feature switch "Tasks" (Developer head, staff panel → Feature switches). */
export default function NewTask() {
  return <FeatureScreen feature="tasks" name="Tasks"><NewTaskContent /></FeatureScreen>;
}
