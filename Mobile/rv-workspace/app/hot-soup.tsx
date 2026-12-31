/**
 * Hot soup, as RV web's page:
 *   Mine             the work I hold that is running late, hottest first (GET /staff/hot-soup/me).
 *                    The daily summary push opens here. For each item I can say why it is
 *                    late, what happens next and when (POST /staff/hot-soup/:id/reason).
 *   My team / all    the board, for a team head and the admin (src/work/SoupBoard.tsx).
 * The admin never holds soup, so they see the board only.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useAccess } from '../src/auth/session';
import { SoupBoard } from '../src/work/SoupBoard';
import { FALLBACK, routeFor } from '../src/push/routes';
import { errorMessage, soupApi, type Heat, type SoupItem, type SoupReason } from '../src/api';
import { useHoursOn } from '../src/hooks/useOfficeHours';
import { formatWhen, istDate, istInstant } from '../src/lib/dates';
import { heldLine, soupHolder, STAFF_TEAMS, summaryTime } from '../src/lib/delays';
import { NO_WHEN, type When } from '../src/lib/marketingForms';
import { SOUP_KEY } from '../src/work/keys';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, Segmented, T, type Tone } from '../src/ui';
import { ListSkeleton } from '../src/ui/kit';
import { Illustrated, SectionTitle } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { WhenField } from '../src/ui/WhenField';
import { showToast } from '../src/ui/toast';
import { Pressable } from '../src/ui/selectable';

const HEAT: Record<Heat, { label: string; tone: Tone; icon: 'flame' | 'flame-outline' | 'thermometer-outline' | 'snow-outline' }> = {
  burning: { label: 'Burning', tone: 'bad', icon: 'flame' },
  hot: { label: 'Hot', tone: 'warn', icon: 'flame-outline' },
  warm: { label: 'Warm', tone: 'info', icon: 'thermometer-outline' },
  cool: { label: 'Cool', tone: 'grey', icon: 'snow-outline' },
};

function ReasonForm({ item, reasons, onDone }: { item: SoupItem; reasons: SoupReason[]; onDone: () => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [next, setNext] = useState<When>(NO_WHEN);
  const opens = useHoursOn(next.date || istDate())?.start ?? '09:00';
  const picked = reasons.find((r) => r.code === code);
  const save = useMutation({
    mutationFn: () => soupApi.giveReason(item.delayId!, {
      code: code!, note: note.trim() || undefined, ...(next.date ? { nextAt: istInstant(next.date, next.time || opens) } : {}),
    }),
    meta: { haptic: true },
    onSuccess: async () => {
      showToast({ text: 'Reason saved' });
      await qc.invalidateQueries({ queryKey: SOUP_KEY });
      onDone();
    },
  });
  const ok = !!code && (!picked?.noteRequired || note.trim().length >= 3);
  return (
    <View style={{ gap: spacing.sm, marginTop: spacing.sm }}>
      <T kind="label">Why is it late?</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {reasons.map((r) => (
          <Pressable key={r.code} onPress={() => setCode(r.code)} accessibilityRole="radio" accessibilityState={{ selected: code === r.code }}
            style={{ borderWidth: 1, borderColor: code === r.code ? colors.green : colors.line, backgroundColor: code === r.code ? colors.greenSoft : colors.card, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 7 }}>
            <T kind="small" style={{ color: code === r.code ? colors.green : colors.ink2 }}>{r.label}</T>
          </Pressable>
        ))}
      </View>
      <Field label={picked?.noteRequired ? 'Next step (required)' : 'Next step (optional)'} value={note} onChangeText={setNote} multiline maxLength={300} placeholder="e.g. Calling the customer at 11 tomorrow" />
      <WhenField label="Follow up on (optional)" value={next} onChange={setNext} defaultTime="10:00" />
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" onPress={onDone} style={{ flex: 1 }} disabled={save.isPending} />
        <Button label="Save reason" variant="primary" onPress={() => save.mutate()} disabled={!ok} loading={save.isPending} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

/** `reasons` only on my own items: on the board the row is to look at. */
function Item({ item, reasons }: { item: SoupItem; reasons?: SoupReason[] }) {
  const [open, setOpen] = useState(false);
  const h = HEAT[item.heat];
  const access = useAccess();
  const to = item.appPath ? routeFor(item.appPath, access) : FALLBACK;
  const opens = to !== FALLBACK && to !== '/delays';
  const reasonLabel = item.lastReason ? reasons?.find((r) => r.code === item.lastReason!.code)?.label ?? item.lastReason.code : null;
  return (
    <Card style={{ gap: 6, borderLeftWidth: 4, borderLeftColor: item.heat === 'burning' ? colors.bad : item.heat === 'hot' ? colors.warn : colors.line }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Chip label={h.label} tone={h.tone} icon={h.icon} />
        <T kind="caption">{item.sourceLabel}{item.ref ? ` · ${item.ref}` : ''}</T>
      </View>
      <Pressable disabled={!opens} onPress={() => router.push(to as never)} accessibilityRole={opens ? 'button' : undefined}
        accessibilityLabel={opens ? `Open ${item.title || item.ref}` : undefined} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: opens ? 40 : undefined }}>
        <T kind="bodyBold" style={{ flex: 1 }}>{item.title || item.ref}</T>
        {opens ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
      </Pressable>
      <T kind="small">{item.stageLabel}</T>
      <T kind="caption">{heldLine(item)}</T>
      {item.owner ? <T kind="small">With {soupHolder(item.owner)}{item.owner.team && item.owner.source !== 'team' ? ` (${STAFF_TEAMS[item.owner.team] ?? item.owner.team})` : ''}</T> : null}
      {item.lastReason ? (
        <View style={{ backgroundColor: colors.bg, borderRadius: radius.sm, padding: 8 }}>
          <T kind="caption">{`${reasonLabel} — ${item.lastReason.by}, ${formatWhen(item.lastReason.at)}`}</T>
          {item.lastReason.note ? <T kind="small">{item.lastReason.note}</T> : null}
          {item.lastReason.nextAt ? <T kind="small">Follow up on {formatWhen(item.lastReason.nextAt)}</T> : null}
        </View>
      ) : null}
      {open && reasons ? (
        <ReasonForm item={item} reasons={reasons} onDone={() => setOpen(false)} />
      ) : reasons && item.delayId ? (
        <Button label={item.lastReason ? 'Update the reason' : 'Give a reason'} icon="create-outline" onPress={() => setOpen(true)} />
      ) : null}
    </Card>
  );
}

