/** Home's "What is waiting": GET /notifications/summary, one row per queue of mine that has something in it. */
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { notifyApi } from '../api';
import { useAccess, useMe } from '../auth/session';
import { waitingRows } from '../lib/waiting';
import { spacing } from '../theme';
import { Card, T } from '../ui';
import { NavRow } from '../ui/kit';
import { SectionTitle } from '../ui/premium';
import { HOME_KEY } from './keys';

/** `shown`: queues Home already lists above, so nothing is said twice. */
export function WaitingCard({ shown }: { shown: readonly string[] }) {
  const access = useAccess();
  const me = useMe();
  const q = useQuery({ queryKey: [...HOME_KEY, 'waiting'], queryFn: () => notifyApi.waiting(), refetchInterval: 60_000 });
  if (!q.data) return q.error ? <T kind="caption">Could not load what is waiting. Pull down to try again.</T> : null;
  const rows = waitingRows(q.data, access, me, shown);
  if (!rows.length) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionTitle title="What is waiting" />
      <Card style={{ paddingVertical: 0 }}>
        {rows.map((r, i) => {
          const last = i === rows.length - 1;
          const { href } = r;
          return href
            ? <NavRow key={r.key} icon="hourglass-outline" label={r.label} count={r.count} last={last} onPress={() => router.push(href)} />
            : <View key={r.key} style={{ paddingVertical: 12, gap: 2 }}><T kind="bodyBold">{r.label}: {r.count}</T><T kind="caption">This one is on RV web.</T></View>;
        })}
      </Card>
    </View>
  );
}
