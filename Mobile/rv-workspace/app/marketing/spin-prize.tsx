/**
 * Add or edit a spin prize (RV web: the prize form on /team/marketing/spin/[id]).
 * The marketing team and the admin.
 *   GET  /spin/admin/campaigns/:id/prizes        the saved prize (edit)
 *   POST /spin/admin/campaigns/:id/prizes        add
 *   PUT  /spin/admin/prizes/:prizeId             edit (stock included — raising it restocks)
 *   POST /uploads/signature { folder: 'spin' }   where the wheel picture goes
 * Same bodies as RV web (lib/marketingOffers prizeBody): the type and the
 * "guaranteed" flag are fixed once saved, the guaranteed prize never sends
 * stock, rupees typed → paise sent. A coupon prize mints one single-use code per
 * winner on the server; the phone never works out a discount.
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type PrizeKind, type SpinPrizeBody } from '../../src/api';
import { uploadPublicImage } from '../../src/files/imageUpload';
import { choosePhotos, PICK_FAILED } from '../../src/files/pick';
import { emptyPrize, PRIZE_KIND, prizeBody, prizeDraftOf, type PrizeDraft } from '../../src/lib/marketingOffers';
import { SPIN_KEY, spinKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';

export default function SpinPrizeScreen() {
  const { campaignId, prizeId, floor } = useLocalSearchParams<{ campaignId: string; prizeId?: string; floor?: string }>();
  const qc = useQueryClient();
  const prizesQ = useQuery({ queryKey: [...spinKey(campaignId), 'prizes'], queryFn: () => marketingApi.spinPrizes(campaignId), enabled: !!campaignId && !!prizeId });
  const saved = prizeId ? prizesQ.data?.find((p) => p._id === prizeId) ?? null : null;
  const [typed, setTyped] = useState<PrizeDraft | null>(null);
  const draft = typed ?? (saved ? prizeDraftOf(saved) : emptyPrize(floor === '1'));
  const set = (patch: Partial<PrizeDraft>) => setTyped((now) => ({ ...(now ?? draft), ...patch }));
  const check = prizeBody(draft, saved);
  const errors = typed ? check.errors : {};
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (body: SpinPrizeBody) => (saved ? marketingApi.updateSpinPrize(saved._id, body) : marketingApi.createSpinPrize(campaignId, body)),
    onSuccess: () => router.back(),
    onSettled: () => qc.invalidateQueries({ queryKey: SPIN_KEY }),
  });

  const pickImage = async () => {
    if (uploading) return;
    setUploadError('');
    let files;
    try { files = await choosePhotos(1); } catch { setUploadError(PICK_FAILED); return; }
    if (!files[0]) return;
    setUploading(true);
    try {
      const up = await uploadPublicImage(files[0], (contentType) => marketingApi.prizeUploadTarget(contentType));
      set({ imageUrl: up.url });
    } catch (e) {
      setUploadError(errorMessage(e));
    } finally {
      setUploading(false);
    }
  };

  if (prizeId && !saved) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Prize' }} />
        {prizesQ.isPending ? <DetailSkeleton /> : null}
        {prizesQ.error ? <ErrorState message={errorMessage(prizesQ.error)} onRetry={() => void prizesQ.refetch()} /> : null}
        {prizesQ.data ? <ErrorState message="This prize is not there any more." /> : null}
      </Screen>
    );
  }

  const coupon = draft.kind === 'coupon';
  const summary = check.body
    ? `${saved ? 'Save' : 'Add'} “${check.body.name}”${draft.isFloorPrize ? ' as the guaranteed prize' : ''}? ${saved ? 'Coupons already sent to past winners keep the value they were issued with — this only changes what future winners get.' : 'If the campaign is live, the next spin can award it.'}`
    : '';

  return (
    <Screen>
      <Stack.Screen options={{ title: saved ? `Edit ${saved.name}` : draft.isFloorPrize ? 'Guaranteed prize' : 'New prize' }} />
      <Card style={{ gap: spacing.md }}>
        <Field label="Prize name *" placeholder="Microfibre Cloth" value={draft.name} onChangeText={(name) => set({ name })} maxLength={120} error={errors.name} />
        <Field label="Short label (fits on the dial, ≤24)" placeholder="Cloth" value={draft.shortLabel} onChangeText={(shortLabel) => set({ shortLabel })} maxLength={24} error={errors.shortLabel} />
        <View style={{ gap: 4 }}>
          <T kind="small">Type{saved ? ' (fixed once saved)' : ''}</T>
          <Segmented
            value={draft.kind}
            onChange={(kind: PrizeKind) => set({ kind })}
            options={(Object.keys(PRIZE_KIND) as PrizeKind[]).map((k) => ({ value: k, label: k === 'goodie' ? 'Goodie' : k === 'coupon' ? 'Coupon' : 'Karma', disabled: !!saved }))}
          />
          <T kind="caption">{PRIZE_KIND[draft.kind]}</T>
        </View>
        {draft.kind === 'goodie' ? (
          <Field label="SKU (what the packer looks for)" placeholder="GOODIE-MF" value={draft.sku} onChangeText={(sku) => set({ sku })} autoCapitalize="characters" maxLength={60} />
        ) : null}
      </Card>

      <Section title="Picture on the wheel (optional)">
        <Card style={{ gap: spacing.sm }}>
          {draft.imageUrl ? <Image source={{ uri: draft.imageUrl }} style={{ width: 72, height: 72, borderRadius: 36 }} accessibilityLabel="Prize picture" /> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label={draft.imageUrl ? 'Change picture' : 'Choose picture'} icon="image-outline" loading={uploading} onPress={() => void pickImage()} style={{ flex: 1 }} />
            {draft.imageUrl ? <Button label="Remove" variant="danger" disabled={uploading} onPress={() => set({ imageUrl: null })} /> : null}
          </View>
          {uploadError ? <T kind="small" style={{ color: colors.bad }}>{uploadError}</T> : null}
          <T kind="caption">Square pictures work best — it is cropped to a circle on the dial. Without a picture the slice shows its label.</T>
        </Card>
      </Section>

      {coupon ? (
        <Section title="The coupon">
          <Card style={{ gap: spacing.md }}>
            <Segmented
              value={draft.couponType}
              onChange={(couponType) => set({ couponType })}
              options={[{ value: 'fixed', label: '₹ off' }, { value: 'percentage', label: '% off' }, { value: 'free_shipping', label: 'Free shipping' }]}
            />
            {draft.couponType !== 'free_shipping' ? (
              <Field label={`How much off? (${draft.couponType === 'percentage' ? '%' : '₹'})`} value={draft.couponValue} onChangeText={(couponValue) => set({ couponValue })} keyboardType="decimal-pad" error={errors.couponValue} />
            ) : null}
            <Field label="Minimum next-order value (₹)" value={draft.couponMinCartValue} onChangeText={(couponMinCartValue) => set({ couponMinCartValue })} keyboardType="decimal-pad" error={errors.couponMinCartValue} />
            <Field label="Valid for (days)" value={draft.couponValidDays} onChangeText={(couponValidDays) => set({ couponValidDays })} keyboardType="number-pad" error={errors.couponValidDays} />
            <T kind="caption">Each winner gets their own single-use code, made by the server and shown on screen plus emailed — never one shared code.</T>
          </Card>
        </Section>
      ) : null}
      {draft.kind === 'karma' ? (
        <Card><Field label="Karma points" value={draft.karmaPoints} onChangeText={(karmaPoints) => set({ karmaPoints })} keyboardType="number-pad" error={errors.karmaPoints} /></Card>
      ) : null}

      <Section title="Stock and limits">
        <Card style={{ gap: spacing.md }}>
          {!draft.isFloorPrize ? (
            <>
              <Field
                label={saved ? 'How many do you have in total?' : 'How many do you have?'} placeholder="e.g. 50" value={draft.stockTotal}
                onChangeText={(stockTotal) => set({ stockTotal })} keyboardType="number-pad" error={errors.stockTotal}
              />
              {saved ? (
                <T kind="caption">
                  {saved.stockRemaining ?? 0} left · {saved.stockAwarded} already given. Raising this total adds the difference to what is left — it never resets the count already awarded.
                </T>
              ) : <T kind="caption">This also sets the odds — rarer items are won less often, automatically.</T>}
              {saved && saved.stockTotal == null ? <T kind="small" style={{ color: colors.warn }}>This goodie has no stock limit, so the wheel can award it forever. Enter how many you have.</T> : null}
            </>
          ) : <T kind="small">The guaranteed prize is unlimited — everyone who misses a goodie gets it.</T>}
          <Field label="Minimum order value (₹)" value={draft.minOrderRupees} onChangeText={(minOrderRupees) => set({ minOrderRupees })} keyboardType="decimal-pad" error={errors.minOrderRupees} />
          <T kind="caption">Stops a small order winning an expensive item. 0 = anyone can win it.</T>
          <Field label="Max wins per day (optional)" placeholder="No limit" value={draft.maxWinsPerDay} onChangeText={(maxWinsPerDay) => set({ maxWinsPerDay })} keyboardType="number-pad" error={errors.maxWinsPerDay} />
          <T kind="caption">Paces expensive items so they last the whole campaign instead of going on day one.</T>
        </Card>
      </Section>

      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {typed && !check.body ? <T kind="small" style={{ color: colors.bad }}>Fix the marked fields to save.</T> : null}
      <ConfirmButton
        label={saved ? 'Save changes' : 'Add prize'}
        question={summary}
        confirmLabel={saved ? 'Yes, save' : 'Yes, add'}
        disabled={!check.body || uploading || (!!saved && !typed)}
        loading={save.isPending}
        onConfirm={() => { if (check.body) save.mutate(check.body); }}
      />
    </Screen>
  );
}
