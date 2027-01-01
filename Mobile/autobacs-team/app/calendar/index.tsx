/**
 * The company calendar: a month with dots, a week or a day, the same records as the website.
 * Tapping something opens it; what a person may add or change is the server's answer (`you`).
 */
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router, Stack, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, errorMessage } from '../../src/api';
import { useCalendarOpen, useFeed } from '../../src/calendar/hooks';
import { COLOURS, dotsOf, groupByDay, kindsOf, LAYERS, layersFor, shownItems, sourcesText, step, viewDays, type CalendarView, type FeedItem, type HrItem, type SalesItem, type Tick } from '../../src/calendar/model';
import { useCalendarPrefs } from '../../src/calendar/prefs';
import { ItemRow, Note, Pick } from '../../src/calendar/ui';
import { ItemSheet } from '../../src/calendar/ItemSheet';
import { FeatureOff } from '../../src/featureFlags';
import { useOfficeHours } from '../../src/hooks/useOfficeHours';
import { formatDay, formatMonth, istDate } from '../../src/lib/dates';
import { colors, font, spacing } from '../../src/theme';
import { Button, Card, EmptyState, ErrorState, haptic, Row, Screen, Segmented, SkeletonList, T } from '../../src/ui';
import { Pressable, Text } from '../../src/ui/selectable';

const LETTERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function CompanyCalendarScreen() {
  const open = useCalendarOpen();
  useOfficeHours(); // ready before the add form opens
  const today = istDate();
  const [day, setDay] = useState(today);
  const [{ view, hidden }, savePrefs] = useCalendarPrefs();
  const [sheet, setSheet] = useState<HrItem | SalesItem | null>(null);
  const days = useMemo(() => viewDays(view, day), [view, day]);
  const q = useFeed(days[0], days[days.length - 1], open);
  const feed = q.data;
  const byDay = useMemo(() => groupByDay(shownItems(feed, hidden), days), [feed, hidden, days]);
  if (!open || (q.error instanceof ApiError && q.error.status === 403)) return <FeatureOff name="The company calendar" />;

  const flip = (l: Tick) => savePrefs({ hidden: hidden.includes(l) ? hidden.filter((x) => x !== l) : [...hidden, l] });
  const openItem = (i: FeedItem) => {
    if (i.kind === 'company') router.push(`/calendar/${i.id}?on=${i.onDay}` as Href);
    else setSheet(i);
  };
  const list = (d: string, empty: string) => {
    const items = byDay.get(d) ?? [];
    return items.length ? items.map((i, n) => <ItemRow key={i.key} item={i} last={n === items.length - 1} onPress={() => openItem(i)} />) : <T kind="small" style={{ paddingVertical: 10 }}>{empty}</T>;
  };
  const you = feed?.you;
  const title = view === 'month' ? formatMonth(day.slice(0, 7)) : view === 'day' ? formatDay(day) : `${formatDay(days[0])} – ${formatDay(days[days.length - 1])}`;

  return (
    <>
      <Stack.Screen options={{
        headerRight: () => (<View style={{ flexDirection: 'row' }}>
          <Pressable onPress={() => { haptic.light(); router.push('/calendar/search' as Href); }} accessibilityRole="button" accessibilityLabel="Search the calendar" hitSlop={8} style={{ paddingHorizontal: spacing.sm }}>
            <Ionicons name="search" size={24} color={colors.ink} />
          </Pressable>
          {(you && kindsOf(you).length) || you?.hr ? (
          <Pressable onPress={() => { haptic.light(); router.push(`/calendar/edit?day=${day}` as Href); }} accessibilityRole="button" accessibilityLabel="Add to the calendar" hitSlop={12} style={{ paddingHorizontal: spacing.sm }}>
            <Ionicons name="add-circle" size={28} color={colors.green} />
          </Pressable>
        ) : null}</View>),
      }} />
      <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
        <Segmented value={view} onChange={(next: CalendarView) => savePrefs({ view: next })} options={[{ value: 'month', label: 'Month' }, { value: 'week', label: 'Week' }, { value: 'day', label: 'Day' }, { value: 'schedule', label: 'Coming' }]} />
        <Row>
          <Arrow icon="chevron-back" label={view === 'schedule' ? 'Previous 4 weeks' : `Previous ${view}`} onPress={() => setDay(step(view, day, -1, today))} />
          <T kind="h2">{title}</T>
          <Arrow icon="chevron-forward" label={view === 'schedule' ? 'Next 4 weeks' : `Next ${view}`} onPress={() => setDay(step(view, day, 1, today))} />
        </Row>
        {day !== today ? <Button label="Go to today" variant="ghost" onPress={() => setDay(today)} /> : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -spacing.lg, flexGrow: 0 }} contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.lg }}>
          {layersFor(you).map((l) => <Pick key={l} box label={LAYERS[l].label} icon={LAYERS[l].icon} tint={LAYERS[l].main} on={!hidden.includes(l)} onPress={() => flip(l)} />)}
          {(feed?.calendars ?? []).map((c) => <Pick key={c.id} box label={c.name} icon="albums" tint={COLOURS[c.colour]} on={!hidden.includes(`cal:${c.id}`)} onPress={() => flip(`cal:${c.id}`)} />)}
        </ScrollView>
        {!feed && q.isPending ? <SkeletonList rows={6} /> : !feed ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : (
          <>
            {q.isError ? <Note>Could not check for changes just now. This is what was loaded before.</Note> : null}
            {feed.missing.length ? <Note>{`Could not load ${sourcesText(feed.missing)}. The rest is shown.`}</Note> : null}
            {feed.capped.length ? <Note>{`There is too much to show all of ${sourcesText(feed.capped)}. Try the week or day view.`}</Note> : null}
            {view === 'month' ? (
              <>
                <Card style={{ padding: spacing.sm }}><MonthGrid days={days} month={day.slice(0, 7)} chosen={day} today={today} byDay={byDay} onPick={setDay} /></Card>
                <Card style={{ paddingVertical: spacing.sm }}><T kind="label">{formatDay(day)}{day === today ? ' · Today' : ''}</T>{list(day, 'Nothing on this day.')}</Card>
              </>
            ) : view === 'schedule' && !days.some((d) => byDay.get(d)?.length) ? (
              <Card><EmptyState icon="calendar-outline" title="Nothing planned" message={hidden.length ? 'Some types are hidden above.' : 'Nothing in these four weeks.'} /></Card>
            ) : view !== 'day' ? days.filter((d) => view === 'week' || byDay.get(d)?.length).map((d) => (
              <Card key={d} style={{ paddingVertical: spacing.sm, borderColor: d === today ? colors.green : colors.line }}><T kind="label">{formatDay(d)}{d === today ? ' · Today' : ''}</T>{list(d, 'Nothing planned.')}</Card>
            )) : (
              <Card style={{ paddingVertical: spacing.sm }}>{byDay.get(day)?.length ? list(day, '') : <EmptyState icon="calendar-outline" title="Nothing planned" message={hidden.length ? 'Some types are hidden above.' : undefined} />}</Card>
            )}
            {you?.canAdd.some((k) => k !== 'personal') ? <Button label="History of changes" icon="time-outline" variant="ghost" onPress={() => router.push('/calendar/history' as Href)} /> : null}
          </>
        )}
      </Screen>
      <ItemSheet item={sheet} onClose={() => setSheet(null)} />
    </>
  );
}

