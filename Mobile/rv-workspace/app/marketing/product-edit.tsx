/**
 * Edit a product (RV web: /team/marketing/products/edit/[id] → admin/products/edit/[id]).
 * The marketing team and the admin (server: adminOrMarketing).
 *   GET  /products/:id/admin-fetch                              the saved product (drafts too)
 *   GET  /brands?make=false&active=true&limit=500 · /categories/admin/all?counts=false · /vehicles/admin/list   the pick-lists
 *   POST /uploads/signature { folder: 'products', subId: id }  one signed target per new picture, at save time
 *   PUT  /products/:id   JSON with ONLY the fields that changed (lib/catalogueForms productBody)
 *
 * Money: price and MRP go exactly as typed; the server is the pricing
 * authority (it re-derives the price range, runs offers and checkout). Stock
 * is the coarse in / low / out / backorder status. A product with models keeps
 * its prices and stock per model, on RV web. The endpoint has no version
 * guard, so just before saving the product is read again: if someone changed
 * one of the fields being saved, nothing is sent and the screen says so.
 * Caches are purged by the server inside the save; the phone purges nothing.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { GalleryEditor, PickList, SeoFields, Toggle, WebOnly, type Option } from '../../src/catalogue/parts';
import { uploadPublicImage } from '../../src/files/imageUpload';
import {
  changedSince, fieldErrorsOf, hasModels, idOf, NOTHING_CHANGED, plainText, productBody, productDraftOf, productSummary, productValue, resolveGallery,
  saleRunning, saveErrorText, seoEdited, StaleError, STOCK_OPTIONS, type ProductDraft,
} from '../../src/lib/catalogueForms';
import { loaded } from '../../src/lib/queryState';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';

const PICKER_STALE = 5 * 60_000;

export default function ProductEdit() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const one = useQuery({ queryKey: CATALOGUE_KEYS.product(id), queryFn: () => catalogueApi.product(id) });
  const brands = useQuery({ queryKey: [...CATALOGUE_KEYS.pickers, 'brands'], queryFn: () => catalogueApi.brandOptions(), staleTime: PICKER_STALE });
  const cats = useQuery({ queryKey: [...CATALOGUE_KEYS.pickers, 'categories'], queryFn: () => catalogueApi.categories(false), staleTime: PICKER_STALE });
  const cars = useQuery({ queryKey: [...CATALOGUE_KEYS.pickers, 'vehicles'], queryFn: () => catalogueApi.vehicleOptions(), staleTime: PICKER_STALE });
  const state = loaded(one);
  const saved = state.kind === 'ready' ? state.data : null;
  const [typed, setTyped] = useState<ProductDraft | null>(null);
  const draft = typed ?? (saved ? productDraftOf(saved) : null);
  const set = (patch: Partial<ProductDraft>) => { if (draft) setTyped({ ...draft, ...patch }); };
  const check = draft && saved ? productBody(draft, saved) : null;
  const errors = typed && check ? check.errors : {};

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async (d: ProductDraft) => {
      if (!saved) throw new Error('The product has not loaded yet.');
      const first = productBody(d, saved);
      if (!first.body) throw new Error(NOTHING_CHANGED);
      // No version guard on this endpoint: refuse to save over someone else's change to the same fields.
      const fresh = await catalogueApi.product(id);
      if (changedSince(saved, fresh, first.changed, productValue).length) throw new StaleError();
      // New pictures upload now (not when chosen), so an abandoned edit leaves nothing in storage.
      const uploaded = new Map<string, { url: string; publicId: string }>();
      for (const item of d.gallery) {
        if (!item.file) continue;
        const up = await uploadPublicImage(item.file, (ct) => catalogueApi.productImageTarget(id, ct));
        uploaded.set(item.key, { url: up.url, publicId: up.publicId });
      }
      const final = productBody(resolveGallery(d, uploaded), saved);
      if (!final.body) throw new Error(Object.values(final.errors)[0] ?? NOTHING_CHANGED);
      await catalogueApi.saveProduct(id, final.body);
    },
    onSuccess: () => router.back(),
    // Never optimistic: the list and this product are read again whatever happened.
    onSettled: () => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.products }),
  });
  const serverErrors = fieldErrorsOf(save.error);
  const stale = save.error instanceof StaleError;
  const reload = () => { save.reset(); setTyped(null); void one.refetch(); };

  // Plain values: the React Compiler memoizes these.
  const brandOptions: Option[] = (brands.data ?? []).map((b) => ({ id: b.name, label: b.name }));
  const savedBrand = saved?.brand?.trim() ?? '';
  if (savedBrand && !brandOptions.some((o) => o.id === savedBrand)) brandOptions.unshift({ id: savedBrand, label: savedBrand, hint: 'Not in the active brand list — kept as it is' });
  const catNames = new Map((cats.data ?? []).map((c) => [c._id, c.name]));
  const categoryOptions: Option[] = (cats.data ?? []).map((c) => {
    const parent = idOf(c.parent ?? null);
    return { id: c._id, label: c.name, hint: [parent ? `in ${catNames.get(parent) ?? 'a hub'}` : 'Hub', c.isActive === false ? 'switched off' : ''].filter(Boolean).join(' · ') };
  });
  const vehicleOptions: Option[] = (cars.data?.vehicles ?? []).map((v) => ({ id: v._id, label: `${v.make} ${v.model}`, hint: v.isActive === false ? 'switched off' : undefined }));

  if (state.kind === 'loading') return <Screen><Stack.Screen options={{ title: 'Product' }} /><DetailSkeleton /></Screen>;
  if (state.kind === 'failed' || !saved || !draft) {
    return <Screen><Stack.Screen options={{ title: 'Product' }} /><ErrorState message={errorMessage(state.kind === 'failed' ? state.error : null)} onRetry={() => void one.refetch()} /></Screen>;
  }
  const models = hasModels(saved);
  const busy = save.isPending;
  const description = plainText(saved.description);

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Edit product' }} />
      {one.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(one.error)} Showing what was loaded.</T> : null}
      <Card style={{ gap: spacing.md }}>
        <Field label="Name *" value={draft.name} onChangeText={(name) => set({ name })} maxLength={200} error={errors.name} editable={!busy} />
        <Field label={`Short description (${draft.shortDescription.length}/200)`} value={draft.shortDescription} onChangeText={(shortDescription) => set({ shortDescription })} maxLength={200} multiline error={errors.shortDescription} editable={!busy} />
        <Toggle label="Live on the website" hint={draft.isActive ? 'Customers can find and buy it.' : 'A draft: hidden from the website.'} value={draft.isActive} onChange={(isActive) => set({ isActive })} disabled={busy} />
        {saved.isActive !== false && !draft.isActive ? (
          <T kind="small" style={{ color: colors.warn }}>Switching it off hides it at once. Where its old link sends people is chosen on RV web.</T>
        ) : null}
      </Card>

      <Section title="Price and stock">
        {models ? (
          <T kind="small">This product has {saved.variantCount ?? saved.variants?.length ?? 'several'} models. Each model has its own price, MRP and stock — change them on RV web.</T>
        ) : (
          <View style={{ gap: spacing.md }}>
            <Field label="Price (₹) *" value={draft.price} onChangeText={(price) => set({ price })} keyboardType="decimal-pad" error={errors.price ?? serverErrors.price} editable={!busy} />
            <Field label="MRP (₹)" placeholder="The higher “was” price, if any" value={draft.originalPrice} onChangeText={(originalPrice) => set({ originalPrice })} keyboardType="decimal-pad" error={errors.originalPrice ?? serverErrors.originalPrice} editable={!busy} />
            {saleRunning(saved) ? (
              <T kind="caption">A sale countdown is running. Its end date is changed on RV web.</T>
            ) : null}
            <View style={{ gap: 4 }}>
              <T kind="small">Stock</T>
              <Segmented value={draft.stock} onChange={(stock) => set({ stock })} options={STOCK_OPTIONS.map((o) => ({ value: o.value, label: o.label.replace(' stock', '').replace('On ', '') }))} />
            </View>
            <T kind="caption">The website works out offers, totals and what the customer pays. Nothing here is a final price.</T>
          </View>
        )}
      </Section>

      <Section title="Pictures">
        <GalleryEditor items={draft.gallery} primaryKey={draft.primaryKey} onChange={(gallery, primaryKey) => set({ gallery, primaryKey })} disabled={busy} error={errors.gallery} />
      </Section>

      <Section title="Brand">
        {brands.error && !brands.data ? <ErrorState message={errorMessage(brands.error)} onRetry={() => void brands.refetch()} /> : (
          <PickList options={brandOptions} selected={draft.brand ? [draft.brand] : []} onChange={(v) => set({ brand: v[0] ?? '' })} single allowNone placeholder="Brand name" />
        )}
      </Section>

      <Section title="Categories *">
        {cats.error && !cats.data ? <ErrorState message={errorMessage(cats.error)} onRetry={() => void cats.refetch()} /> : (
          <PickList options={categoryOptions} selected={draft.categories} onChange={(categories) => set({ categories })} placeholder="Category name" error={errors.categories ?? serverErrors.categories} />
        )}
      </Section>

      <Section title="Fits these vehicles">
        {cars.error && !cars.data ? <ErrorState message={errorMessage(cars.error)} onRetry={() => void cars.refetch()} /> : (
          <PickList options={vehicleOptions} selected={draft.vehicles} onChange={(vehicles) => set({ vehicles })} placeholder="Make or model" />
        )}
        {cars.data?.truncated ? <T kind="caption">The vehicle list is cut at 500 — a vehicle missing here can be added on RV web.</T> : null}
        <T kind="caption">Model years for each vehicle are kept as saved; they are set on RV web.</T>
      </Section>

      <SeoFields value={draft.seo} onChange={(seo) => set({ seo })} edited={seoEdited(draft.seo, saved.seo)} error={errors.seo} defaults={{ title: saved.name, description: saved.shortDescription }} />

      <Section title="Description">
        <T kind="small" numberOfLines={8}>{description || 'No description yet.'}</T>
        <T kind="caption">The description has headings, lists and links from RV web’s editor, so it is shown here but changed on RV web.</T>
      </Section>

      <WebOnly>Models, sale countdown, offers, parcel size, features, specifications, tags, model years and the web address are changed on RV web. Saving here leaves them exactly as they are.</WebOnly>

      {stale ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T>
          <Button label="Reload the product" icon="refresh-outline" onPress={reload} />
        </Card>
      ) : save.error ? <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T> : null}
      {typed && check && !check.body && Object.keys(check.errors).length ? <T kind="small" style={{ color: colors.bad }}>Fix the marked fields to save.</T> : null}
      <ConfirmButton
        label="Save changes"
        question={check?.body ? `Save to the live website: ${productSummary(check.body, saved)}?` : ''}
        confirmLabel="Yes, save"
        disabled={!check?.body || busy}
        loading={busy}
        onConfirm={() => { save.mutate(draft); }}
      />
      {!check?.body && !Object.keys(errors).length ? <T kind="caption" style={{ textAlign: 'center' }}>{NOTHING_CHANGED}</T> : null}
    </Screen>
  );
}
