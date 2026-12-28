/**
 * Sales calendar (RV web /team/calendar): follow-ups, dues, meetings and tasks by date, from
 * the same server data. Tap a day for its list, + to add. The server decides who sees what;
 * the ticks only narrow what it sent.
 */
import { useMemo, useState } from 'react';
import { Modal, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../../src/api';
import { useSession } from '../../src/auth/session';
import { Arrow, ItemRow, MonthGrid, MonthPicker } from '../../src/calendar/MonthView';
import { CALENDAR_KEY, Kind, Line, Pill, Wrap } from '../../src/calendar/parts';
import { useHiddenKinds } from '../../src/calendar/ticks';
import { useMonth } from '../../src/calendar/useMonth';
import { FeatureScreen } from '../../src/featureFlags';
import { byDay, CATEGORIES, CATEGORY_KEYS, isDay, namesOf, whoOf, type CalendarItem } from '../../src/lib/calendar';
import { formatDay, istDate, shiftMonth } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { canOpenOrders } from '../../src/lib/roles';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Row, Screen, T } from '../../src/ui';
import { ListSkeleton } from '../../src/ui/kit';
import { Fab } from '../../src/ui/premium';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { useScreenFocused } from '../../src/ui/useScreenFocused';
import { Pressable } from '../../src/ui/selectable';

function CalendarContent() {
  const router = useRouter();
  const qc = useQueryClient();
  const { day: asked, at } = useLocalSearchParams<{ day?: string; at?: string }>();
  const [shownAt, setShownAt] = useState(at);
  const [picked, setPicked] = useState(() => (isDay(asked) ? asked : istDate()));
  const [month, setMonth] = useState(() => picked.slice(0, 7));
  const [showTicks, setShowTicks] = useState(false);
  const [hidden, toggleKind] = useHiddenKinds();
  const [hiddenPeople, setHiddenPeople] = useState<ReadonlySet<string>>(new Set());
  const [due, setDue] = useState<CalendarItem | null>(null);
  const focused = useScreenFocused(() => void qc.invalidateQueries({ queryKey: CALENDAR_KEY }));
  const { q, days } = useMonth(month, focused);
  const pull = usePullRefresh(() => q.refetch());

  const goTo = (day: string) => { setPicked(day); setMonth(day.slice(0, 7)); };
  // Saving something on another day comes back here with that day (`at` differs each time).
  if (at !== shownAt) { setShownAt(at); if (isDay(asked)) goTo(asked); }

  const today = q.data?.today ?? istDate();
  const items = useMemo(() => byDay(q.data?.items ?? [], hidden, hiddenPeople), [q.data, hidden, hiddenPeople]);
  const goMonth = (m: string) => { setMonth(m); setPicked(today.startsWith(m) ? today : `${m}-01`); };
  const list = items.get(picked) ?? [];
  const people = q.data?.people ?? [];
  const off = hidden.size + hiddenPeople.size;

  const open = (i: CalendarItem) => {
    if (i.kind === 'due') setDue(i);
    else if (i.kind === 'task') router.push({ pathname: '/tasks/[id]', params: { id: i.id } });
    else if (i.kind === 'event') router.push({ pathname: '/calendar/event/[id]', params: { id: i.id } });
    else router.push({ pathname: '/calendar/lead/[id]', params: { id: i.id, kind: i.kind } });
  };
  const togglePerson = (id: string) => setHiddenPeople((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; });

  return (
    <View style={{ flex: 1 }}>
      <Screen {...pull} contentStyle={{ paddingBottom: 110 }}>
        <Row>
          <Arrow name="chevron-back" label="Previous month" onPress={() => goMonth(shiftMonth(month, -1))} />
          <MonthPicker month={month} onPick={goMonth} />
          <Arrow name="chevron-forward" label="Next month" onPress={() => goMonth(shiftMonth(month, 1))} />
        </Row>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Today" icon="today-outline" onPress={() => goTo(today)} style={{ flex: 1 }} />
          <Button label={off ? `Show and hide (${off} off)` : 'Show and hide'} icon="options-outline" onPress={() => setShowTicks(!showTicks)} style={{ flex: 2 }} />
        </View>
        {showTicks ? (
          <Card style={{ gap: spacing.md }}>
            <Wrap>{CATEGORY_KEYS.map((c) => <Pill key={c} role="checkbox" label={CATEGORIES[c].label} colour={CATEGORIES[c].colour} on={!hidden.has(c)} onPress={() => toggleKind(c)} />)}</Wrap>
            {people.length ? <T kind="label">Whose calendar</T> : null}
            {people.length ? <Wrap>{people.map((p) => <Pill key={p.id} role="checkbox" label={p.left ? `${p.name} (has left)` : p.name} on={!hiddenPeople.has(p.id)} onPress={() => togglePerson(p.id)} />)}</Wrap> : null}
          </Card>
        ) : null}

        {q.error && q.data ? <Notice text={`${errorMessage(q.error)} You are seeing the last version.`} /> : null}
        {q.data?.missing.length ? <Notice text={`Could not load ${namesOf(q.data.missing)} just now, so they are not shown. We will keep trying.`} /> : null}
        {q.data?.capped.length ? <Notice text={`There are too many ${namesOf(q.data.capped)} on these days to show them all. Open their own page for the full list.`} /> : null}

        {q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : (
          <>
            <MonthGrid days={days} month={month} today={today} items={items} picked={picked} onPick={setPicked} dim={q.isPending || q.isPlaceholderData} />
            <T kind="h2">{`${picked === today ? 'Today, ' : ''}${formatDay(picked)}`}</T>
            {q.isPending || q.isPlaceholderData ? <ListSkeleton rows={3} /> : list.length ? list.map((i) => <ItemRow key={i.key} item={i} onPress={() => open(i)} />) : (
              <Card style={{ alignItems: 'center', gap: spacing.sm }}>
                <T kind="small">{off ? 'Nothing on this day with these ticks.' : 'Nothing on this day.'}</T>
              </Card>
            )}
          </>
        )}
      </Screen>
      {q.data ? <Fab label={`Add to ${formatDay(picked)}`} onPress={() => router.push({ pathname: '/calendar/new', params: { day: picked } })} /> : null}
      <DueSheet item={due} onClose={() => setDue(null)} />
    </View>
  );
}

