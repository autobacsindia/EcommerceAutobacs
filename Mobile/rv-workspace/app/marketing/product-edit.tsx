/**
 * Edit a product (RV web: /team/marketing/products/edit/[id] → admin/products/edit/[id]).
 * The marketing team and the admin (server: adminOrMarketing).
 *   GET  /products/:id/admin-fetch                              the saved product (drafts too)
 *   GET  /brands?make=false&active=true&limit=500 · /categories/admin/all?counts=false · /vehicles/admin/list   the pick-lists
 *   POST /uploads/signature { folder: 'products', subId: id }  one signed target per new picture, at save time
 *   GET|PUT /products/:id/redirect                              where a switched-off product's old link goes
 *   PUT  /products/:id   JSON with ONLY the fields that changed (lib/catalogueForms productBody)
 *
 * Money: prices, MRPs, sale and offer dates and the packing fee go exactly as
 * typed; the server is the pricing authority (it re-derives the price range,
 * runs offers and checkout). Stock is the coarse in / low / out / backorder
 * status. The question before saving says each money change from and to. The
 * endpoint has no version guard, so just before saving the product is read
 * again: if someone changed a field this save depends on, nothing is sent and
 * the screen says so (src/catalogue/saveProduct). Caches are purged by the
 * server inside the save; the phone purges nothing.
 */
import { useState } from 'react';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { useAccess } from '../../src/auth/session';
import { SeoFields, Toggle, WebOnly } from '../../src/catalogue/parts';
import { CatalogueSections, DescriptionSection, MoreSections, PriceSection } from '../../src/catalogue/ProductFields';
import { FestivalCard, OldLinkPicker, SeoReviewCard, SeoScoreCard } from '../../src/catalogue/ProductExtras';
import { TradePriceCard } from '../../src/catalogue/TradePrice';
import { saveWithOldLink } from '../../src/catalogue/saveProduct';
import { uploadPublicImage } from '../../src/files/imageUpload';
import {
  fieldErrorsOf, NOTHING_CHANGED, productBody, productDraftOf, productSummary, saveErrorText, seoEdited, StaleError, type ProductDraft,
} from '../../src/lib/catalogueForms';
import { loaded } from '../../src/lib/queryState';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton } from '../../src/ui/kit';
import { useBase } from '../../src/ui/useBase';

