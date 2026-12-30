/** Every salary HR has set for a person, newest first, and the form to add the next one. */
import { useState } from 'react';
import { api, errorMessage } from '../api';
import { formatMonth } from '../lib/dates';
import { formatPaise } from '../lib/format';
import { usePages } from '../lib/usePages';
import { Button, Card, Chip, EmptyState, ErrorState, Li, Row, SkeletonList, T } from '../ui';
import { ShowMore } from '../ui/ShowMore';
import { Note } from '../calendar/ui';
import { NewSalary } from './NewSalary';

export function SalaryHistory({ id, readOnly }: { id: string; readOnly?: boolean }) {
  const q = usePages(['staff', id, 'salary'], (c) => api.staffSalary(id, c));
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState(false);
  if (q.isPending) return <SkeletonList rows={2} />;
  if (q.error && !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const latest = q.rows[0];
  return (
    <>
      {adding ? <NewSalary id={id} latest={latest} onClose={(done) => { setAdding(false); setSaved(done); }} /> : null}
      {saved ? <Note tone="info">Salary saved.</Note> : null}
      {/* Waits for a fresh read, so a raise never starts from an old salary. */}
      {adding || readOnly || q.error ? null : <Button label={latest ? 'New salary' : 'Add salary'} icon="add" disabled={q.isFetching} onPress={() => { setSaved(false); setAdding(true); }} />}
      {q.rows.length || adding ? null : <Card><EmptyState icon="cash-outline" title="No salary yet" message="Payroll leaves this person out until a salary is added." /></Card>}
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