const Notice = ({ text }: { text: string }) => (
  <Card style={{ backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}><T kind="small" style={{ color: colors.warn }}>{text}</T></Card>
);

/** Money is view only here: the amount is the server's, and the order page is where it is handled. */
function DueSheet({ item, onClose }: { item: CalendarItem | null; onClose: () => void }) {
  const router = useRouter();
  const { access } = useSession();
  return (
    <Modal visible={!!item} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(15,17,17,0.35)' }} onPress={onClose} accessibilityLabel="Close" />
      {item ? (
        <View style={{ backgroundColor: colors.card, padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl }}>
          <T kind="h2">{item.title}</T>
          <Kind item={item} />
          {item.late ? <Chip label="Late" tone="bad" /> : null}
          <Line label="Due">{formatDay(item.day)}</Line>
          <Line label="Order">{item.order?.number ?? ''}</Line>
          <Line label="To collect">{item.order?.amount == null ? 'Part of this order was cancelled. Open the order for the amount.' : rupees(item.order.amount)}</Line>
          <Line label="Salesperson">{whoOf(item)}</Line>
          <T kind="small">Money is view only here. It leaves the calendar when the order is paid.</T>
          {canOpenOrders(access) ? <Button label="Open order" variant="primary" icon="open-outline" onPress={() => { onClose(); router.push({ pathname: '/orders/[id]', params: { id: item.id } }); }} /> : null}
          <Button label="Close" onPress={onClose} />
        </View>
      ) : null}
    </Modal>
  );
}

/** Feature switch "Sales calendar" (Developer head, staff panel → Feature switches). */
export default function CalendarScreen() {
  return <FeatureScreen feature="calendar" name="Sales calendar"><CalendarContent /></FeatureScreen>;
}
