/**
 * New coupon / edit a coupon (RV web: /team/marketing/coupons/create and
 * /edit/[id] — components/admin/CouponForm). The marketing team and the admin.
 *   GET  /coupons/:id            the saved coupon (edit)
 *   POST /coupons                the whole form
 *   PUT  /coupons/:id            the whole form
 * The body is RV web's own (lib/marketingForms couponBody); RV web sends no
 * version field, so neither does the phone. A coupon is money off at checkout:
 * the save asks first, in words, and nothing shows as saved until the server
 * answered. The discount itself is always worked out by the server at checkout.
 * "Only on parts for these vehicles" is picked here as on RV web; a limit to
 * categories, brands or products is sent back exactly as saved, never dropped.
 * Editing reads the coupon again first: if someone changed it, nothing is sent.
 */
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi } from '../../src/api';
import { VehiclePicker } from '../../src/catalogue/VehiclePicker';
import { NOTHING_CHANGED, StaleError } from '../../src/lib/catalogueForms';
import { couponBody, couponChanges, couponDraftOf, couponMoved, couponScope, couponSummary, EMPTY_COUPON, scopeCount, type CouponBody, type CouponDraft } from '../../src/lib/marketingForms';
import { COUPONS_KEY, couponKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { WhenField } from '../../src/ui/WhenField';
import { useBase } from '../../src/ui/useBase';

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
      <T kind="body" style={{ flex: 1 }}>{label}</T>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.green }} accessibilityLabel={label} />
    </View>
  );
}

