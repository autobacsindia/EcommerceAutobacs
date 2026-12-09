/**
 * Festival theme (RV web: /team/marketing/festival-theme) — the marketing team
 * and the admin.
 *   GET /festival-theme/admin
 *   PUT /festival-theme/admin { enabled, themeKey, startsAt, endsAt }   the web's Save body
 * The same form as RV web: the switch, which festival, and the start and end in
 * IST (lib/marketingForms festivalBody — the end must be after the start). RV
 * web sends no version field, so neither does the phone. The whole website
 * changes look, so Save asks first; the screen then shows the server's saved
 * answer (`live` is the server's verdict). The festival price offer stays on RV web.
 */
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type FestivalThemeBody } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { FESTIVAL_NAMES, festivalStatus } from '../../src/lib/marketing';
import { FESTIVAL_HELP, FESTIVAL_KEYS, festivalBody, festivalDraftOf, sameFestival, type FestivalDraft } from '../../src/lib/marketingForms';
import { FESTIVAL_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Card, Chip, ErrorState, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { WhenField } from '../../src/ui/WhenField';

export default function Festival() {
  const qc = useQueryClient();
  const theme = useQuery({ queryKey: FESTIVAL_KEY, queryFn: () => marketingApi.festivalTheme() });
  const [typed, setTyped] = useState<FestivalDraft | null>(null);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (body: FestivalThemeBody) => marketingApi.saveFestivalTheme(body),
    onSuccess: (saved) => { qc.setQueryData(FESTIVAL_KEY, saved); setTyped(null); },
    onError: () => void qc.invalidateQueries({ queryKey: FESTIVAL_KEY }),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: FESTIVAL_KEY }));
  const t = theme.data;
  const draft = t ? typed ?? festivalDraftOf(t) : null;
  const set = (patch: Partial<FestivalDraft>) => {
    if (!draft) return;
    if (save.isSuccess || save.isError) save.reset();
    setTyped({ ...draft, ...patch });
  };
  const check = t && draft ? festivalBody(draft, t) : null;
  const changed = !!(t && check?.body && !sameFestival(check.body, t));
  const name = draft ? FESTIVAL_NAMES[draft.themeKey] ?? draft.themeKey : '';
  const body = check?.body ?? null;

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Festival theme' }} />
      {theme.isPending ? <DetailSkeleton /> : null}
      {theme.error && !t ? <ErrorState message={errorMessage(theme.error)} onRetry={() => void theme.refetch()} /> : null}
      {t && draft && check ? (
        <>
          <Card style={{ gap: spacing.sm }}>
            <T kind="small">
              Festive look for the shop. Pick one, set the dates and switch it on. It switches itself off at the end time, and the normal website comes back by itself.
            </T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <Chip label={festivalStatus(t)} tone={t.live ? 'ok' : 'grey'} />
            </View>
            {t.updatedAt ? <T kind="caption">Last changed {formatWhen(t.updatedAt)}</T> : null}
          </Card>
          <Card style={{ gap: spacing.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
              <T kind="bodyBold" style={{ flex: 1 }}>Festival theme on</T>
              <Switch value={draft.enabled} onValueChange={(enabled) => set({ enabled })} trackColor={{ true: colors.green }} accessibilityLabel="Festival theme on" disabled={save.isPending} />
            </View>
            <View style={{ gap: 4 }}>
              <T kind="small">Festival</T>
              <Segmented value={draft.themeKey} onChange={(themeKey) => set({ themeKey })} options={FESTIVAL_KEYS.map((k) => ({ value: k as string, label: FESTIVAL_NAMES[k] ?? k }))} />
              {FESTIVAL_HELP[draft.themeKey] ? <T kind="caption">{FESTIVAL_HELP[draft.themeKey]}</T> : null}
            </View>
            <WhenField label="Starts (IST)" value={draft.starts} onChange={(starts) => set({ starts })} hint="Leave empty to start as soon as you save." />
            <WhenField label="Ends (IST)" value={draft.ends} onChange={(ends) => set({ ends })} defaultTime="23:59" hint="The countdown counts to this time. Leave empty for no end (no countdown)." />
            {check.error ? <T kind="small" style={{ color: colors.bad }}>{check.error}</T> : null}
            {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
            {save.isSuccess ? <T kind="small" style={{ color: colors.green }}>Saved. The website updates within a minute.</T> : null}
            <ConfirmButton
              label="Save"
              question={body
                ? `Save the ${name} look, switched ${body.enabled ? 'ON' : 'OFF'}${body.startsAt ? `, from ${formatWhen(body.startsAt)}` : ''}${body.endsAt ? ` until ${formatWhen(body.endsAt)}` : ''}? ${body.enabled ? 'Inside its dates every visitor sees it on the website within a minute.' : 'The normal website shows for every visitor within a minute.'}`
                : ''}
              confirmLabel="Yes, save"
              disabled={!body || !changed}
              loading={save.isPending}
              onConfirm={() => { if (body) save.mutate(body); }}
            />
            {!changed && !check.error ? <T kind="caption" style={{ textAlign: 'center' }}>Change the switch, the festival or a date, then save.</T> : null}
            <T kind="caption">The festival price offer (which products, how much off) is set on RV web.</T>
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
