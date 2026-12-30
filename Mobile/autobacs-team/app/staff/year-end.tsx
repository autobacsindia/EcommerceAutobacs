/**
 * HR: close last year's leave. Always the server's own preview first (it changes nothing),
 * then a confirm. The server closes each person and type once, and refuses a year that has
 * not ended, so a second press adds nothing.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, leaveSetupApi } from '../../src/api';
import { Note } from '../../src/calendar/ui';
import { istDate } from '../../src/lib/dates';
import { halfDaysToDays } from '../../src/lib/format';
import { Confirm } from '../../src/staff/Confirm';
import { HrGate } from '../../src/staff/Gate';
import { yearClosedText, yearEndText } from '../../src/staff/leaveSetup';
import { useSend } from '../../src/staff/useSend';
import { spacing } from '../../src/theme';
import { Button, Card, ErrorState, Li, Screen, SkeletonList, T } from '../../src/ui';

export default function YearEndScreen() {
  return <HrGate><YearEnd /></HrGate>;
}

function YearEnd() {
  const year = Number(istDate().slice(0, 4)) - 1;
  const [showing, setShowing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState('');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['year-end', year], queryFn: () => leaveSetupApi.yearEndPreview(year), enabled: showing, staleTime: 0, gcTime: 0, retry: false });
  const close = useSend(() => leaveSetupApi.closeYear(year), {
    success: (r) => {
      setAsking(false);
      setDone(yearClosedText(r));
      for (const key of ['year-end', 'staff', 'leave']) void qc.invalidateQueries({ queryKey: [key] });
    },
    // Some people may already be closed when it stops half way: show what is really left.
    error: () => { void qc.invalidateQueries({ queryKey: ['year-end'] }); },
  });
  const p = q.data;

  return (
    <Screen edges={['bottom']} onRefresh={showing ? () => q.refetch() : undefined}>
      <Card style={{ gap: spacing.md }}>
        <T kind="h2">{`Close ${year}: carry forward leave`}</T>
        <T kind="small">{`Each paid type’s unused days move into ${year + 1} up to the type’s carry-forward limit; the rest lapse. Approve or reject any ${year} leave still waiting first. You will see every person’s figures before anything changes.`}</T>
        {showing ? null : <Button label={`Preview ${year} year-end`} variant="primary" onPress={() => { setDone(''); setShowing(true); }} />}
      </Card>
      {done ? <Note tone="info">{done}</Note> : null}
      {!showing ? null : q.isPending ? <SkeletonList rows={5} /> : !p ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : (
        <>
          <Card><T>{yearEndText(p)}</T></Card>
          {!p.rows.length ? null : asking ? (
            <Confirm title={`Close ${year} for everyone?`} yes={`Yes, close ${year}`} danger busy={close.busy} error={close.error} onYes={() => close.send()} onNo={() => { close.reset(); setAsking(false); }}>
              {`${yearEndText(p)} There is no undo. A mistake can only be put right one person at a time, with "Correct a balance" on their page.`}
            </Confirm>
          ) : <Button label={`Close ${year} as shown`} variant="primary" disabled={q.isFetching} onPress={() => setAsking(true)} />}
          {p.rows.length ? (
            <Card style={{ paddingVertical: 4 }}>
              {p.rows.map((r, i) => (
                <Li key={`${r.employee}:${r.leaveType}`} last={i === p.rows.length - 1}>
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold">{r.name || 'Employee'}</T>
                    <T kind="small">{[r.employeeCode, r.leaveTypeName || r.leaveTypeCode].filter(Boolean).join(' · ')}</T>
                    <T kind="small">{`Left ${halfDaysToDays(r.balanceBefore)} · Carried ${halfDaysToDays(r.carry)} · Lapses ${halfDaysToDays(r.lapse)}`}</T>
                  </View>
                </Li>
              ))}
            </Card>
          ) : null}
          {p.truncated ? <T kind="caption">{`Showing the first ${p.rows.length} rows; the totals cover everyone.`}</T> : null}
        </>
      )}
    </Screen>
  );
}
