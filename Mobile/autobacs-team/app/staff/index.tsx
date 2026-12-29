/**
 * HR: all staff (GET /hr/employees — HR/admin only on the server; 25 a page,
 * keyset by name). Search by name or employee code, filter by team and by who
 * still works here, tap a person for their attendance, leave, salary and documents.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api, errorMessage } from '../../src/api';
import { useCapabilityState } from '../../src/auth/capabilities';
import { canSeeStaff, employeeStatusLabel, searchTerm, STAFF_STATUSES, teamLabel, type StaffStatus } from '../../src/lib/staff';
import { TeamPicks } from '../../src/staff/Gate';
import { colors } from '../../src/theme';
import { Button, Card, Chip, EmptyState, ErrorState, Field, Li, Screen, Segmented, SkeletonList, T } from '../../src/ui';
import { ShowMore } from '../../src/ui/ShowMore';
import { Pressable } from '../../src/ui/selectable';

/** Wait for typing to stop before asking the server (one request, not one per letter). */
function useDebounced(value: string, ms = 350): string {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export default function StaffList() {
  const { caps, ready } = useCapabilityState();
  const allowed = canSeeStaff(caps);
  const [text, setText] = useState('');
  const [team, setTeam] = useState('');
  const [status, setStatus] = useState<StaffStatus>('current');
  const q = searchTerm(useDebounced(text));

  const list = useInfiniteQuery({
    queryKey: ['staff', 'list', q, team, status],
    queryFn: ({ pageParam }) => api.staffList({ q, team, status }, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: allowed,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];

  if (!ready) return <Screen edges={['bottom']}><SkeletonList rows={6} /></Screen>;
  if (!allowed) {
    return (
      <Screen edges={['bottom']}>
        <Card>
          <EmptyState icon="lock-closed-outline" title="For HR only" message="Only an HR login can see everyone's records." />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']} onRefresh={() => list.refetch()}>
      <Button label="Reports and HR tools" icon="grid-outline" onPress={() => router.push('/staff/tools')} />
      <Button label="Add employee" icon="person-add-outline" onPress={() => router.push('/staff/edit')} />
      <Field
        label="Search by name or code"
        value={text}
        onChangeText={setText}
        placeholder="e.g. Ravi or AB-0011"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        maxLength={60}
      />
      <Segmented value={status} onChange={setStatus} options={STAFF_STATUSES} />
      <TeamPicks value={team} onChange={setTeam} />

      {list.isPending ? (
        <SkeletonList rows={6} />
      ) : list.error && !list.data ? (
        <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : rows.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {rows.map((p, i) => (
            <Pressable
              key={p.id}
              onPress={() => router.push({ pathname: '/staff/[id]', params: { id: p.id, name: p.name } })}
              accessibilityRole="button"
              accessibilityLabel={`Open ${p.name}`}
            >
              <Li last={i === rows.length - 1}>
                <View style={{ flex: 1 }}>
                  <T kind="bodyBold" numberOfLines={1}>{p.name}</T>
                  <T kind="small" numberOfLines={1}>
                    {[p.employeeCode, p.designation, teamLabel(p.team)].filter(Boolean).join(' · ')}
                  </T>
                </View>
                {p.status !== 'active' ? <Chip label={employeeStatusLabel(p.status)} tone={p.status === 'exited' ? 'grey' : 'warn'} /> : null}
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Li>
            </Pressable>
          ))}
        </Card>
      ) : (
        <Card>
          <EmptyState icon="people-outline" title="No one found" message="Try another name, code, team or group." />
        </Card>
      )}
      <ShowMore q={list} />
    </Screen>
  );
}
