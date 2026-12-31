/**
 * Calls (RV web /team/calls and /admin/calls) — customers' calls to the business
 * number, from Exotel:
 *   To call back   missed calls waiting on me (the GTM head and the admin: everyone's)
 *   All calls      answered and missed, filterable
 * A salesperson sees their own calls; the GTM head and the admin see everyone's and
 * can pick a salesperson (the server sends `seesAll` and scopes every list).
 * "Called back" is the server's `canMarkCalledBack`; pressing Call counts a call tap
 * on the server (fire-and-forget — a failed count never stops the call).
 * Recordings play here (src/calls/RecordingPlayer.tsx) on installs that have the
 * audio part; older installs keep "play it on RV web".
 */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, gtmApi, type CallRow } from '../src/api';
import { LiveCalls, MyAvailability } from '../src/calls/LiveCalls';
import { RecordingPlayer } from '../src/calls/RecordingPlayer';
import {
  callbackDoneLine, callbackOwnerLine, STATUS_TEXT, STATUS_TONE, talkTime, urgencyLine, whoLine, type CallStatusFilter, type CallView,
} from '../src/lib/calls';
import { formatWhen } from '../src/lib/dates';
import { dialable } from '../src/lib/format';
import { CALLS_KEY, SALES_ACTIVITY_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList, StatTile } from '../src/ui/kit';
import { ChipRow, FilterChip } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';

const REFRESH_MS = 60_000;

function CallCard({ c, showUsual }: { c: CallRow; showUsual: boolean }) {
  const qc = useQueryClient();
  const done = useMutation({
    meta: { haptic: true },
    mutationFn: (result: 'answered' | 'no_answer') => gtmApi.calledBack(c.id, result),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: CALLS_KEY });
      void qc.invalidateQueries({ queryKey: ['leads'] });
    },
  });
  const tel = dialable(c.phone);
  const call = () => {
    if (c.leadId) {
      gtmApi.noteCallTap('lead', c.leadId).then(() => qc.invalidateQueries({ queryKey: SALES_ACTIVITY_KEY }), () => undefined);
    }
    void Linking.openURL(`tel:${tel}`);
  };
  const who = whoLine(c);
  const owner = callbackOwnerLine(c);
  const closed = callbackDoneLine(c);
  const talk = talkTime(c.durationSec);
  return (
    <Card style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <T kind="bodyBold">{c.customerName || 'Unknown caller'}</T>
          <T kind="small">{c.phone}</T>
          <T kind="caption">{formatWhen(c.startedAt)}{talk ? ` · talked ${talk}` : ''}</T>
        </View>
        <Chip label={STATUS_TEXT[c.status]} tone={STATUS_TONE[c.status]} />
      </View>
      {who ? <T kind="small">{who}</T> : null}
      {showUsual && c.usualAgent ? <T kind="caption">Usual salesperson: {c.usualAgent.name}</T> : null}
      {owner ? <T kind="small" style={{ color: colors.bad }}>{owner}</T> : null}
      {urgencyLine(c) ? <T kind="small" style={{ color: colors.bad }}>{urgencyLine(c)}</T> : null}
      {c.customerOwner ? <T kind="caption">Followed up by {c.customerOwner.name}</T> : null}
      {closed ? <T kind="caption">{closed}</T> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {tel ? <Button label="Call" icon="call-outline" onPress={call} style={{ flexGrow: 1 }} /> : null}
        {c.canMarkCalledBack ? (
          <>
            <Button label="We spoke" icon="checkmark" variant="primary" loading={done.isPending} onPress={() => done.mutate('answered')} style={{ flexGrow: 1 }} />
            <Button label="No answer" variant="ghost" disabled={done.isPending} onPress={() => done.mutate('no_answer')} style={{ flexGrow: 1 }} />
          </>
        ) : null}
        {c.leadId ? (
          <Button label="Open lead" variant="ghost" onPress={() => router.push({ pathname: '/leads/[id]', params: { id: c.leadId as string } })} style={{ flexGrow: 1 }} />
        ) : null}
      </View>
      {c.canPlay ? <RecordingPlayer callId={c.id} durationSec={c.durationSec} /> : null}
      {done.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(done.error)}</T> : null}
    </Card>
  );
}

export default function Calls() {
  const qc = useQueryClient();
  const [view, setView] = useState<CallView>('callback');
  const [status, setStatus] = useState<CallStatusFilter>('');
  const [agent, setAgent] = useState('');

  const summary = useQuery({ queryKey: [...CALLS_KEY, 'summary'], queryFn: () => gtmApi.callSummary(), refetchInterval: REFRESH_MS });
  const seesAll = !!summary.data?.seesAll;
  const people = useQuery({ queryKey: [...CALLS_KEY, 'people'], queryFn: () => gtmApi.callPeople(), enabled: seesAll, staleTime: 5 * 60_000 });
  const opts = { view, status: view === 'calls' ? status : '' as const, agent: seesAll ? agent : '' };
  const list = useInfiniteQuery({
    queryKey: [...CALLS_KEY, 'list', opts],
    queryFn: ({ pageParam }) => gtmApi.calls({ ...opts, cursor: pageParam }, seesAll),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: REFRESH_MS,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: CALLS_KEY }));
  const s = summary.data;

  return (
    <Screen {...pull}>
      <T kind="small">
        Customers’ calls to the business number, from Exotel. {s ? (seesAll ? 'You see everyone’s calls.' : 'You see your own calls and missed calls waiting on you.') : ''}
      </T>
      <LiveCalls />
      <MyAvailability />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <StatTile label="To call back" value={s?.toCallBack} tone="bad" icon="call-outline" loading={summary.isPending} />
        <StatTile label="Missed today" value={s?.missedToday} icon="close-circle-outline" loading={summary.isPending} />
        <StatTile label="Answered today" value={s?.answeredToday} tone="ok" icon="checkmark-circle-outline" loading={summary.isPending} />
      </View>
      <Segmented value={view} onChange={setView} options={[{ value: 'callback', label: 'To call back' }, { value: 'calls', label: 'All calls' }]} />
      {view === 'calls' ? (
        <Segmented
          value={status || 'both'}
          onChange={(v) => setStatus(v === 'both' ? '' : v)}
          options={[{ value: 'both', label: 'Both' }, { value: 'answered', label: 'Answered' }, { value: 'missed', label: 'Missed' }]}
        />
      ) : null}
      {seesAll && people.data?.length ? (
        <ChipRow>
          <FilterChip label="Everyone" on={!agent} onPress={() => setAgent('')} />
          {people.data.map((p) => <FilterChip key={p.userId} label={p.name} on={agent === p.userId} onPress={() => setAgent(p.userId)} />)}
        </ChipRow>
      ) : null}
      <PagedList
        query={list}
        what="Calls"
        rowsOf={(p) => p.calls}
        empty={<Empty icon="call-outline" title={view === 'callback' ? 'Nobody is waiting for a call back.' : 'No calls yet.'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((c) => <CallCard key={c.id} c={c} showUsual={seesAll} />)}</View>}
      />
    </Screen>
  );
}
