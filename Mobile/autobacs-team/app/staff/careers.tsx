/** Careers: who applied, and which roles are open. The same lists as the website's Careers page. */
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { careersApi, errorMessage } from '../../src/api';
import type { ApplicantStatus, RoleRow, RoleStatus } from '../../src/api/careers';
import { Note, Pick } from '../../src/calendar/ui';
import { formatDay, istDate } from '../../src/lib/dates';
import { usePages } from '../../src/lib/usePages';
import { APPLICANT_STATUSES, applicantStatus, ROLE_STATUSES, roleStatus } from '../../src/staff/careers';
import { HrGate } from '../../src/staff/Gate';
import { spacing } from '../../src/theme';
import { Button, Card, Chip, EmptyState, ErrorState, LinkRow, Row, Screen, Segmented, SkeletonList, T } from '../../src/ui';
import { ShowMore } from '../../src/ui/ShowMore';

type Tab = 'people' | 'roles';

export default function CareersScreen() {
  const [tab, setTab] = useState<Tab>('people');
  const qc = useQueryClient();
  return (
    <HrGate>
      <Screen edges={['bottom']} onRefresh={() => qc.refetchQueries({ queryKey: ['careers', tab], type: 'active' })}>
        <Segmented value={tab} onChange={setTab} options={[{ value: 'people', label: 'Applications' }, { value: 'roles', label: 'Roles' }]} />
        {tab === 'people' ? <People /> : <Roles />}
      </Screen>
    </HrGate>
  );
}

function Filter<V extends string>({ value, options, onChange }: { value: V | ''; options: { value: V; label: string }[]; onChange: (v: V | '') => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing.sm }}>
      <Pick label="All" on={!value} onPress={() => onChange('')} />
      {options.map((o) => <Pick key={o.value} label={o.label} on={value === o.value} onPress={() => onChange(o.value)} />)}
    </ScrollView>
  );
}

function People() {
  const [status, setStatus] = useState<ApplicantStatus | ''>('');
  const q = usePages(['careers', 'people', status], (c) => careersApi.applicants(status, c));
  return (
    <>
      <Filter value={status} options={APPLICANT_STATUSES} onChange={setStatus} />
      {q.isPending ? <SkeletonList rows={5} /> : q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : q.rows.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {q.rows.map((a, i) => (
            <LinkRow key={a.id} last={i === q.rows.length - 1} label={`Open ${a.fullName}`} onPress={() => router.push(`/staff/applicant/${a.id}` as Href)}>
              <View style={{ flex: 1 }}>
                <T kind="bodyBold">{a.fullName}</T>
                <T kind="small">{a.roleTitle}</T>
                <T kind="caption">{[a.city, formatDay(istDate(Date.parse(a.createdAt)))].filter(Boolean).join(' · ')}</T>
              </View>
              <Chip label={applicantStatus(a.status).label} tone={applicantStatus(a.status).tone} />
            </LinkRow>
          ))}
        </Card>
      ) : <Card><EmptyState icon="mail-open-outline" title={status ? 'Nobody with this status' : 'No applications yet'} /></Card>}
      <ShowMore q={q} />
    </>
  );
}

function Roles() {
  const [status, setStatus] = useState<RoleStatus | ''>('');
  const q = useQuery({ queryKey: ['careers', 'roles', status], queryFn: () => careersApi.roles(status) });
  return (
    <>
      <Filter value={status} options={ROLE_STATUSES} onChange={setStatus} />
      <T kind="small">Open roles show on the website’s Careers page. Write or change a role on the website.</T>
      {q.isPending ? <SkeletonList rows={4} /> : !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : q.data.length ? (
        q.data.map((r) => <Role key={r.id} role={r} />)
      ) : <Card><EmptyState icon="briefcase-outline" title="No roles here" /></Card>}
    </>
  );
}

function Role({ role: r }: { role: RoleRow }) {
  const qc = useQueryClient();
  const next = r.status === 'open' ? 'closed' : 'open';
  const m = useMutation({
    meta: { haptic: true },
    mutationFn: () => careersApi.setRoleStatus(r.id, next),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['careers', 'roles'] }),
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      <Row>
        <View style={{ flex: 1 }}>
          <T kind="bodyBold">{r.title}</T>
          <T kind="small">{[r.department, r.category].filter(Boolean).join(' · ')}</T>
        </View>
        <Chip label={roleStatus(r.status).label} tone={roleStatus(r.status).tone} />
      </Row>
      <Button label={next === 'open' ? 'Open role' : 'Close role'} loading={m.isPending} onPress={() => m.mutate()} />
      {m.isError ? <Note tone="bad">{errorMessage(m.error)}</Note> : null}
    </Card>
  );
}
