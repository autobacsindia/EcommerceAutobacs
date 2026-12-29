/**
 * Company holidays for a year (GET /hr/holidays?year=). Optional ones are not days off.
 * HR also sees the company home days, and adds, changes or removes both here.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { api, errorMessage, staffAdminApi, type HolidayRecord } from '../src/api';
import { useCapabilityState } from '../src/auth/capabilities';
import { holidayItem } from '../src/calendar/model';
import { canSeeStaff } from '../src/lib/staff';
import { formatDay, istDate } from '../src/lib/dates';
import { colors } from '../src/theme';
import { Button, Card, Chip, EmptyState, ErrorState, Li, Row, Screen, SkeletonList, T } from '../src/ui';
import { Pressable } from '../src/ui/selectable';

export default function Holidays() {
  const today = istDate();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const { caps } = useCapabilityState();
  const hr = canSeeStaff(caps);
  const q = useQuery({
    queryKey: ['holidays', year, hr ? 'hr' : 'staff'],
    queryFn: (): Promise<HolidayRecord[] | Awaited<ReturnType<typeof api.holidays>>> => (hr ? staffAdminApi.holidays(year) : api.holidays(year)),
    staleTime: hr ? 0 : 60 * 60_000,
  });
  const isHome = (h: object) => 'kind' in h && h.kind === 'work_from_home';
  const add = (what: 'holiday' | 'home') => router.push(`/calendar/hr?add=${what}&day=${year === Number(today.slice(0, 4)) ? today : `${year}-01-01`}` as Href);
  const open = (h: HolidayRecord) => router.push({ pathname: '/calendar/hr', params: { item: JSON.stringify(holidayItem(h)) } } as unknown as Href);
  const items = (q.data ?? []).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
  const next = items.find((h) => h.date >= today && !h.optional && !isHome(h));

  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <Row>
        <Pressable onPress={() => setYear(year - 1)} accessibilityLabel="Previous year" hitSlop={12}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </Pressable>
        <T kind="h2">{String(year)}</T>
        <Pressable onPress={() => setYear(year + 1)} accessibilityLabel="Next year" hitSlop={12}>
          <Ionicons name="chevron-forward" size={22} color={colors.ink} />
        </Pressable>
      </Row>
      {hr ? (
        <Row>
          <Button label="Add a holiday" onPress={() => add('holiday')} style={{ flex: 1 }} />
          <Button label="Add a home day" onPress={() => add('home')} style={{ flex: 1 }} />
        </Row>
      ) : null}
      {q.isPending ? (
        <SkeletonList rows={5} />
      ) : q.error && !q.data ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : items.length ? (
        <>
          {next ? (
            <Card style={{ backgroundColor: colors.greenSoft, borderColor: colors.greenSoft }}>
              <T kind="small">Next holiday</T>
              <T kind="bodyBold">
                {next.name} · {formatDay(next.date)}
              </T>
            </Card>
          ) : null}
          <Card style={{ paddingVertical: 4 }}>
            {items.map((h, i) => (
              <Pressable key={h.id} disabled={!hr} onPress={() => open(h as HolidayRecord)} accessibilityRole={hr ? 'button' : undefined} accessibilityHint={hr ? 'Change or remove' : undefined}>
                <Li last={i === items.length - 1}>
                  <View style={{ flex: 1, opacity: h.date < today ? 0.55 : 1 }}>
                    <T kind="bodyBold">{h.name}</T>
                    <T kind="small">{formatDay(h.date)}</T>
                  </View>
                  {isHome(h) ? <Chip label="Work from home" tone="grey" /> : h.optional ? <Chip label="Optional" tone="info" /> : null}
                  {hr ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
                </Li>
              </Pressable>
            ))}
          </Card>
          <T kind="small">Optional holidays are not days off. Apply for leave if you want one.</T>
        </>
      ) : (
        <Card>
          <EmptyState icon="sunny-outline" title={`No holidays for ${year} yet`} message="HR adds the company holidays here." />
        </Card>
      )}
    </Screen>
  );
}
