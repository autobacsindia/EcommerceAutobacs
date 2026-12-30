/**
 * Add a product (RV web: /team/marketing/products/create). The marketing team
 * and the admin (server: adminOrMarketing).
 *   POST /uploads/signature { folder: 'products' }   one signed target per picture, at save time
 *   POST /products                                    JSON (lib/catalogueForms newProductBody)
 * Prices go as typed; the server is the pricing authority. The question before
 * saving says the price and whether customers will see it at once. The web
 * address is unique, so a second press or a retry cannot make it twice.
 */
import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { catalogueApi } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { SeoFields, Toggle } from '../../src/catalogue/parts';
import { CatalogueSections, DescriptionSection, MoreSections, PriceSection } from '../../src/catalogue/ProductFields';
import { createNewProduct } from '../../src/catalogue/saveProduct';
import { uploadPublicImage } from '../../src/files/imageUpload';
import { fieldErrorsOf, newProductBody, newProductDraft, newProductSummary, saveErrorText, seoEdited, type ProductDraft } from '../../src/lib/catalogueForms';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';

export default function ProductNew() {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<ProductDraft>(newProductDraft);
  // The missing parts are marked only after "Check and add" was pressed.
  const [checked, setChecked] = useState(false);
  const set = (patch: Partial<ProductDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const check = newProductBody(draft);
  const errors = checked ? check.errors : {};
  const create = useMutation({
    meta: { haptic: true },
    mutationFn: (d: ProductDraft) => createNewProduct(catalogueApi, d, uploadPublicImage),
    // Its own form next: the Diwali offer and SEO work need a saved product.
    onSuccess: (id) => router.replace({ pathname: '/marketing/product-edit', params: { id } }),
    onSettled: () => Promise.all([CATALOGUE_KEYS.products, CATALOGUE_KEYS.brands, CATALOGUE_KEYS.categories, CATALOGUE_KEYS.vehicles].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  const busy = create.isPending;
  const fields = { draft, set, errors, serverErrors: fieldErrorsOf(create.error), saved: null, busy };
  return (
    <Screen>
      <Stack.Screen options={{ title: 'New product' }} />
      <Card style={{ gap: spacing.md }}>
        <Field label="Name *" value={draft.name} onChangeText={(name) => set({ name })} maxLength={200} error={errors.name} editable={!busy} />
        <Field label={`Short description (${draft.shortDescription.length}/200)`} value={draft.shortDescription} onChangeText={(shortDescription) => set({ shortDescription })} maxLength={200} multiline error={errors.shortDescription} editable={!busy} />
        <Toggle label="Live on the website" hint={draft.isActive ? 'Customers can find and buy it as soon as it is added.' : 'A draft: hidden from the website.'} value={draft.isActive} onChange={(isActive) => set({ isActive })} disabled={busy} />
      </Card>
      <DescriptionSection {...fields} />
      <PriceSection {...fields} />
      <CatalogueSections {...fields} />
      <MoreSections {...fields} />
      <SeoFields value={draft.seo} onChange={(seo) => set({ seo })} edited={seoEdited(draft.seo, null)} error={errors.seo} defaults={{ title: draft.name, description: draft.shortDescription }} />

      {create.error ? <T kind="small" style={{ color: colors.bad }}>{saveErrorText(create.error)}</T> : null}
      {check.body ? (
        <ConfirmButton label="Add product" question={newProductSummary(check.body)} confirmLabel="Yes, add it" loading={busy} disabled={busy} onConfirm={() => create.mutate(draft)} />
      ) : (
        <>
          {checked ? <T kind="small" style={{ color: colors.bad }}>{Object.values(check.errors)[0]} Fix the marked fields to add it.</T> : null}
          <Button label="Add product" variant="primary" onPress={() => setChecked(true)} />
        </>
      )}
    </Screen>
  );
}
