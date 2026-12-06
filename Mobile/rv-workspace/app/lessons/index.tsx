/**
 * Lessons (RV web: /team/lessons) — every team: how the work is done here.
 *   GET /staff/lessons/meta             the sections this person may see
 *   GET /staff/lessons?section&q&cursor keyset pages, server-side search
 * Posting and editing a lesson (formatted notes, video / PDF / PowerPoint
 * uploads) stay on RV web: the phone has no file picker or formatting box.
 */
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { learnApi, type Lesson } from '../../src/api';
import { LESSON_KIND_LABEL } from '../../src/lib/learn';
import { Choice } from '../../src/returns/ReturnForms';
import { LESSONS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Card, Chip, Field, Screen, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

function Row({ l }: { l: Lesson }) {
  return (
    <Pressable onPress={() => router.push(`/lessons/${l.id}`)} accessibilityRole="button" accessibilityLabel={`${l.title}${l.doneAt ? ', finished' : ''}`}>
      <Card style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }}>{l.title}</T>
          {l.doneAt ? <Ionicons name="checkmark-circle" size={20} color={colors.green} /> : null}
        </View>
        <T kind="small">{l.audienceLabel}{l.topic ? ` · ${l.topic}` : ''}</T>
        {l.fileKinds.length || l.stale ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {l.fileKinds.map((k) => <Chip key={k} label={LESSON_KIND_LABEL[k] ?? k} />)}
            {l.stale ? <Chip label="Needs checking" tone="warn" /> : null}
          </View>
        ) : null}
      </Card>
    </Pressable>
  );
}

export default function Lessons() {
  const qc = useQueryClient();
  const meta = useQuery({ queryKey: [...LESSONS_KEY, 'meta'], queryFn: () => learnApi.lessonMeta(), staleTime: 60_000 });
  const [section, setSection] = useState('');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 350);
    return () => clearTimeout(t);
  }, [typed]);
  const query = useInfiniteQuery({
    queryKey: [...LESSONS_KEY, 'list', section, q],
    queryFn: ({ pageParam }) => learnApi.lessons({ section, q, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: LESSONS_KEY }));
  const sections = [{ value: '', label: 'All sections' }, ...(meta.data?.sections ?? []).map((s) => ({ value: s.key, label: s.label }))];

  return (
    <Screen {...pull}>
      <T kind="small">Learn how the work is done here: notes, videos, PDFs and slides.</T>
      <Field label="Search lessons" value={typed} onChangeText={setTyped} autoCorrect={false} returnKeyType="search" />
      {sections.length > 1 ? <Choice value={section} onChange={setSection} options={sections} /> : null}
      <PagedList
        query={query}
        what="Lessons"
        rowsOf={(p) => p.lessons}
        empty={<Empty icon="school-outline" title={q || section ? 'No lessons match' : 'No lessons yet'} />}
        render={(rows) => rows.map((l) => <Row key={l.id} l={l} />)}
      />
      {meta.data?.postTo.length ? <T kind="caption">To post or edit a lesson (notes, video, PDF, slides), use RV web.</T> : null}
    </Screen>
  );
}
