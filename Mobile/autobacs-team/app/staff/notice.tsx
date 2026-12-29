/** HR writes a new announcement, or changes one (?id=, from the list). Nothing shows as posted until the server says so. */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { api, errorMessage, staffAdminApi, type AudiencePerson, type HrAnnouncement, type Page } from '../../src/api';
import { Note, Pick, Picks } from '../../src/calendar/ui';
import type { PickedFile } from '../../src/lib/certificate';
import { TEAM_OPTIONS } from '../../src/lib/staff';
import { FileField } from '../../src/staff/FileField';
import { HrGate } from '../../src/staff/Gate';
import { BODY_MAX, noticeForm, noticeInput, noticeProblem, TITLE_MAX, unsureText } from '../../src/staff/notices';
import { spacing } from '../../src/theme';
import { Button, Card, EmptyState, Field, Screen, T } from '../../src/ui';

export default function NoticeScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const qc = useQueryClient();
  // Read once: a list refresh behind this screen must not reset what HR is typing.
  const [existing] = useState(() => (id
    ? qc.getQueriesData<InfiniteData<Page<HrAnnouncement>>>({ queryKey: ['hr-notices', 'published'] }).flatMap(([, d]) => d?.pages.flatMap((p) => p.items) ?? []).find((a) => a.id === id)
    : undefined));
  return (
    <HrGate>
      <Stack.Screen options={{ title: id ? 'Change announcement' : 'New announcement' }} />
      <Screen edges={['bottom']}>
        {id && !existing ? <Card><EmptyState icon="megaphone-outline" title="Open it from the list" message="Go back to Announcements and tap Edit again." /></Card> : <Form existing={existing} />}
      </Screen>
    </HrGate>
  );
}

function Form({ existing }: { existing?: HrAnnouncement }) {
  const qc = useQueryClient();
  const [f, setF] = useState(() => noticeForm(existing));
  const [file, setFile] = useState<PickedFile | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  const [problem, setProblem] = useState('');
  const set = (patch: Partial<typeof f>) => setF((was) => ({ ...was, ...patch }));
  const refresh = () => { for (const key of ['hr-notices', 'announcements']) void qc.invalidateQueries({ queryKey: [key] }); };
  const m = useMutation({
    meta: { haptic: true },
    mutationFn: () => {
      const input = noticeInput(f, file, removeFile);
      return existing ? staffAdminApi.updateAnnouncement(existing.id, input) : staffAdminApi.createAnnouncement(input);
    },
    onSuccess: () => { refresh(); router.back(); },
    onError: (err) => { refresh(); setProblem((existing ? null : unsureText(err, 'the Live list')) ?? errorMessage(err)); },
  });
  const save = () => { const p = noticeProblem(f); setProblem(p); if (!p && !m.isPending) m.mutate(); };
  return (
    <Card style={{ gap: spacing.md }}>
      <Field label="Title" value={f.title} onChangeText={(title) => set({ title })} maxLength={TITLE_MAX} placeholder="Office closed on 25 December" />
      <Field label="Message" value={f.body} onChangeText={(body) => set({ body })} maxLength={BODY_MAX} multiline style={{ minHeight: 120, textAlignVertical: 'top' }} />
      <T kind="small">Who should see it</T>
      <Picks>
        <Pick label="Everyone" on={f.mode === 'all'} onPress={() => set({ mode: 'all' })} />
        <Pick label="Chosen teams" on={f.mode === 'teams'} onPress={() => set({ mode: 'teams' })} />
        <Pick label="Chosen people" on={f.mode === 'people'} onPress={() => set({ mode: 'people' })} />
      </Picks>
      {f.mode === 'teams' ? (
        <Picks>
          {TEAM_OPTIONS.filter((t) => t.value).map((t) => (
            <Pick key={t.value} box label={t.label} on={f.teams.includes(t.value)} onPress={() => set({ teams: f.teams.includes(t.value) ? f.teams.filter((x) => x !== t.value) : [...f.teams, t.value] })} />
          ))}
        </Picks>
      ) : f.mode === 'people' ? <People value={f.people} onChange={(people) => set({ people })} /> : null}
      <Picks><Pick box label="Pin to the top" on={f.pinned} onPress={() => set({ pinned: !f.pinned })} /></Picks>
      <FileField label="Attach a PDF or photo" file={file} onChange={setFile} disabled={m.isPending} />
      {existing?.attachment && !file ? <Picks><Pick box label={`Remove ${existing.attachment.fileName}`} on={removeFile} onPress={() => setRemoveFile(!removeFile)} /></Picks> : null}
      <T kind="caption">{existing ? 'Saving changes does not send another phone notification.' : 'Posting sends one phone notification to each person it is aimed at.'}</T>
      {problem ? <Note tone="bad">{problem}</Note> : null}
      <Button label={existing ? 'Save changes' : 'Post announcement'} variant="primary" loading={m.isPending} onPress={save} />
    </Card>
  );
}

function People({ value, onChange }: { value: AudiencePerson[]; onChange: (p: AudiencePerson[]) => void }) {
  const [text, setText] = useState('');
  const term = text.trim();
  const found = useQuery({ queryKey: ['staff', 'list', 'pick', term], queryFn: () => api.staffList({ q: term }), enabled: term.length >= 2, retry: false });
  const chosen = new Set(value.map((p) => p.id));
  const free = (found.data?.items ?? []).filter((p) => !chosen.has(p.id));
  return (
    <View style={{ gap: spacing.sm }}>
      {value.length ? <Picks>{value.map((p) => <Pick key={p.id} box label={p.name} on onPress={() => onChange(value.filter((x) => x.id !== p.id))} />)}</Picks> : null}
      <Field label="Type a name to add someone" value={text} onChangeText={setText} autoCorrect={false} maxLength={60} />
      {term.length < 2 ? null : found.isPending ? <T kind="small">Searching…</T> : found.isError ? <Note tone="bad">{errorMessage(found.error)}</Note> : free.length ? (
        <Picks>{free.map((p) => <Pick key={p.id} box label={p.name} on={false} onPress={() => { onChange([...value, { id: p.id, name: p.name, team: p.team }]); setText(''); }} />)}</Picks>
      ) : <T kind="small">No one found</T>}
    </View>
  );
}
