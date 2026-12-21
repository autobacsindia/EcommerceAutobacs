/**
 * The parts of the Sales playbook the admin can change: the daily targets
 * (GET /staff/sales-activity/me) and the Roav Points rules (GET /incentives/me).
 * Same queries as the target card and My Roav Points, and the same words as RV web's
 * LivePlaybook.tsx. A failed read shows one line here; the rest of the playbook stays.
 */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { gtmApi, teamsApi } from '../api';
import { istMonth } from '../lib/dates';
import { rupees } from '../lib/format';
import { discountLines } from '../lib/playbook';
import { loaded } from '../lib/queryState';
import { COUNT_RULE } from '../lib/salesActivity';
import { colors } from '../theme';
import { Card, T } from '../ui';
import { Bone } from '../ui/kit';
import { ROAV_KEY, SALES_ACTIVITY_KEY } from '../work/keys';

const Line = ({ children }: { children: ReactNode }) => <T kind="small">• {children}</T>;
const Loading = () => <><Bone width="70%" /><Bone width="50%" /></>;
const Failed = ({ children }: { children: string }) => <T kind="small" style={{ color: colors.bad }}>{children}</T>;
const points = (n: number) => n.toLocaleString('en-IN');

export function DailyTargets() {
  const q = useQuery({ queryKey: [...SALES_ACTIVITY_KEY, 'me'], queryFn: () => gtmApi.myDay(), staleTime: 60_000 });
  const v = loaded(q);
  return (
    <Card style={{ gap: 6 }}>
      <T kind="bodyBold">Your daily target</T>
      {v.kind === 'loading' ? <Loading /> : v.kind === 'failed' ? <Failed>Could not load today’s target. Open Follow-ups to see it.</Failed> : (
        <>
          <Line>{v.data.target} follow-ups a day</Line>
          <Line>{v.data.takenTarget} new leads a day</Line>
          <Line>{COUNT_RULE}</Line>
        </>
      )}
    </Card>
  );
}

export function PointsRules() {
  const month = istMonth();
  const q = useQuery({ queryKey: [...ROAV_KEY, 'me', month], queryFn: () => teamsApi.roavPoints(month), staleTime: 60_000 });
  const v = loaded(q);
  const p = v.kind === 'ready' ? v.data.policy : undefined;
  return (
    <Card style={{ gap: 6 }}>
      <T kind="bodyBold">How Roav Points work</T>
      {v.kind === 'loading' ? <Loading /> : v.kind === 'failed' || !p ? <Failed>Could not load the points rules. Open My Roav Points on RV web to see them.</Failed> : (
        <>
          <Line>Points come only after the payment is verified. Accounts must confirm a bank transfer first.</Line>
          <Line>Each paid order from {rupees(p.perOrderBonusMinValue)} before GST gives {points(p.perOrderBonus)} bonus points.</Line>
          {p.discountKeep ? (
            <View style={{ gap: 2 }}>
              <Line>A bigger discount leaves fewer points:</Line>
              {discountLines(p.discountKeep).map((l) => <T key={l} kind="small" style={{ paddingLeft: 14 }}>– {l}</T>)}
            </View>
          ) : null}
          {p.returnWindowDays ? <Line>If a return is raised within {p.returnWindowDays} days of payment and refunded, its points are taken back.</Line> : null}
          <Line>If more than {p.returnRateThresholdPercent}% of your month’s orders come back, the month’s points are multiplied by {p.returnPenaltyMultiplier}.</Line>
          <Line>With {p.rating.minCount} or more customer ratings: an average of {p.rating.highAvg} stars or more multiplies the points by {p.rating.highMultiplier}, below {p.rating.lowAvg} by {p.rating.lowMultiplier}.</Line>
          {v.kind === 'ready' && v.data.slabs[0] ? <Line>The incentive starts at {points(v.data.slabs[0].minPoints)} points in a month.</Line> : null}
        </>
      )}
    </Card>
  );
}
