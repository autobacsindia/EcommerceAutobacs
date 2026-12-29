/**
 * My hot soup: the work I hold that is running late, hottest first
 * (GET /staff/hot-soup/me). The 5:30 pm summary push opens here. For each item
 * I can say why it is late and what happens next (POST /staff/hot-soup/:id/reason)
 * — the same reasons as RV web. Staff only: the admin never holds soup, so the
 * screen does not exist for them (app/_layout.tsx guard + lib/roles.ts).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useAccess } from '../src/auth/session';
import { FALLBACK, routeFor } from '../src/push/routes';
import { errorMessage, soupApi, type Heat, type SoupItem, type SoupReason } from '../src/api';
import { formatMinutes, formatWhen } from '../src/lib/dates';
import { HOME_KEY } from '../src/work/keys';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T, type Tone } from '../src/ui';
import { ListSkeleton } from '../src/ui/kit';
import { Illustrated, SectionTitle } from '../src/ui/premium';
import { showToast } from '../src/ui/toast';
import { Pressable } from '../src/ui/selectable';

const SOUP_KEY = [...HOME_KEY, 'soup'] as const;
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
  const picked = reasons.find((r) => r.code === code);
  const save = useMutation({
    mutationFn: () => soupApi.giveReason(item.delayId!, { code: code!, note: note.trim() || undefined }),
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
      <Field label={picked?.noteRequired ? 'What happened (needed)' : 'Note (optional)'} value={note} onChangeText={setNote} multiline maxLength={500} placeholder="Next step, who you are waiting on…" />
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" onPress={onDone} style={{ flex: 1 }} disabled={save.isPending} />
        <Button label="Save reason" variant="primary" onPress={() => save.mutate()} disabled={!ok} loading={save.isPending} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

function Item({ item, reasons }: { item: SoupItem; reasons: SoupReason[] }) {
  const [open, setOpen] = useState(false);
  const h = HEAT[item.heat];
  const access = useAccess();
  const to = item.appPath ? routeFor(item.appPath, access) : FALLBACK;
  const opens = to !== FALLBACK && to !== '/delays';
  const reasonLabel = item.lastReason ? reasons.find((r) => r.code === item.lastReason!.code)?.label ?? item.lastReason.code : null;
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
      <T kind="small">{item.stageLabel} · held {formatMinutes(item.heldMin)} of office time{item.late ? ' · past its deadline' : ''}</T>
      {item.lastReason ? (
        <View style={{ backgroundColor: colors.bg, borderRadius: radius.sm, padding: 8 }}>
          <T kind="caption">{`${reasonLabel} — ${item.lastReason.by}, ${formatWhen(item.lastReason.at)}`}</T>
          {item.lastReason.note ? <T kind="small">{item.lastReason.note}</T> : null}
        </View>
      ) : null}
      {open ? (
        <ReasonForm item={item} reasons={reasons} onDone={() => setOpen(false)} />
      ) : item.delayId ? (
        <Button label={item.lastReason ? 'Update the reason' : 'Give a reason'} icon="create-outline" onPress={() => setOpen(true)} />
      ) : null}
    </Card>
  );
}

export default function HotSoup() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SOUP_KEY, queryFn: () => soupApi.mine() });
  if (q.isPending) return <Screen><ListSkeleton rows={3} /></Screen>;
  if (q.error && !q.data) return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  const { items, counts, reasons, summaryAt } = q.data;
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void qc.invalidateQueries({ queryKey: SOUP_KEY })}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        {(['burning', 'hot', 'warm'] as const).map((k) => (
          <Card key={k} style={{ flex: 1, alignItems: 'center', gap: 2, paddingVertical: 12 }}>
            <Ionicons name={HEAT[k].icon} size={18} color={k === 'burning' ? colors.bad : k === 'hot' ? colors.warn : colors.info} />
            <T kind="h1">{counts[k]}</T>
            <T kind="caption">{HEAT[k].label}</T>
          </Card>
        ))}
      </View>
      <T kind="small">Everything you hold that is past or near its deadline. Give a reason and the next step before the {summaryAt} summary.</T>
      {items.length ? (
        <>
          <SectionTitle title="Hottest first" count={items.length} tone={counts.burning ? 'bad' : 'warn'} />
          {items.map((i) => <Item key={i.key} item={i} reasons={reasons} />)}
        </>
      ) : (
        <Card style={{ padding: 0 }}><Illustrated icon="snow-outline" tone="done" title="No hot soup" hint="Nothing you hold is running late. Keep it that way." /></Card>
      )}
    </Screen>
  );
}
