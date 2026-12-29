/**
 * The hot soup board (RV web's HeatBoard), to look at only: every team for the
 * admin, their own team for a head. Totals, holders and rows are the server's, in
 * pages, hottest first. The admin can give an item nobody holds to someone.
 */
import { Fragment, useState } from 'react';
import { View } from 'react-native';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, soupApi, type Heat, type SoupItem } from '../api';
import type { SoupBoard as Board, TrendDays } from '../api/soup';
import { formatDay } from '../lib/dates';
import { assignQuestion, isPerson, nobodyHolds, officeTime, STAFF_TEAMS } from '../lib/delays';
import { listFilters, SOUP_SOURCES } from '../lib/listFilters';
import { trendByDay } from '../lib/soupTrend';
import { colors, spacing } from '../theme';
import { ConfirmButton } from '../ui/ConfirmButton';
import { FilterSelect } from '../ui/FilterSelect';
import { Card, Button, Chip, Segmented, T, type Tone } from '../ui';
import { ListFilters, useListFilters } from '../ui/ListFilters';
import { Empty, PagedList } from '../ui/kit';
import { SectionTitle } from '../ui/premium';
import { Pressable } from '../ui/selectable';
import { DELAYS_KEY, SOUP_KEY } from './keys';

const teamName = (t: string) => STAFF_TEAMS[t] ?? (t === 'admins' ? 'Admin to act' : t === 'unassigned' || !t ? 'Unassigned' : t);

function Trend({ team }: { team?: string }) {
  const [days, setDays] = useState<TrendDays>('7');
  const q = useQuery({ queryKey: [...SOUP_KEY, 'trend', days, team ?? ''], queryFn: () => soupApi.trend(days, team), placeholderData: keepPreviousData });
  const rows = trendByDay(q.data?.rows ?? []);
  const max = Math.max(1, ...rows.map((r) => r.late));
  return (
    <>
      <SectionTitle title="Went late, per day" />
      <Segmented value={days} onChange={setDays} options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }]} />
      <Card style={{ gap: 6 }}>
        {q.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(q.error)}</T> : null}
        {q.data && !rows.length ? <T kind="small">Nothing went late in this period.</T> : null}
        {rows.map((r) => (
          <View key={r.day} style={{ gap: 3 }}>
            <T kind="caption">{formatDay(r.day)}: {r.late} went late, {r.stillOpen} still open</T>
            <View style={{ height: 6, width: `${(r.late / max) * 100}%`, borderRadius: 3, overflow: 'hidden', backgroundColor: colors.warn }}>
              <View style={{ height: 6, width: `${(r.stillOpen / Math.max(1, r.late)) * 100}%`, backgroundColor: colors.bad }} />
            </View>
          </View>
        ))}
      </Card>
    </>
  );
}

