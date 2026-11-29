/**
 * Birthdays and work anniversaries: today and the next two weeks. Only the day
 * and month are shown — never anyone's year of birth. Anyone can hide their own.
 */
import { Switch, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { daily, errorMessage, type Celebration } from '../src/api';
import { Avatar } from '../src/daily/Avatar';
import { celebrationLine } from '../src/daily/format';
import { dailyKeys } from '../src/daily/keys';
import { colors } from '../src/theme';
import { Card, ErrorState, Li, Loading, Row, Screen, T } from '../src/ui';

const CELEBRATION_DAYS = 14;

function List({ items }: { items: Celebration[] }) {
  return (
    <Card style={{ paddingVertical: 4 }}>
      {items.map((c, i) => (
        <Li key={`${c.id}:${c.kind}`} last={i === items.length - 1}>
          <Avatar name={c.name} url={c.photoUrl} />
          <View style={{ flex: 1, marginLeft: 10 }}>
            <T kind="bodyBold">
              {c.kind === 'birthday' ? '🎂 ' : '🎉 '}
              {c.name}
            </T>
            <T kind="small">
              {celebrationLine(c)}
              {c.teamLabel ? ` · ${c.teamLabel}` : ''}
            </T>
          </View>
        </Li>
      ))}
    </Card>
  );
}

export default function Celebrations() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...dailyKeys.celebrations, CELEBRATION_DAYS], queryFn: () => daily.celebrations(CELEBRATION_DAYS) });
  const optOut = useMutation({
    mutationFn: (v: boolean) => daily.setCelebrationsOptOut(v),
    onSuccess: () => void qc.invalidateQueries({ queryKey: dailyKeys.celebrations }),
  });

  return (
    <Screen edges={['bottom']} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <T kind="label">Today</T>
          {q.data.today.length ? <List items={q.data.today} /> : <Card><T kind="small">Nothing today.</T></Card>}
          <T kind="label">Next two weeks</T>
          {q.data.upcoming.length ? <List items={q.data.upcoming} /> : <Card><T kind="small">Nothing coming up.</T></Card>}
          <Card style={{ gap: 6 }}>
            <Row>
              <View style={{ flex: 1 }}>
                <T kind="bodyBold">Hide my birthday and work anniversary</T>
                <T kind="small">Colleagues will not see them here. Only the day and month are ever shown.</T>
              </View>
              {/* Shows the server's answer; flips only after it is saved. */}
              <Switch
                value={q.data.optOut}
                disabled={optOut.isPending}
                onValueChange={(v) => optOut.mutate(v)}
                trackColor={{ true: colors.green, false: colors.line }}
                accessibilityLabel="Hide my birthday and work anniversary"
              />
            </Row>
            {optOut.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(optOut.error)}</T> : null}
          </Card>
        </>
      )}
    </Screen>
  );
}
