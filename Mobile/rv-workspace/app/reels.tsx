/**
 * Customer reels (RV web admin/reels): watch, approve, reject with a reason, or
 * take a live one down. Never optimistic: every tab is read again after a step,
 * and the server refuses a step the reel is past. The video opens in the phone's
 * browser. Uploading a team reel is on RV web.
 */
import { useState } from 'react';
import { Image, Linking, View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { adminSiteApi, errorMessage } from '../src/api';
import type { Reel, ReelStatus } from '../src/api/adminSite';
import { noVideoText, REEL_STOCK, REEL_TABS, reelSteps, REJECT_MAX, REJECT_REASONS, rejectReason } from '../src/lib/adminSite';
import { formatWhen } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, Chip, Field, Screen, T } from '../src/ui';
import { ConfirmButton } from '../src/ui/ConfirmButton';
import { Empty, PagedList } from '../src/ui/kit';
import { ChipRow, FilterChip } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { APPROVALS_KEY, REELS_KEY } from '../src/work/keys';

type Step = { do: 'approve' | 'remove' } | { do: 'reject'; reason: string };

function ReelCard({ r }: { r: Reel }) {
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [preset, setPreset] = useState('');
  const [note, setNote] = useState('');
  const [openErr, setOpenErr] = useState('');
  const step = useMutation({
    meta: { haptic: true },
    mutationFn: (s: Step) => (s.do === 'reject' ? adminSiteApi.rejectReel(r.id, s.reason) : s.do === 'approve' ? adminSiteApi.approveReel(r.id) : adminSiteApi.removeReel(r.id)),
    onSettled: () => Promise.all([REELS_KEY, APPROVALS_KEY].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  const can = reelSteps(r);
  const busy = step.isPending;
  const reason = rejectReason(preset, note);
  const who = r.creator?.name || 'Unknown creator';
  const p = r.productLive === false ? null : r.product;
  const seen = r.status === 'approved' || r.status === 'removed';
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        {r.source === 'team' ? <Chip label="Team" tone="info" /> : null}
        {r.durationSec ? <Chip label={`${Math.round(r.durationSec)} seconds`} tone="grey" /> : null}
        {r.reportCount ? <Chip label={`${r.reportCount} ${r.reportCount === 1 ? 'report' : 'reports'}`} tone="bad" /> : null}
      </View>
      <T kind="bodyBold">{who}</T>
      <T kind="caption">{formatWhen(r.createdAt)}{seen ? ` · ${r.viewCount ?? 0} views · ${r.likeCount} likes` : ''}</T>
      {r.posterUrl ? <Image source={{ uri: r.posterUrl }} style={{ width: '100%', aspectRatio: 1, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="contain" accessibilityLabel={`Picture of the reel by ${who}`} /> : null}
      {r.mp4Url
        ? <Button label="Watch the video" icon="play-circle-outline" onPress={() => { setOpenErr(''); Linking.openURL(r.mp4Url!).catch(() => setOpenErr('Could not open the video.')); }} />
        : <T kind="small">{noVideoText(r.status)}</T>}
      {openErr ? <T kind="small" style={{ color: colors.bad }}>{openErr}</T> : null}
      <T kind={r.caption ? 'body' : 'caption'}>{r.caption || 'No caption'}</T>
      {p ? (
        <T kind="small">{p.title} · {rupees(p.price)}{p.hasVariants ? ' onwards' : ''}{p.festivalPrice ? ` · festival offer ${rupees(p.festivalPrice)}` : ''}{REEL_STOCK[p.availability] ? ` · ${REEL_STOCK[p.availability]}` : ''}</T>
      ) : <T kind="small" style={{ color: colors.warn }}>The tagged product is no longer on sale, so this reel is hidden from shoppers.</T>}
      {r.status === 'rejected' && r.rejectReason ? <T kind="small">Reason given: {r.rejectReason}</T> : null}
      {rejecting && can.reject ? (
        <>
          <T kind="label">Why? {who} will see this.</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {REJECT_REASONS.map((x) => <FilterChip key={x} label={x} on={preset === x} onPress={() => { if (!busy) setPreset(preset === x ? '' : x); }} />)}
          </View>
          <Field label="Details (needed if you did not pick a reason)" value={note} onChangeText={setNote} multiline maxLength={REJECT_MAX} editable={!busy} />
          <ConfirmButton label="Reject reel" variant="danger" question={`Reject this reel? ${who} will see: “${reason}”. It will not show in the shop.`} confirmLabel="Yes, reject it" disabled={!reason || busy} loading={busy} onConfirm={() => step.mutate({ do: 'reject', reason })} />
          <Button label="Cancel" disabled={busy} onPress={() => setRejecting(false)} />
        </>
      ) : (
        <>
          {can.approve ? <ConfirmButton label={r.status === 'rejected' ? 'Approve after all' : 'Approve'} question="Approve this reel? Every shopper on the website and the customer app can watch it." confirmLabel="Yes, approve it" disabled={busy} loading={busy} onConfirm={() => step.mutate({ do: 'approve' })} /> : null}
          {can.reject ? <Button label="Reject" disabled={busy} onPress={() => setRejecting(true)} /> : null}
          {can.remove ? <ConfirmButton label="Remove" variant="danger" question="Take this reel down? Shoppers stop seeing it straight away, and it cannot be put back." confirmLabel="Yes, remove it" disabled={busy} loading={busy} onConfirm={() => step.mutate({ do: 'remove' })} /> : null}
        </>
      )}
      {step.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(step.error)}</T> : null}
    </Card>
  );
}

export default function Reels() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<ReelStatus>('pending');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: REELS_KEY }));
  const query = useInfiniteQuery({
    queryKey: [...REELS_KEY, tab],
    queryFn: ({ pageParam }) => adminSiteApi.reels(tab, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Customer reels' }} />
      <ChipRow>{REEL_TABS.map((t) => <FilterChip key={t.value} label={t.label} on={tab === t.value} onPress={() => setTab(t.value)} />)}</ChipRow>
      <PagedList query={query} what="Customer reels" rowsOf={(p) => p.reels}
        empty={<Empty icon="videocam-outline" title={REEL_TABS.find((t) => t.value === tab)!.empty} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((r) => <ReelCard key={`${r.id}:${r.status}`} r={r} />)}</View>} />
      <T kind="caption">Uploading a reel for the team is on RV web.</T>
    </Screen>
  );
}
