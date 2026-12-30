/** HR's announcements: what is live or archived, who saw each one, archive and bring back. */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, staffAdminApi, type HrAnnouncement } from '../../src/api';
import { postedLabel } from '../../src/announcements/pages';
import { Note } from '../../src/calendar/ui';
import { usePages } from '../../src/lib/usePages';
import { HrGate } from '../../src/staff/Gate';
import { audienceText } from '../../src/staff/notices';
import { spacing } from '../../src/theme';
import { Button, Card, Chip, EmptyState, ErrorState, Row, Screen, Segmented, SkeletonList, T } from '../../src/ui';
import { ShowMore } from '../../src/ui/ShowMore';

type Tab = 'published' | 'archived';

export default function NoticesScreen() {
  return <HrGate><Notices /></HrGate>;
}

function Notices() {
  const [tab, setTab] = useState<Tab>('published');
  const q = usePages(['hr-notices', tab], (c) => staffAdminApi.announcements(tab, c));
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <Button label="New announcement" icon="megaphone-outline" variant="primary" onPress={() => router.push('/staff/notice' as Href)} />
      <Segmented value={tab} onChange={setTab} options={[{ value: 'published', label: 'Live' }, { value: 'archived', label: 'Archived' }]} />
      {q.isPending ? <SkeletonList rows={4} /> : q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : q.rows.length ? (
        q.rows.map((a) => <NoticeCard key={a.id} a={a} />)
      ) : (
        <Card>
          <EmptyState icon="megaphone-outline" title={tab === 'published' ? 'No announcements yet' : 'Nothing archived'}
            message={tab === 'published' ? 'Post one and staff see it in the RV Team app.' : 'Archived notices are hidden from staff.'} />
        </Card>
      )}
      <ShowMore q={q} />
    </Screen>
  );
}

function NoticeCard({ a }: { a: HrAnnouncement }) {
  const qc = useQueryClient();
  const [seen, setSeen] = useState(false);
  const archived = a.status === 'archived';
  const toggle = useMutation({
    meta: { haptic: true },
    mutationFn: () => staffAdminApi.archiveAnnouncement(a.id, !archived),
    onSettled: () => { for (const key of ['hr-notices', 'announcements']) void qc.invalidateQueries({ queryKey: [key] }); },
  });
  const file = useMutation({ mutationFn: async () => { await Linking.openURL((await staffAdminApi.announcementFile(a.id)).url); } });
  const error = toggle.error ?? file.error;
  return (
    <Card style={{ gap: spacing.sm }}>
      <Row>
        <T kind="bodyBold" style={{ flex: 1 }}>{a.title}</T>
        {a.pinned ? <Chip label="Pinned" tone="info" icon="pin" /> : null}
      </Row>
      <T kind="caption">{`${postedLabel(a.publishedAt)}${a.editedAt ? ' · edited' : ''} · To: ${audienceText(a.audience)} · Seen by ${a.seenCount ?? 0}`}</T>
      <T>{a.body}</T>
      {a.attachment ? <Button label={`Open ${a.attachment.fileName}`} icon="attach-outline" variant="ghost" loading={file.isPending} onPress={() => file.mutate()} /> : null}
      <Row>
        <Button label={seen ? 'Hide who saw it' : 'Who saw it'} onPress={() => setSeen(!seen)} style={{ flex: 1.3 }} />
        {archived ? null : <Button label="Edit" onPress={() => router.push(`/staff/notice?id=${a.id}` as Href)} style={{ flex: 0.8 }} />}
        <Button label={archived ? 'Bring back' : 'Archive'} variant={archived ? 'outline' : 'danger'} loading={toggle.isPending} onPress={() => toggle.mutate()} style={{ flex: 1 }} />
      </Row>
      {error ? <Note tone="bad">{errorMessage(error)}</Note> : null}
      {seen ? <Seen id={a.id} /> : null}
    </Card>
  );
}

function Seen({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['hr-notices', 'seen', id], queryFn: () => staffAdminApi.seenReport(id), retry: false });
  if (!q.data) return q.isPending ? <T kind="small">Counting…</T> : <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const r = q.data;
  const more = r.notSeenTotal - r.notSeen.length;
  return (
    <View style={{ gap: 4 }}>
      <T kind="bodyBold">Seen by {String(r.seenCount)} of {String(r.audienceCount)}</T>
      {r.notSeenTotal ? (
        <>
          <T kind="small">Not seen yet ({String(r.notSeenTotal)})</T>
          <T>{r.notSeen.map((p) => p.name).join(', ')}{more > 0 ? ` and ${more} more` : ''}</T>
        </>
      ) : <T kind="small">{r.audienceCount ? 'Everyone has seen it.' : 'It is not aimed at anyone who works here now.'}</T>}
    </View>
  );
}
