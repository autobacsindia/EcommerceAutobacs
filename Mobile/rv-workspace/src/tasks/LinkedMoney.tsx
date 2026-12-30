/** The payments linked to a task or a project, with the server's totals. Read only. */
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { errorMessage, taskToolsApi } from '../api';
import { useMe } from '../auth/session';
import { formatDay, istDate } from '../lib/dates';
import { rupees } from '../lib/format';
import { linkedStatus, linkedTone, maySeeLinkedMoney, type LinkedMoneyAsk } from '../lib/linkedMoney';
import { paymentMoney } from '../lib/money';
import { loaded } from '../lib/queryState';
import { spacing } from '../theme';
import { Button, Card, Chip, ErrorState, Loading, T } from '../ui';
import { SectionTitle } from '../ui/premium';
import { linkedMoneyKey } from './keys';

export function LinkedMoney({ kind, id, code, people }: LinkedMoneyAsk & { code: string }) {
  const me = useMe();
  const show = maySeeLinkedMoney(me, { people });
  const q = useInfiniteQuery({
    queryKey: linkedMoneyKey(kind, id),
    queryFn: ({ pageParam }) => taskToolsApi.linkedMoney(kind, id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.payments.nextCursor,
    enabled: show,
    // Accounts approves and the admin pays on other screens: read again on every open.
    staleTime: 0,
  });
  if (!show) return null;
  const v = loaded(q);
  const totals = v.kind === 'ready' ? v.data.pages[0]?.totals : undefined;
  const rows = v.kind === 'ready' ? v.data.pages.flatMap((p) => p.payments.items) : [];
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionTitle title={kind === 'task' ? 'Reimbursements' : 'Money'} />
      {v.kind === 'loading' ? <Loading /> : v.kind === 'failed' ? <ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /> : (
        <Card style={{ gap: spacing.md }}>
          {totals && totals.paid.count + totals.waiting.count > 0 ? (
            <T kind="bodyBold">{`Paid ${rupees(totals.paid.amount)} · Waiting ${rupees(totals.waiting.amount)}`}</T>
          ) : null}
          {!rows.length ? (
            <T kind="small">{kind === 'task'
              ? `None yet. Spent money on this task? Ask for a reimbursement in Payments and choose ${code} as its task.`
              : `No payments yet. A payment shows here when ${code} is chosen as its project.`}</T>
          ) : null}
          {rows.map((r) => (
            <View key={r.id} style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <T kind="bodyBold" style={{ flex: 1 }}>{r.claim || r.categoryLabel}</T>
                <T kind="bodyBold">{paymentMoney(r)}</T>
              </View>
              <T kind="caption">{[r.requestedBy || r.payee, formatDay(istDate(new Date(r.createdAt))), r.purpose].filter(Boolean).join(' · ')}</T>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Chip label={linkedStatus(r.status)} tone={linkedTone(r.status)} />
                {r.canOpen ? <Button label={`Open ${r.number}`} variant="ghost" onPress={() => router.push({ pathname: '/payments/[id]', params: { id: r.id } })} /> : <T kind="caption">{r.number}</T>}
              </View>
            </View>
          ))}
          {q.isFetchNextPageError ? <T kind="small">{errorMessage(q.error)}</T> : null}
          {q.hasNextPage ? <Button label="Show more" variant="ghost" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} /> : null}
        </Card>
      )}
    </View>
  );
}
