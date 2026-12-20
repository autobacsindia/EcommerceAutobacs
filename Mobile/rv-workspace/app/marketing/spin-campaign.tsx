/**
 * One spin campaign (RV web: /team/marketing/spin/[id]). The marketing team and
 * the admin (adminOrMarketing).
 *   GET   /spin/admin/campaigns  (found by id, as RV web does)  ·  GET /spin/admin/campaigns/:id/prizes
 *   GET   /spin/admin/campaigns/:id/odds?paidOrdersPerDay=      the server's odds — exactly what the draw uses
 *   PUT   /spin/admin/campaigns/:id                             settings
 *   POST  /spin/admin/campaigns/:id/publish                     go live, behind the safety gate (422 = named reasons)
 *   PATCH /spin/admin/campaigns/:id/status { status: 'off' }    the kill switch
 *   POST  /spin/admin/campaigns/:id/clone { slug }              a new window, as a draft
 * Prizes open marketing/spin-prize. Removing a prize is the admin's, on RV web
 * (the server allows it to the admin only). The odds are never worked out here.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type SpinCampaign, type SpinCampaignBody, type SpinPrize } from '../../src/api';
import { publishErrorsOf, type PublishFieldError } from '../../src/api/marketingOffers';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { chanceText, lastsText, PRIZE_KIND, prizeCouponLine, SPIN_STATUS, spinDraftOf, spinSettingsBody, type SpinDraft } from '../../src/lib/marketingOffers';
import { useDebounced } from '../../src/ui/useDebounced';
import { SPIN_KEY, spinKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { SpinFields } from '../../src/ui/SpinFields';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

const openPrize = (campaignId: string, params: { prizeId?: string; floor?: '1' }) =>
  router.push({ pathname: '/marketing/spin-prize', params: { campaignId, ...params } });

function Actions({ c }: { c: SpinCampaign }) {
  const qc = useQueryClient();
  const [named, setNamed] = useState<PublishFieldError[]>([]);
  const [cloneSlug, setCloneSlug] = useState(`${c.slug}-next`);
  const refresh = () => qc.invalidateQueries({ queryKey: SPIN_KEY });
  const publish = useMutation({
    meta: { haptic: true },
    mutationFn: () => marketingApi.publishSpinCampaign(c._id),
    onMutate: () => setNamed([]),
    onError: (e) => setNamed(publishErrorsOf(e) ?? []),
    onSettled: refresh,
  });
  const off = useMutation({ meta: { haptic: true }, mutationFn: () => marketingApi.switchOffSpinCampaign(c._id), onSettled: refresh });
  const clone = useMutation({
    meta: { haptic: true },
    mutationFn: () => marketingApi.cloneSpinCampaign(c._id, cloneSlug),
    onSuccess: (copy) => router.replace({ pathname: '/marketing/spin-campaign', params: { id: copy._id } }),
    onSettled: refresh,
  });
  const busy = publish.isPending || off.isPending || clone.isPending;
  const slugOk = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cloneSlug.trim());
  return (
    <View style={{ gap: spacing.sm }}>
      {c.status !== 'live' ? (
        <ConfirmButton
          label="Publish (go live)"
          icon="play-outline"
          question="Go live? Customers see the wheel after paying, from now on. The server checks the prizes first and says what is missing."
          confirmLabel="Yes, go live"
          disabled={busy}
          loading={publish.isPending}
          onConfirm={() => publish.mutate()}
        />
      ) : (
        <ConfirmButton
          label="Switch OFF now"
          variant="danger"
          icon="stop-outline"
          question="Switch the wheel off? It disappears immediately, including spins already in progress."
          confirmLabel="Yes, switch off"
          disabled={busy}
          loading={off.isPending}
          onConfirm={() => off.mutate()}
        />
      )}
      {named.length ? (
        <Card style={{ gap: 4, borderLeftWidth: 4, borderLeftColor: colors.bad }}>
          <T kind="bodyBold">This campaign can’t go live yet:</T>
          {named.map((e, i) => <T key={i} kind="small">{e.field ? `${e.field} — ` : ''}{e.message}</T>)}
        </Card>
      ) : null}
      {publish.error && !named.length ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(publish.error)}</T> : null}
      {off.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(off.error)}</T> : null}
      {c.status === 'live' && c.maxSpinsPerUserPerCampaign !== null ? (
        <T kind="small" style={{ color: colors.warn }}>
          Running it again later? Use Clone for next window — don’t just change the dates. Each customer’s {c.maxSpinsPerUserPerCampaign}-spin limit is counted against this campaign, so reusing it would leave everyone who already spun locked out.
        </T>
      ) : null}
      <Card style={{ gap: spacing.sm }}>
        <T kind="label">Clone for next window</T>
        <T kind="caption">A new draft with the same settings and prizes, fully restocked. Never re-run a campaign by editing its dates.</T>
        <Field label="Slug for the new campaign" value={cloneSlug} onChangeText={setCloneSlug} autoCapitalize="none" autoCorrect={false} maxLength={80}
          error={cloneSlug && !slugOk ? 'Small letters, numbers and dashes only.' : undefined} />
        {clone.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(clone.error)}</T> : null}
        <Button label="Clone" icon="copy-outline" disabled={busy || !slugOk} loading={clone.isPending} onPress={() => { if (!busy) clone.mutate(); }} />
      </Card>
    </View>
  );
}

function Settings({ c }: { c: SpinCampaign }) {
  const qc = useQueryClient();
  const [typed, setTyped] = useState<SpinDraft | null>(null);
  const draft = typed ?? spinDraftOf(c);
  const set = (patch: Partial<SpinDraft>) => setTyped({ ...draft, ...patch });
  const check = spinSettingsBody(draft);
  const errors = typed ? check.errors : {};
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (body: SpinCampaignBody) => marketingApi.updateSpinCampaign(c._id, body),
    onSuccess: () => setTyped(null),
    onSettled: () => qc.invalidateQueries({ queryKey: SPIN_KEY }),
  });
  return (
    <Section title="Campaign settings">
      <Card style={{ gap: spacing.md }}>
        <SpinFields draft={draft} set={set} errors={errors} />
        {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
        {typed && !check.body ? <T kind="small" style={{ color: colors.bad }}>Fix the marked fields to save.</T> : null}
        <Button
          label="Save settings"
          variant="primary"
          disabled={!typed || !check.body}
          loading={save.isPending}
          onPress={() => { if (check.body && !save.isPending) save.mutate(check.body); }}
        />
      </Card>
    </Section>
  );
}

function PrizeRow({ p, chance, campaignId }: { p: SpinPrize; chance: string | null; campaignId: string }) {
  const low = (p.stockRemaining ?? 0) <= 3;
  return (
    <Card style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <T kind="bodyBold">{p.name}</T>
        <Chip label={PRIZE_KIND[p.kind]} tone="grey" />
      </View>
      <T kind="small">
        <T kind="small" style={low ? { color: colors.bad } : undefined}>{p.stockRemaining ?? '∞'} left</T>
        {` · ${p.stockAwarded} given${p.sku ? ` · ${p.sku}` : ''}${p.minOrderValuePaise > 0 ? ` · min order ${rupees(p.minOrderValuePaise / 100)}` : ''}${chance ? ` · chance ${chance}` : ''}`}
      </T>
      <Button label="Edit" icon="create-outline" onPress={() => openPrize(campaignId, { prizeId: p._id })} />
    </Card>
  );
}

function Odds({ id, ready }: { id: string; ready: boolean }) {
  const [perDayText, setPerDayText] = useState('50');
  const perDay = Math.max(0, Math.min(100000, Number(useDebounced(perDayText)) || 0));
  const q = useQuery({ queryKey: [...spinKey(id), 'odds', perDay], queryFn: () => marketingApi.spinOdds(id, perDay), enabled: ready });
  return (
    <Section title="Live odds & how long stock lasts">
      <Card style={{ gap: spacing.sm }}>
        <T kind="caption">Computed by the server from current stock — this is exactly what the draw uses.</T>
        <Field label="Paid orders per day" value={perDayText} onChangeText={setPerDayText} keyboardType="number-pad" />
        {!q.data ? <T kind="small">{q.isPending ? 'Loading…' : 'Odds unavailable.'}</T> : q.data.rows.map((r) => (
          <View key={r.prizeId} style={{ gap: 2 }}>
            <T kind="bodyBold">{r.name}{r.isFloorPrize ? ' (fallback)' : ''}</T>
            <T kind="small">
              {chanceText(r.probability)} per spin · {r.expectedWinsPerDay.toFixed(1)} a day · {' '}
              <T kind="small" style={r.daysToExhaustion !== null && r.daysToExhaustion < 7 ? { color: colors.bad } : undefined}>{lastsText(r.daysToExhaustion)}</T>
            </T>
          </View>
        ))}
      </Card>
    </Section>
  );
}

export default function SpinCampaignScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  // RV web finds the campaign in the list by id; there is no single-campaign GET.
  const list = useQuery({ queryKey: [...SPIN_KEY, 'list-for', id], queryFn: async () => (await marketingApi.spinCampaigns(null)).campaigns, enabled: !!id });
  const prizesQ = useQuery({ queryKey: [...spinKey(id), 'prizes'], queryFn: () => marketingApi.spinPrizes(id), enabled: !!id });
  const oddsQ = useQuery({ queryKey: [...spinKey(id), 'odds', 50], queryFn: () => marketingApi.spinOdds(id, 50), enabled: !!id });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: SPIN_KEY }));
  const c = list.data?.find((x) => x._id === id) ?? null;

  if (!c) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Spin campaign' }} />
        {list.isPending ? <DetailSkeleton /> : null}
        {list.error && !list.data ? <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} /> : null}
        {list.data ? <ErrorState message="Campaign not found. It may be older than the newest 50 — open it on RV web." /> : null}
      </Screen>
    );
  }
  const st = SPIN_STATUS[c.status];
  const prizes = prizesQ.data ?? [];
  const floor = prizes.find((p) => p.isFloorPrize && p.active);
  const goodies = prizes.filter((p) => !p.isFloorPrize && p.active);
  const chanceOf = (pid: string) => {
    const r = oddsQ.data?.rows.find((x) => x.prizeId === pid);
    return r ? chanceText(r.probability) : null;
  };

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: c.name }} />
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <Chip label={st.label} tone={st.tone} />
          <T kind="small">{st.hint}</T>
        </View>
        <T kind="caption">{c.slug} · {formatWhen(c.startsAt)} → {formatWhen(c.endsAt)}</T>
      </View>
      {list.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(list.error)} Showing what was loaded.</T> : null}
      <Actions c={c} />
      <Settings key={JSON.stringify(spinDraftOf(c))} c={c} />

      <Section title="Guaranteed prize">
        <Card style={{ gap: spacing.sm }}>
          <T kind="caption">Everyone wins this if they don’t win a goodie.</T>
          {prizesQ.error && !prizesQ.data ? <ErrorState message={errorMessage(prizesQ.error)} onRetry={() => void prizesQ.refetch()} /> : null}
          {floor ? (
            <>
              <T kind="bodyBold">{floor.name}</T>
              <T kind="small">
                {PRIZE_KIND[floor.kind]}{floor.kind === 'coupon' ? ` · ${prizeCouponLine(floor)}` : ''} · unlimited · awarded {floor.stockAwarded} times
              </T>
              <Button label="Edit" icon="create-outline" onPress={() => openPrize(c._id, { prizeId: floor._id })} />
            </>
          ) : prizesQ.data ? (
            <>
              <T kind="small" style={{ color: colors.bad }}>
                Missing. The campaign cannot go live without it — once the goodies run out the wheel would have nothing to award. It is normally a discount coupon.
              </T>
              <Button label="Set up the guaranteed prize" variant="primary" icon="add-circle-outline" onPress={() => openPrize(c._id, { floor: '1' })} />
            </>
          ) : null}
        </Card>
      </Section>

      <Section title={`Goodies (${goodies.length})`}>
        <View style={{ gap: spacing.sm }}>
          <Button label="Add prize" icon="add-circle-outline" onPress={() => openPrize(c._id, {})} />
          {prizesQ.data && !goodies.length ? <T kind="small">No goodies yet. A wheel needs at least one real prize.</T> : null}
          {goodies.map((p) => <PrizeRow key={p._id} p={p} chance={chanceOf(p._id)} campaignId={c._id} />)}
          <T kind="caption">Removing a prize is the admin’s, on RV web.</T>
        </View>
      </Section>

      <Odds id={c._id} ready={!!prizesQ.data} />
    </Screen>
  );
}
