/**
 * Festival theme (RV web: /team/marketing/festival-theme) — the marketing team
 * and the admin.
 *   GET /festival-theme/admin
 *   PUT /festival-theme/admin { enabled, themeKey, startsAt, endsAt }   the web's Save body
 * The phone only flips the switch: the theme and the dates go back exactly as
 * the server last sent them (lib/marketing festivalSwitchBody), read fresh just
 * before saving so someone else's change of dates is not overwritten with an old
 * copy. After a yes; the screen then shows the server's saved answer (`live` is
 * the server's verdict). Picking the theme and its dates stays on RV web.
 */
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { FESTIVAL_NAMES, festivalStatus, festivalSwitchBody } from '../../src/lib/marketing';
import { FESTIVAL_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Card, Chip, ErrorState, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

export default function Festival() {
  const qc = useQueryClient();
  const theme = useQuery({ queryKey: FESTIVAL_KEY, queryFn: () => marketingApi.festivalTheme() });
  const flip = useMutation({
    meta: { haptic: true },
    mutationFn: async (enabled: boolean) => {
      // Read again first: the dates sent back are the server's newest, not this screen's copy.
      const fresh = await marketingApi.festivalTheme();
      return marketingApi.saveFestivalTheme(festivalSwitchBody(fresh, enabled));
    },
    onSuccess: (saved) => qc.setQueryData(FESTIVAL_KEY, saved),
    onError: () => void qc.invalidateQueries({ queryKey: FESTIVAL_KEY }),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: FESTIVAL_KEY }));
  const t = theme.data;
  const name = t ? FESTIVAL_NAMES[t.themeKey] ?? t.themeKey : '';
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Festival theme' }} />
      {theme.isPending ? <DetailSkeleton /> : null}
      {theme.error && !t ? <ErrorState message={errorMessage(theme.error)} onRetry={() => void theme.refetch()} /> : null}
      {t ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="bodyBold">{name} look</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Chip label={festivalStatus(t)} tone={t.live ? 'ok' : 'grey'} />
            <Chip label={t.enabled ? 'Switch: on' : 'Switch: off'} tone="grey" />
          </View>
          <T kind="small">Starts: {t.startsAt ? formatWhen(t.startsAt) : 'no start date'}</T>
          <T kind="small">Ends: {t.endsAt ? formatWhen(t.endsAt) : 'no end date'}</T>
          {t.updatedAt ? <T kind="caption">Last changed {formatWhen(t.updatedAt)}</T> : null}
          {flip.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(flip.error)}</T> : null}
          {flip.isSuccess ? <T kind="small" style={{ color: colors.green }}>Saved. The website updates within a minute.</T> : null}
          <ConfirmButton
            label={t.enabled ? 'Switch the festival look off' : 'Switch the festival look on'}
            variant={t.enabled ? 'outline' : 'primary'}
            question={t.enabled
              ? `Switch the ${name} look off? The normal website comes back for every visitor within a minute.`
              : `Switch the ${name} look on? Inside its dates every visitor sees it on the website within a minute.`}
            confirmLabel={t.enabled ? 'Yes, switch off' : 'Yes, switch on'}
            loading={flip.isPending}
            onConfirm={() => flip.mutate(!t.enabled)}
          />
          <T kind="caption">Choosing Diwali, Black Friday or Christmas and its dates is on RV web.</T>
        </Card>
      ) : null}
    </Screen>
  );
}
