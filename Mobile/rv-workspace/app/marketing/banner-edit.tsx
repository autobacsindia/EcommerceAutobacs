/**
 * New promo banner / edit one (RV web: /team/marketing/promo-banners — the form
 * on that page). The marketing team and the admin.
 *   GET  /promo-banners/admin?before=      the saved banner is read from the list (RV web edits its list row too)
 *   POST /uploads/signature { folder: 'promos', files: [{ contentType }] }   a signed target for one picture
 *   POST /promo-banners/admin              the whole form
 *   PUT  /promo-banners/admin/:id          the whole form
 * The body is RV web's toPayload (lib/marketingForms bannerBody); RV web sends
 * no version field, so neither does the phone. The artwork goes straight to
 * storage (src/files/imageUpload) and only its reference is saved. The banner
 * is the strip across the top of the live website: the save asks first, and
 * which banner is showing is always the server's verdict, read again afterwards.
 * Pictures chosen on the phone are sent 1280 px wide (the shared picker) — right
 * for the Mobile artwork, soft for Desktop (3840 px), and the screen says so.
 */
import { useState } from 'react';
import { Image, Switch, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage, marketingApi, type PromoBanner } from '../../src/api';
import { uploadPublicImage } from '../../src/files/imageUpload';
import { choosePhotos, PICK_FAILED } from '../../src/files/pick';
import {
  BANNER_SLOT_SPECS, BANNER_SLOTS, bannerBody, bannerDraftOf, bannerUndersized, EMPTY_BANNER, type BannerBody, type BannerDraft, type BannerSlot,
} from '../../src/lib/marketingForms';
import { BANNERS_KEY, bannerKey } from '../../src/work/keys';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { WhenField } from '../../src/ui/WhenField';

/** The list is the only read the server offers; look through a few pages for this banner. */
async function findBanner(id: string): Promise<PromoBanner> {
  let before: string | null = null;
  for (let i = 0; i < 5; i += 1) {
    const page = await marketingApi.banners(before);
    const hit = page.banners.find((b) => b._id === id);
    if (hit) return hit;
    if (!page.nextCursor) break;
    before = page.nextCursor;
  }
  throw new ApiError('This banner was not found. It may have been removed.', 404);
}

