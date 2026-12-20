/**
 * New spin campaign (RV web: the "+ New campaign" form on /team/marketing/spin).
 * The marketing team and the admin.
 *   POST /spin/admin/campaigns     always created as a DRAFT — it does nothing until published
 * The body is RV web's own (lib/marketingOffers spinCreateBody): rupees typed,
 * paise sent. After saving, the campaign opens so prizes can be added.
 */
import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type SpinCampaignBody } from '../../src/api';
import { emptySpinDraft, spinCreateBody, type SpinDraft } from '../../src/lib/marketingOffers';
import { SPIN_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Field, Screen, T } from '../../src/ui';
import { SpinFields } from '../../src/ui/SpinFields';

export default function SpinNew() {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<SpinDraft>(() => emptySpinDraft());
  const [touched, setTouched] = useState(false);
  const set = (patch: Partial<SpinDraft>) => { setTouched(true); setDraft((d) => ({ ...d, ...patch })); };
  const check = spinCreateBody(draft);
  const errors = touched ? check.errors : {};
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (body: SpinCampaignBody) => marketingApi.createSpinCampaign(body),
    onSuccess: (c) => router.replace({ pathname: '/marketing/spin-campaign', params: { id: c._id } }),
    onSettled: () => qc.invalidateQueries({ queryKey: SPIN_KEY }),
  });
  return (
    <Screen>
      <Stack.Screen options={{ title: 'New spin campaign' }} />
      <Card style={{ gap: spacing.md }}>
        <Field
          label="Slug (web name, unique) *" placeholder="diwali-2026" value={draft.slug} onChangeText={(slug) => set({ slug })}
          autoCapitalize="none" autoCorrect={false} maxLength={80} error={errors.slug}
        />
        <SpinFields draft={draft} set={set} errors={errors} />
        <Field
          label="Google review link (optional)" placeholder="https://search.google.com/local/writereview?placeid=…" value={draft.reviewCtaUrl}
          onChangeText={(reviewCtaUrl) => set({ reviewCtaUrl })} autoCapitalize="none" autoCorrect={false} keyboardType="url" error={errors.reviewCtaUrl}
        />
        <T kind="caption">
          Shown after the prize is already won, and skippable. It never changes what someone wins — Google prohibits rewarding reviews.
        </T>
      </Card>
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {touched && !check.body ? <T kind="small" style={{ color: colors.bad }}>Fix the marked fields to save.</T> : null}
      <Button
        label="Create as draft"
        variant="primary"
        disabled={!check.body}
        loading={save.isPending}
        onPress={() => { if (check.body && !save.isPending) save.mutate(check.body); }}
      />
      <T kind="caption">A draft does nothing on the website. Add the prizes, then publish it from the campaign.</T>
    </Screen>
  );
}