export default function ProductEdit() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const { adminDesk } = useAccess();
  const one = useQuery({ queryKey: CATALOGUE_KEYS.product(id), queryFn: () => catalogueApi.product(id) });
  const state = loaded(one);
  const live = state.kind === 'ready' ? state.data : null;
  const [typed, setTyped] = useState<ProductDraft | null>(null);
  const saved = useBase(live, typed !== null);
  const draft = typed ?? (saved ? productDraftOf(saved) : null);
  const set = (patch: Partial<ProductDraft>) => { if (draft) setTyped({ ...draft, ...patch }); };
  // Where the old link goes while the product is off: read when it matters, saved with the product.
  const off = draft?.isActive === false;
  const link = useQuery({ queryKey: CATALOGUE_KEYS.productRedirect(id), queryFn: () => catalogueApi.productRedirect(id), enabled: off });
  const [newLink, setNewLink] = useState<string | null | undefined>(undefined);
  const linkChange = off && newLink !== undefined && newLink !== (link.data ?? null) ? newLink : undefined;
  const check = draft && saved ? productBody(draft, saved) : null;
  const errors = typed && check ? check.errors : {};

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async (d: ProductDraft) => {
      if (!saved) throw new Error('The product has not loaded yet.');
      await saveWithOldLink(catalogueApi, id, d, saved, uploadPublicImage, linkChange, () => { setTyped(null); });
    },
    onSuccess: () => router.back(),
    // Never optimistic: the list and this product are read again whatever happened.
    onSettled: () => Promise.all([CATALOGUE_KEYS.products, CATALOGUE_KEYS.brands, CATALOGUE_KEYS.categories, CATALOGUE_KEYS.vehicles].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  const serverErrors = fieldErrorsOf(save.error);
  const stale = save.error instanceof StaleError;
  const reload = () => { save.reset(); setTyped(null); setNewLink(undefined); void one.refetch(); };

  if (state.kind === 'loading') return <Screen><Stack.Screen options={{ title: 'Product' }} /><DetailSkeleton /></Screen>;
  if (state.kind === 'failed' || !saved || !draft) {
    return <Screen><Stack.Screen options={{ title: 'Product' }} /><ErrorState message={errorMessage(state.kind === 'failed' ? state.error : null)} onRetry={() => void one.refetch()} /></Screen>;
  }
  const busy = save.isPending;
  const ready = !!check?.body || (linkChange !== undefined && !Object.keys(errors).length);
  const fields = { draft, set, errors, serverErrors, saved, busy };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Edit product' }} />
      {one.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(one.error)} Showing what was loaded.</T> : null}
      <Card style={{ gap: spacing.md }}>
        <Field label="Name *" value={draft.name} onChangeText={(name) => set({ name })} maxLength={200} error={errors.name} editable={!busy} />
        <Field label={`Short description (${draft.shortDescription.length}/200)`} value={draft.shortDescription} onChangeText={(shortDescription) => set({ shortDescription })} maxLength={200} multiline error={errors.shortDescription} editable={!busy} />
        <Toggle label="Live on the website" hint={draft.isActive ? 'Customers can find and buy it.' : 'A draft: hidden from the website.'} value={draft.isActive} onChange={(isActive) => set({ isActive })} disabled={busy} />
        {saved.isActive !== false && off ? <T kind="small" style={{ color: colors.warn }}>Switching it off hides it at once.</T> : null}
        {off && link.isSuccess ? <OldLinkPicker value={newLink === undefined ? link.data : newLink} onChange={setNewLink} excludeSlug={saved.slug} disabled={busy} /> : null}
        {off && link.error ? <T kind="small" style={{ color: colors.bad }}>Could not read where its old link goes: {errorMessage(link.error)}</T> : null}
      </Card>

      <PriceSection {...fields} />
      <CatalogueSections {...fields} />
      <MoreSections {...fields} />

      <SeoFields value={draft.seo} onChange={(seo) => set({ seo })} edited={seoEdited(draft.seo, saved.seo)} error={errors.seo} defaults={{ title: saved.name, description: saved.shortDescription }} />

      <DescriptionSection {...fields} />

      <WebOnly>Removing a saved model, changing a product with models back to one price, and the picture descriptions are on RV web. Saving here sends only what you changed.</WebOnly>

      {stale ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T>
          <Button label="Reload the product" icon="refresh-outline" onPress={reload} />
        </Card>
      ) : save.error ? <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T> : null}
      {typed && check && !check.body && Object.keys(check.errors).length ? <T kind="small" style={{ color: colors.bad }}>Fix the marked fields to save.</T> : null}
      <ConfirmButton
        label="Save changes"
        question={ready ? `Save to the live website: ${[check?.body ? productSummary(check.body, saved) : '', linkChange !== undefined ? `its old link goes to ${linkChange ?? 'nowhere'}` : ''].filter(Boolean).join(', ')}?` : ''}
        confirmLabel="Yes, save"
        disabled={!ready || busy}
        loading={busy}
        onConfirm={() => { save.mutate(draft); }}
      />
      {!ready && !Object.keys(errors).length ? <T kind="caption" style={{ textAlign: 'center' }}>{NOTHING_CHANGED}</T> : null}

      <SeoScoreCard draft={draft} saved={saved} />
      <SeoReviewCard product={live ?? saved} />
      <FestivalCard product={live ?? saved} />
      {adminDesk ? <TradePriceCard product={live ?? saved} /> : null}
    </Screen>
  );
}