export default function BannerEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const qc = useQueryClient();
  const one = useQuery({ queryKey: bannerKey(id ?? 'new'), queryFn: () => findBanner(id as string), enabled: !!id });
  const saved = id ? one.data ?? null : null;
  const [typed, setTyped] = useState<BannerDraft | null>(null);
  const draft = typed ?? (saved ? bannerDraftOf(saved) : EMPTY_BANNER);
  const set = (patch: Partial<BannerDraft>) => setTyped({ ...draft, ...patch });
  const check = bannerBody(draft, saved);
  const errors = typed ? check.errors : {};
  const [uploading, setUploading] = useState<BannerSlot | null>(null);
  const [uploadError, setUploadError] = useState('');

  const pickFor = async (slot: BannerSlot) => {
    if (uploading) return;
    setUploadError('');
    let files;
    try { files = await choosePhotos(1); } catch { setUploadError(PICK_FAILED); return; }
    if (!files[0]) return;
    setUploading(slot);
    try {
      const up = await uploadPublicImage(files[0], (contentType) => marketingApi.bannerUploadTarget(contentType));
      setTyped((now) => {
        const base = now ?? draft;
        return { ...base, images: { ...base.images, [slot]: up } };
      });
    } catch (e) {
      setUploadError(errorMessage(e));
    } finally {
      setUploading(null);
    }
  };
  const clearSlot = (slot: BannerSlot) => set({ images: { ...draft.images, [slot]: { url: '', publicId: null, width: null, height: null } } });

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (body: BannerBody) => (id ? marketingApi.updateBanner(id, body) : marketingApi.createBanner(body)),
    onSuccess: () => router.back(),
    onSettled: () => qc.invalidateQueries({ queryKey: BANNERS_KEY }),
  });
  const ready = !id || !!saved;
  const name = draft.title.trim() || 'this banner';

  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit banner' : 'New banner' }} />
      {id && one.isPending ? <DetailSkeleton /> : null}
      {id && one.error && !saved ? <ErrorState message={errorMessage(one.error)} onRetry={() => void one.refetch()} /> : null}
      {ready ? (
        <>
          <Card style={{ gap: spacing.md }}>
            <Field label="Name (internal) *" placeholder="Onam 2026" value={draft.title} onChangeText={(title) => set({ title })} maxLength={120} error={errors.title} />
            <T kind="caption">Only you see this — it never appears on the website.</T>
            <Field label="Alt text *" placeholder="Onam offer is live — shop now" value={draft.alt} onChangeText={(alt) => set({ alt })} maxLength={200} error={errors.alt} />
            <T kind="caption">Read aloud by screen readers and shown if the picture fails to load.</T>
          </Card>

          <Section title="Artwork">
            <Card style={{ gap: spacing.md }}>
              <T kind="small">
                One picture is enough: it fills the screen width and is never cropped. A picture chosen on this phone is sent 1280 px wide — right for
                the Mobile artwork. Desktop artwork should be 3840 × 256 px; upload that on RV web, or it will look soft on computers.
              </T>
              {BANNER_SLOTS.map((slot) => {
                const spec = BANNER_SLOT_SPECS[slot];
                const img = draft.images[slot];
                return (
                  <View key={slot} style={{ gap: spacing.sm, borderTopWidth: slot === 'desktop' ? 0 : 1, borderTopColor: colors.line, paddingTop: slot === 'desktop' ? 0 : spacing.md }}>
                    <T kind="bodyBold">{spec.label}{slot === 'desktop' ? ' *' : ' (optional)'}</T>
                    <T kind="caption">Shows on {spec.shows}. Give your designer {spec.width} × {spec.height} px ({spec.ratio}:1).{slot === 'desktop' ? '' : ' Empty = the Desktop picture is used.'}</T>
                    {img.url ? (
                      <Image
                        source={{ uri: img.url }}
                        style={{ width: '100%', aspectRatio: img.width && img.height ? img.width / img.height : spec.ratio, borderRadius: radius.sm, backgroundColor: colors.ink }}
                        resizeMode="contain"
                        accessibilityLabel={`${spec.label} artwork`}
                      />
                    ) : null}
                    {img.url && bannerUndersized(slot, img) ? (
                      <T kind="small" style={{ color: colors.warn }}>
                        This picture is {img.width} px wide; {spec.label} wants {spec.width} px. It will look soft on {spec.shows}.
                      </T>
                    ) : null}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                      <Button label={img.url ? 'Replace picture' : 'Choose picture'} icon="images-outline" loading={uploading === slot} disabled={uploading !== null || save.isPending} onPress={() => void pickFor(slot)} />
                      {img.url ? <Button label="Remove" disabled={uploading !== null || save.isPending} onPress={() => clearSlot(slot)} /> : null}
                    </View>
                  </View>
                );
              })}
              {uploadError ? <T kind="small" style={{ color: colors.bad }}>{uploadError}</T> : null}
              {errors.image ? <T kind="small" style={{ color: colors.bad }}>{errors.image}</T> : null}
            </Card>
          </Section>

          <Section title="Where and when">
            <Card style={{ gap: spacing.md }}>
              <Field label="Clicking it goes to" placeholder="/offers" value={draft.linkPath} onChangeText={(linkPath) => set({ linkPath })} autoCapitalize="none" autoCorrect={false} error={errors.linkPath} />
              <T kind="caption">A path on our website, starting with “/”. Defaults to /offers.</T>
              <Field label="Priority" value={draft.priority} onChangeText={(priority) => set({ priority })} keyboardType="numbers-and-punctuation" error={errors.priority} />
              <T kind="caption">Higher wins if two banners are live at once.</T>
              <WhenField label="Starts (optional)" value={draft.starts} onChange={(starts) => set({ starts })} error={errors.starts} />
              <WhenField label="Ends (optional)" value={draft.ends} onChange={(ends) => set({ ends })} defaultTime="23:59" error={errors.ends} />
              <T kind="caption">Leave the dates empty to run until you switch it off. A banner is never deleted when it ends.</T>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
                <T kind="body" style={{ flex: 1 }}>Active</T>
                <Switch value={draft.isActive} onValueChange={(isActive) => set({ isActive })} trackColor={{ true: colors.green }} accessibilityLabel="Active" />
              </View>
            </Card>
          </Section>

          {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
          {typed && !check.body ? <T kind="small" style={{ color: colors.bad }}>Fix the marked fields to save.</T> : null}
          <ConfirmButton
            label={id ? 'Save changes' : 'Create banner'}
            question={draft.isActive
              ? `Save “${name}” switched ON? Inside its dates it can show across the top of the live website for every visitor (the highest priority wins).`
              : `Save “${name}” switched OFF? It will not show on the website until it is switched on.`}
            confirmLabel={id ? 'Yes, save' : 'Yes, create'}
            disabled={!check.body || uploading !== null}
            loading={save.isPending}
            onConfirm={() => { if (check.body) save.mutate(check.body); }}
          />
        </>
      ) : null}
    </Screen>
  );
}