function Arrow({ icon, label, onPress }: { icon: 'chevron-back' | 'chevron-forward'; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={() => { haptic.light(); onPress(); }} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={22} color={colors.ink} />
    </Pressable>
  );
}

function MonthGrid({ days, month, chosen, today, byDay, onPick }: { days: string[]; month: string; chosen: string; today: string; byDay: Map<string, FeedItem[]>; onPick: (d: string) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      {LETTERS.map((l) => <Text key={l} maxFontSizeMultiplier={1.2} style={{ width: `${100 / 7}%`, textAlign: 'center', fontFamily: font.medium, fontSize: 11.5, color: colors.muted, paddingBottom: 6 }}>{l}</Text>)}
      {days.map((d) => {
        const items = byDay.get(d) ?? [];
        const on = d === chosen;
        const outside = !d.startsWith(month);
        const holiday = items.some((i) => i.kind === 'hr' && i.category === 'holiday' && !i.optional);
        return (
          <Pressable key={d} onPress={() => { haptic.light(); onPick(d); }} accessibilityRole="button" accessibilityState={{ selected: on }}
            accessibilityLabel={`${formatDay(d)}${d === today ? ', today' : ''}, ${items.length ? `${items.length} ${items.length === 1 ? 'item' : 'items'}` : 'nothing'}`}
            style={{ width: `${100 / 7}%`, height: 48, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
            <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.green : 'transparent', borderWidth: d === today ? 1.5 : 0, borderColor: colors.green }}>
              <Text maxFontSizeMultiplier={1.2} style={{ fontFamily: on || d === today ? font.bold : font.medium, fontSize: 14, color: on ? colors.white : outside ? colors.muted : holiday ? colors.bad : colors.ink }}>{Number(d.slice(8))}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 3, height: 6 }}>{dotsOf(items).map((c) => <View key={c} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c }} />)}</View>
          </Pressable>
        );
      })}
    </View>
  );
}