/** Not optimistic: the item keeps its place until the board is read again. */
function Assign({ item, staff }: { item: SoupItem; staff: NonNullable<Board['assignable']> }) {
  const qc = useQueryClient();
  const [to, setTo] = useState('');
  const give = useMutation({
    meta: { haptic: true },
    mutationFn: () => soupApi.assign(item.key, to),
    onSettled: () => Promise.all([SOUP_KEY, DELAYS_KEY].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  const person = staff.find((s) => s.id === to);
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row' }}>
        <FilterSelect label="Give it to" allLabel="Choose a person" value={to} onChange={(v) => { if (!give.isPending) { give.reset(); setTo(v); } }}
          options={staff.map((s) => ({ value: s.id, label: `${s.name} (${teamName(s.team)})` }))} />
      </View>
      <ConfirmButton key={to} label="Assign" question={person ? assignQuestion(item, person.name) : ''} confirmLabel="Yes, assign it" disabled={!person || give.isPending} loading={give.isPending} onConfirm={() => give.mutate()} />
      {give.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(give.error)}</T> : null}
    </Card>
  );
}

export function SoupBoard({ admin, heat, renderItem }: {
  admin: boolean;
  heat: Record<Heat, { label: string; tone: Tone }>;
  renderItem: (item: SoupItem) => React.ReactNode;
}) {
  const list = useListFilters(listFilters.soupBoard(admin ? Object.entries(STAFF_TEAMS).map(([value, label]) => ({ value, label })) : []));
  const [hot, setHot] = useState<Heat | ''>('');
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);
  const [loose, setLoose] = useState(false);
  const filters = { ...list.query, ...(hot ? { heat: hot } : {}), ...(loose ? { holder: 'unassigned' } : person ? { person: person.id } : {}) };
  const query = useInfiniteQuery({
    queryKey: [...SOUP_KEY, 'board', filters],
    queryFn: ({ pageParam }) => soupApi.board(filters, pageParam),
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const b = query.data?.pages[0];
  const partial = [...(b?.truncated ?? []).map((s) => `${SOUP_SOURCES[s] ?? s} (too many to read at once)`), ...(b?.failed ?? []).map((s) => `${SOUP_SOURCES[s] ?? s} (could not load)`)];
  return (
    <>
      <ListFilters list={list} />
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {(['burning', 'hot', 'warm', 'cool'] as const).map((k) => (
          <Pressable key={k} style={{ flex: 1 }} onPress={() => setHot(hot === k ? '' : k)} accessibilityRole="button" accessibilityState={{ selected: hot === k }} accessibilityLabel={`${heat[k].label}, ${b?.totals[k] ?? 0}`}>
            <Card style={{ alignItems: 'center', gap: 2, paddingVertical: 10, paddingHorizontal: 4, borderWidth: 1, borderColor: hot === k ? colors.ink : colors.line }}>
              <T kind="h1">{b ? b.totals[k] : '—'}</T>
              <T kind="caption">{heat[k].label}</T>
            </Card>
          </Pressable>
        ))}
      </View>
      {admin && (loose || b?.unassigned) ? <Button label={loose ? 'Only unassigned: show everything' : `Unassigned: ${b?.unassigned}. Show only these`} icon={loose ? 'close' : 'person-add-outline'} onPress={() => { setPerson(null); setLoose(!loose); }} /> : null}
      {person ? <Button label={`Only ${person.name}: show everyone`} icon="close" onPress={() => setPerson(null)} /> : null}
      {partial.length ? <T kind="small" style={{ color: colors.warn }}>Partial view: {partial.join(', ')}.</T> : null}
      {b && Object.keys(b.byTeam).length > 1 ? (
        <Card style={{ gap: 6 }}>
          <T kind="label">By team</T>
          {Object.entries(b.byTeam).map(([t, c]) => <T key={t} kind="small">{teamName(t)}: {c.burning} burning, {c.hot} hot, {c.warm} warm, {c.cool} cool</T>)}
        </Card>
      ) : null}
      {b?.hottestHolders.length ? (
        <>
          <SectionTitle title="Hottest holders" />
          <Card style={{ gap: spacing.sm }}>
            {b.hottestHolders.map((h) => {
              const row = (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40 }}>
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold">{h.name}</T>
                    <T kind="caption">{teamName(h.team)} · {h.total} held · longest {officeTime(h.longestMin)}</T>
                  </View>
                  {h.counts.burning ? <Chip label={`${h.counts.burning} burning`} tone="bad" /> : null}
                  {h.counts.hot ? <Chip label={`${h.counts.hot} hot`} tone="warn" /> : null}
                </View>
              );
              // A whole team, "Admin to act" and "Unassigned" are not people: the server has no filter for them here.
              return isPerson(h.id)
                ? <Pressable key={h.id} accessibilityRole="button" accessibilityLabel={`Show only ${h.name}`} onPress={() => { setLoose(false); setPerson({ id: h.id, name: h.name }); }}>{row}</Pressable>
                : <View key={h.id}>{row}</View>;
            })}
          </Card>
        </>
      ) : null}
      <SectionTitle title="Hottest first" />
      <PagedList
        query={query}
        what="Hot soup"
        rowsOf={(p) => p.items}
        empty={<Empty icon="snow-outline" title="Nothing waiting" hint="Nothing matches here." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((i) => <Fragment key={i.key}>{renderItem(i)}{admin && b?.assignable && nobodyHolds(i) ? <Assign item={i} staff={b.assignable} /> : null}</Fragment>)}</View>}
      />
      <Trend team={admin && STAFF_TEAMS[list.query.team ?? ''] ? list.query.team : undefined} />
    </>
  );
}
