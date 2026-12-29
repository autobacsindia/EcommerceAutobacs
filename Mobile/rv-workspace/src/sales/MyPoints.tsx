/** The parts under "My Roav Points" (RV web MyRoavPoints): the checks that change the points, ratings, Google review bonus, totals and each order. Read only. */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, teamsApi, type RoavPoints } from '../api';
import { formatWhen } from '../lib/dates';
import {
  lineText, ORDER_STATUS, orderFacts, orderSplit, portionsLine, pts, ratingLine, ratingRule, ratingsCounted, returnsLine, returnsRule, reviewRowText, signed, totalsLines, type OrderRow,
} from '../lib/roavMine';
import { ROAV_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Card, Chip, ErrorState, Li, T } from '../ui';
import { Bone } from '../ui/kit';
import { Pressable } from '../ui/selectable';

const NOT_COUNTED = 'Not counted: same network as the rating link';
const ink = (n: number) => ({ color: n < 0 ? colors.bad : colors.green });

export function PointsChecks({ data }: { data: RoavPoints }) {
  const { policy: p, statement: s } = data;
  // Both absent from an older server.
  if (!p || s === undefined) return null;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Returns check</T>
      <T style={s && s.returnFactor !== 1 ? { color: colors.bad } : undefined}>{returnsLine(s)}</T>
      <T kind="caption">{returnsRule(p)}</T>
      <T kind="label">Rating multiplier</T>
      <T>{ratingLine(s, p.rating)}</T>
      <T kind="caption">{ratingRule(p)}</T>
    </Card>
  );
}

export function Ratings({ data, month }: { data: RoavPoints; month: string }) {
  const q = useQuery({ queryKey: [...ROAV_KEY, 'ratings', month], queryFn: () => teamsApi.roavRatings(month) });
  const list = q.data?.visible ? q.data.ratings : [];
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Customer ratings this month</T>
      <T>{ratingsCounted(data.statement)}</T>
      {data.ratingsExcluded ? <T kind="caption">{data.ratingsExcluded} more not counted: sent from the same network as the rating link.</T> : null}
      {q.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(q.error)}</T> : null}
      {list.map((r, i) => (
        <Li key={`${r.orderNumber}-${i}`} last={i === list.length - 1}>
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="bodyBold">{r.stars} of 5 stars</T>
            <T kind="caption">{[r.orderNumber, r.customerName].filter(Boolean).join(' · ')}</T>
            {r.comment ? <T kind="small">{r.comment}</T> : null}
            {r.counted ? null : <T kind="caption">{NOT_COUNTED}</T>}
          </View>
        </Li>
      ))}
    </Card>
  );
}

export function ReviewBonus({ month }: { month: string }) {
  const q = useQuery({ queryKey: [...ROAV_KEY, 'reviews', month], queryFn: () => teamsApi.roavReviews(month) });
  const d = q.data;
  if (q.error && !d) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <T kind="label">Google review bonus</T>
        {d ? <T kind="bodyBold">{pts(d.points)} points</T> : <Bone width={60} />}
      </View>
      {d && !d.rows.length ? <T kind="small">No verified Google reviews this month. Send them from Google reviews in the menu.</T> : null}
      {d?.rows.map((r, i) => (
        <Li key={r.id} last={i === d.rows.length - 1}>
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="small">{reviewRowText(r, month)}</T>
            <T kind="caption">{formatWhen(r.at)}</T>
          </View>
          <T kind="bodyBold" style={ink(r.points)}>{signed(r.points)}</T>
        </Li>
      ))}
    </Card>
  );
}

export function MonthTotals({ month }: { month: string }) {
  const q = useQuery({ queryKey: [...ROAV_KEY, 'totals', month], queryFn: () => teamsApi.roavTotals(month) });
  if (q.error && !q.data) return <T kind="small" style={{ color: colors.bad }}>Could not load the totals: {errorMessage(q.error)}</T>;
  if (!q.data) return <Card><Bone width="70%" /></Card>;
  const [first, ...rest] = totalsLines(q.data);
  return <Card style={{ gap: 4 }}><T kind="bodyBold">{first}</T>{rest.map((l) => <T key={l} kind="caption">{l}</T>)}</Card>;
}

export function PointsOrder({ row, month }: { row: OrderRow; month: string }) {
  const [open, setOpen] = useState(false);
  const status = ORDER_STATUS[row.kind === 'pending' ? 'pending' : row.o.status];
  const head = (
    <View style={{ gap: 4 }}>
      <T kind="bodyBold">{[row.o.orderNumber, row.o.customerName].filter(Boolean).join(' · ')}</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        {status ? <Chip label={status.label} tone={status.tone} /> : null}
        <T kind="caption">{formatWhen(row.o.date)}</T>
      </View>
    </View>
  );
  if (row.kind === 'pending') return <Card style={{ gap: 4 }}>{head}<T kind="caption">Points appear once the payment is verified</T></Card>;
  const { o } = row;
  const lines = o.lines ?? [];
  return (
    <Card style={{ gap: spacing.sm }}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${o.orderNumber}, ${pts(o.points)} points`}>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1, gap: 4 }}>
            {head}
            <T kind="caption">{orderFacts(o)}</T>
            {orderSplit(o) ? <T kind="caption">{orderSplit(o)}</T> : null}
            {row.showRating && o.rating ? <T kind="caption">{o.rating.stars} of 5 stars{o.rating.counted ? '' : `. ${NOT_COUNTED}`}</T> : null}
          </View>
          <T kind="bodyBold" style={ink(o.points)}>{signed(o.points)}</T>
        </View>
      </Pressable>
      {open ? (
        <View style={{ gap: 6, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm }}>
          {portionsLine(o) ? <T kind="caption">{portionsLine(o)}</T> : null}
          {lines.map((l) => (
            <View key={l._id} style={{ flexDirection: 'row', gap: spacing.sm }}>
              <T kind="small" style={{ flex: 1 }}>{lineText(l, month)} · {formatWhen(l.eventAt)}</T>
              <T kind="small" style={l.points < 0 ? { color: colors.bad } : undefined}>{signed(l.points)}</T>
            </View>
          ))}
          {!lines.length ? <T kind="small">No lines to show.</T> : null}
        </View>
      ) : null}
    </Card>
  );
}