function Mine() {
  const q = useQuery({ queryKey: SOUP_KEY, queryFn: () => soupApi.mine() });
  if (q.isPending) return <ListSkeleton rows={3} />;
  if (q.error && !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const { items, counts, reasons, summaryAt } = q.data;
  return (
    <>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        {(['burning', 'hot', 'warm', 'cool'] as const).map((k) => (
          <Card key={k} style={{ flex: 1, alignItems: 'center', gap: 2, paddingVertical: 12, paddingHorizontal: 4 }}>
            <Ionicons name={HEAT[k].icon} size={18} color={k === 'burning' ? colors.bad : k === 'hot' ? colors.warn : k === 'warm' ? colors.info : colors.muted} />
            <T kind="h1">{counts[k]}</T>
            <T kind="caption">{HEAT[k].label}</T>
          </Card>
        ))}
      </View>
      <T kind="small">Everything you hold that is past or near its deadline. Give a reason and the next step before the {summaryTime(summaryAt)} summary.</T>
      {items.length ? (
        <>
          <SectionTitle title="Hottest first" count={items.length} tone={counts.burning ? 'bad' : 'warn'} />
          {items.map((i) => <Item key={i.key} item={i} reasons={reasons} />)}
        </>
      ) : (
        <Card style={{ padding: 0 }}><Illustrated icon="snow-outline" tone="done" title="No hot soup" hint="Nothing you hold is running late. Keep it that way." /></Card>
      )}
    </>
  );
}

export default function HotSoup() {
  const qc = useQueryClient();
  const access = useAccess();
  const [view, setView] = useState<'mine' | 'board'>('mine');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: SOUP_KEY }));
  const board = access.teamSummary && (view === 'board' || !access.hotSoup);
  return (
    <Screen {...pull}>
      {access.teamSummary && access.hotSoup ? <Segmented value={view} onChange={setView} options={[{ value: 'mine', label: 'Mine' }, { value: 'board', label: 'My team' }]} /> : null}
      {board ? <SoupBoard admin={!access.hotSoup} heat={HEAT} renderItem={(i) => <Item key={i.key} item={i} />} /> : <Mine />}
    </Screen>
  );
}