export default function CouponEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const qc = useQueryClient();
  const one = useQuery({ queryKey: couponKey(id ?? 'new'), queryFn: () => marketingApi.coupon(id as string), enabled: !!id });
  const [typed, setTyped] = useState<CouponDraft | null>(null);
  const saved = useBase(id ? one.data ?? null : null, typed !== null);
  const draft = typed ?? (saved ? couponDraftOf(saved) : EMPTY_COUPON);
  const set = (patch: Partial<CouponDraft>) => setTyped({ ...draft, ...patch });
  const check = couponBody(draft, saved);
  const errors = typed ? check.errors : {};
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async (body: CouponBody) => {
      if (!id || !saved) return marketingApi.createCoupon(body);
      if (couponMoved(saved, await marketingApi.coupon(id))) throw new StaleError();
      return marketingApi.updateCoupon(id, body);
    },
    onSuccess: () => router.back(),
    // Never optimistic: whatever the server said, the list and this coupon are read again.
    onSettled: () => qc.invalidateQueries({ queryKey: COUPONS_KEY }),
  });
  const ready = !id || !!saved;
  // Limits set elsewhere (RV web's CouponForm keeps them the same way).
  const limited = scopeCount({ ...couponScope(saved), vehicles: [] }) > 0;
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const changes = check.body && saved ? couponChanges(check.body, saved, (v) => names.get(v) ?? 'a vehicle') : [];

  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit coupon' : 'New coupon' }} />
      {id && one.isPending ? <DetailSkeleton /> : null}
      {id && one.error && !saved ? <ErrorState message={errorMessage(one.error)} onRetry={() => void one.refetch()} /> : null}
      {ready ? (
        <>
          <Card style={{ gap: spacing.md }}>
            <Field label="Code *" value={draft.code} onChangeText={(code) => set({ code })} autoCapitalize="characters" autoCorrect={false} maxLength={40} error={errors.code} />
            <View style={{ gap: 4 }}>
              <T kind="small">Who can see it</T>
              <Segmented
                value={draft.visibility}
                onChange={(visibility) => set({ visibility })}
                options={[{ value: 'hidden', label: 'Hidden (code only)' }, { value: 'public', label: 'Shown at checkout' }]}
              />
            </View>
            <Field label="Description" value={draft.description} onChangeText={(description) => set({ description })} />
          </Card>

          <Section title="What it gives">
            <Card style={{ gap: spacing.md }}>
              <Segmented
                value={draft.type}
                onChange={(type) => set({ type })}
                options={[{ value: 'percentage', label: 'Percentage' }, { value: 'fixed', label: 'Fixed amount' }, { value: 'free_shipping', label: 'Free shipping' }]}
              />
              {draft.type !== 'free_shipping' ? (
                <Field label={draft.type === 'percentage' ? 'Percent (%)' : 'Amount (₹)'} value={draft.value} onChangeText={(value) => set({ value })} keyboardType="decimal-pad" error={errors.value} />
              ) : null}
              {draft.type === 'percentage' ? (
                <Field label="Max discount (₹)" placeholder="No cap" value={draft.maxDiscountAmount} onChangeText={(maxDiscountAmount) => set({ maxDiscountAmount })} keyboardType="decimal-pad" error={errors.maxDiscountAmount} />
              ) : null}
            </Card>
          </Section>

          <Section title="Conditions — valid when…">
            <Card style={{ gap: spacing.md }}>
              <Field label="Min cart value (₹)" placeholder="e.g. 50000" value={draft.minCartValue} onChangeText={(minCartValue) => set({ minCartValue })} keyboardType="decimal-pad" error={errors.minCartValue} />
              <Field label="Max cart value (₹)" placeholder="No upper bound" value={draft.maxCartValue} onChangeText={(maxCartValue) => set({ maxCartValue })} keyboardType="decimal-pad" error={errors.maxCartValue} />
              <WhenField label="Starts at" value={draft.starts} onChange={(starts) => set({ starts })} hint="Leave empty to start straight away." error={errors.starts} />
              <WhenField label="Expires at" value={draft.expires} onChange={(expires) => set({ expires })} defaultTime="23:59" hint="Leave empty for no end date." error={errors.expires} />
              <Toggle label="First order only (the customer must be logged in)" value={draft.firstOrderOnly} onChange={(firstOrderOnly) => set({ firstOrderOnly })} />
            </Card>
          </Section>

          <Section title="Limits">
            <Card style={{ gap: spacing.md }}>
              <Field label="Total usage limit" placeholder="Unlimited" value={draft.usageLimit} onChangeText={(usageLimit) => set({ usageLimit })} keyboardType="number-pad" error={errors.usageLimit} />
              <Field label="Per-user limit" placeholder="Unlimited (requires login)" value={draft.usageLimitPerUser} onChangeText={(usageLimitPerUser) => set({ usageLimitPerUser })} keyboardType="number-pad" error={errors.usageLimitPerUser} />
              <Toggle label="Active" value={draft.isActive} onChange={(isActive) => set({ isActive })} />
            </Card>
          </Section>

          <Section title="Only on parts for these vehicles">
            <Card style={{ gap: spacing.sm }}>
              <T kind="caption">Leave empty for no vehicle limit. When set, only parts tagged for a ticked vehicle get the discount, and the min cart value counts those parts only.</T>
              <VehiclePicker selected={draft.vehicles} onNames={setNames} onChange={(vehicles) => set({ vehicles })} />
              {limited ? <T kind="caption">This coupon is also limited to certain categories, brands or products (set elsewhere). That limit is kept.</T> : null}
            </Card>
          </Section>

          {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
          {save.error instanceof StaleError ? <Button label="Reload the coupon" icon="refresh-outline" onPress={() => { save.reset(); setTyped(null); void one.refetch(); }} /> : null}
          {typed && !check.body ? <T kind="small" style={{ color: colors.bad }}>Fix the marked fields to save.</T> : null}
          <ConfirmButton
            label={id ? 'Save changes' : 'Create coupon'}
            question={check.body ? `${id ? `Change ${changes.join(', ')}. ` : ''}${couponSummary(check.body)} The server works out the discount at checkout.` : ''}
            confirmLabel={id ? 'Yes, save' : 'Yes, create'}
            disabled={!check.body || (!!id && !changes.length)}
            loading={save.isPending}
            onConfirm={() => { if (check.body) save.mutate(check.body); }}
          />
          {id && check.body && !changes.length ? <T kind="caption" style={{ textAlign: 'center' }}>{NOTHING_CHANGED}</T> : null}
        </>
      ) : null}
    </Screen>
  );
}
