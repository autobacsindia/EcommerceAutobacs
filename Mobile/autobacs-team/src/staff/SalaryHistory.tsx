/** Every salary HR has set for a person, newest first, to read. A new salary is entered on the website. */
import { api, errorMessage } from '../api';
import { formatMonth } from '../lib/dates';
import { formatPaise } from '../lib/format';
import { usePages } from '../lib/usePages';
import { Card, Chip, EmptyState, ErrorState, Li, Row, SkeletonList, T } from '../ui';
import { ShowMore } from '../ui/ShowMore';

export function SalaryHistory({ id }: { id: string }) {
  const q = usePages(['staff', id, 'salary'], (c) => api.staffSalary(id, c));
  if (q.isPending) return <SkeletonList rows={2} />;
  if (q.error && !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  if (!q.rows.length) return <Card><EmptyState icon="cash-outline" title="No salary set" message="HR has not set a salary for this person yet (web panel)." /></Card>;
  return (
    <>
      {q.rows.map((s, i) => (
        <Card key={s.id} style={{ paddingBottom: 4 }}>
          <Row>
            <T kind="bodyBold">From {formatMonth(s.effectiveFrom)}</T>
            {i === 0 ? <Chip label="Latest" tone="ok" /> : null}
          </Row>
          <T kind="small">
            {[s.pfApplicable ? 'PF' : 'No PF', s.esiApplicable ? 'ESI' : 'No ESI', s.punctualityBonusEligible === undefined ? '' : s.punctualityBonusEligible ? 'Bonus' : 'No bonus'].filter(Boolean).join(' · ')}
          </T>
          {s.components.map((c) => (
            <Li key={c.code}>
              <T kind="small">{c.label}</T>
              <T kind="small">{c.kind === 'deduction' ? '− ' : ''}{formatPaise(c.monthlyPaise)}</T>
            </Li>
          ))}
          <Li last>
            <T kind="bodyBold">Gross a month</T>
            <T kind="bodyBold">{formatPaise(s.grossMonthlyPaise)}</T>
          </Li>
          {s.reason ? <T kind="caption" style={{ paddingBottom: 8 }}>{s.reason}</T> : null}
        </Card>
      ))}
      <ShowMore q={q} />
    </>
  );
}
