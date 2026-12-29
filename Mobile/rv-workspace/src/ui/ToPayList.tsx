/**
 * Admin → Payments → "To pay" (RV web AdminToPayList, owner 2026-12-08): ONE
 * list of everything only the admin pays — supplier payments and expenses
 * accounts approved, customer refunds (bank transfer, order / cancelled item,
 * extra charge) and affiliate payouts, longest waiting first.
 *
 * Read-only: GET /admin/to-pay decides what is listed, every amount, status,
 * count and total. A row pays nothing here; it opens the screen that already
 * pays that kind (lib payDesk toPayTarget), so each thing still has one way to
 * be paid. Affiliate payouts have no app screen and say so.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { payDeskApi } from '../api';
import { TO_PAY_ACTION, toPayExtras, toPayTarget, type ToPayRow } from '../api/payDesk';
import { formatWhen } from '../lib/dates';
import { rupees } from '../lib/format';
import { MY_PAYMENTS_KEY } from '../work/keys';
import { colors, radius, spacing } from '../theme';
import { Card, Chip, T, type Tone } from './index';
import { Empty, PagedList } from './kit';
import { PressScale } from './premium';
import { Pressable } from './selectable';

export const TO_PAY_KEY = [...MY_PAYMENTS_KEY, 'admin-to-pay'] as const;

const STATUS_TONE: Record<ToPayRow['status'], Tone> = { to_pay: 'ok', on_hold: 'warn', failed: 'bad' };

function waited(iso: string | null): string {
  if (!iso) return '';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 864e5);
  return `waiting ${days <= 0 ? 'since today' : days === 1 ? '1 day' : `${days} days`}`;
}

function Row({ r }: { r: ToPayRow }) {
  const target = toPayTarget(r);
  const body = (
    <Card style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <Chip label={r.typeLabel} tone="grey" />
        <Chip label={r.statusLabel} tone={STATUS_TONE[r.status]} />
        <T kind="caption">{r.ref}</T>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold" numberOfLines={1}>{r.who || '—'}</T>
          <T kind="caption" numberOfLines={2}>{[r.detail, waited(r.waitingSince)].filter(Boolean).join(' · ')}</T>
        </View>
        <View style={{ alignItems: 'flex-end', maxWidth: '45%' }}>
          <T kind="h2">{r.amount == null ? '—' : rupees(r.amount)}</T>
          {r.amountNote ? <T kind="caption" style={{ textAlign: 'right' }} numberOfLines={2}>{r.amountNote}</T> : null}
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <T kind="label" style={{ color: target ? colors.green : colors.muted }}>{TO_PAY_ACTION[r.type]}</T>
        {target ? <Ionicons name="arrow-forward" size={15} color={colors.green} /> : null}
      </View>
    </Card>
  );
  if (!target) return body;
  return <PressScale onPress={() => router.push(target as Href)} accessibilityLabel={`${r.typeLabel}, ${r.who}, ${r.amount == null ? 'amount not known yet' : rupees(r.amount)}. ${TO_PAY_ACTION[r.type]}`}>{body}</PressScale>;
}

export function ToPayList() {
  const [type, setType] = useState('');
  const query = useInfiniteQuery({
    queryKey: [...TO_PAY_KEY, type],
    queryFn: ({ pageParam }) => payDeskApi.toPay(type, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: 60_000,
  });
  const first = query.data?.pages[0];
  const s = first?.summary;
  const chips = s ? [{ type: '', label: 'Everything', count: s.count, total: s.total }, ...s.byType] : [];
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="caption">Everything waiting for you to pay, longest waiting first. Open one to pay it on its own screen.</T>
      {s ? (
        <Card style={{ gap: 6 }}>
          <T kind="small">To pay now</T>
          <T kind="h1">{rupees(s.total)} <T kind="small">· {s.count} item{s.count === 1 ? '' : 's'}</T></T>
          {toPayExtras(s, rupees) ? <T kind="caption">{toPayExtras(s, rupees)}</T> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }} accessibilityRole="radiogroup">
            {chips.map((c) => {
              const on = type === c.type;
              return (
                <Pressable
                  key={c.type || 'all'}
                  onPress={() => setType(c.type)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={{ paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: on ? colors.green : colors.bg, borderWidth: 1, borderColor: on ? colors.green : colors.line }}
                >
                  <T kind="caption" style={{ color: on ? colors.white : colors.ink2 }}>{c.label} · {c.count} · {rupees(c.total)}</T>
                </Pressable>
              );
            })}
          </View>
        </Card>
      ) : null}
      {first?.truncated ? (
        <T kind="small" style={{ color: colors.warn }}>One of these lists is longer than this reads at once — the oldest are shown. Pay or clear some, then pull to refresh.</T>
      ) : null}
      <PagedList
        query={query}
        what="To pay"
        rowsOf={(p) => p.items}
        empty={<Empty icon="checkmark-done-outline" title={type ? 'Nothing of this kind is waiting' : 'Nothing is waiting for you to pay'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((r) => <Row key={r.key} r={r} />)}</View>}
      />
      {first ? <T kind="caption" style={{ textAlign: 'center' }}>Updated {formatWhen(new Date().toISOString())}. Affiliate payouts are paid on RV web.</T> : null}
    </View>
  );
}
