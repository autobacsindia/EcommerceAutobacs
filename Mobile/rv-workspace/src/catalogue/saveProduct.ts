/**
 * The product save, step by step (no React, tested in tests/productParts.test.ts):
 *   1. work out what changed; nothing changed or a mistake = nothing is sent
 *   2. read the product again: PUT /products/:id has no version guard, so if
 *      someone else changed a field this save depends on, refuse (StaleError)
 *   3. upload the new pictures (not when chosen, so an abandoned edit leaves nothing in storage)
 *   4. send only what changed
 */
import type { CatalogueApi, CatalogueProduct } from '../api/catalogue';
import type { ImageUploadCreds } from '../files/imageUpload';
import type { PickedFile } from '../lib/attachments';
import {
  changedSince, modelPhotoKey, newProductBody, NOTHING_CHANGED, productBody, productValue, resolveGallery, StaleError, type ProductDraft,
} from '../lib/catalogueForms';

export type UploadImage = (file: PickedFile, target: (contentType: string) => Promise<ImageUploadCreds>) => Promise<{ url: string; publicId: string }>;

/** Uploads every new picture of the draft and returns it with the uploaded references in place. */
export async function uploadDraftPictures(api: Pick<CatalogueApi, 'productImageTarget'>, id: string | null, d: ProductDraft, upload: UploadImage): Promise<ProductDraft> {
  const done = new Map<string, { url: string; publicId: string }>();
  const files = [
    ...d.gallery.map((i) => ({ key: i.key, file: i.file })),
    ...(d.type === 'variable' ? d.models.map((m) => ({ key: modelPhotoKey(m), file: m.photo })) : []),
  ];
  for (const { key, file } of files) {
    if (file) done.set(key, await upload(file, (contentType) => api.productImageTarget(id, contentType)));
  }
  return resolveGallery(d, done);
}

export async function saveProductChanges(api: Pick<CatalogueApi, 'product' | 'productImageTarget' | 'saveProduct'>, id: string, d: ProductDraft, saved: CatalogueProduct, upload: UploadImage): Promise<void> {
  const first = productBody(d, saved);
  if (!first.body) throw new Error(Object.values(first.errors)[0] ?? NOTHING_CHANGED);
  const fresh = await api.product(id);
  if (changedSince(saved, fresh, first.guard, productValue).length) throw new StaleError();
  const final = productBody(await uploadDraftPictures(api, id, d, upload), saved);
  if (!final.body) throw new Error(Object.values(final.errors)[0] ?? NOTHING_CHANGED);
  await api.saveProduct(id, final.body);
}

/**
 * The product, then (when it is off and the choice changed) where its old link
 * goes: two requests, as on RV web. If only the second fails the product IS
 * saved, so the message says so and `onProductSaved` drops the typed form.
 */
export async function saveWithOldLink(
  api: Pick<CatalogueApi, 'product' | 'productImageTarget' | 'saveProduct' | 'setProductRedirect'>, id: string, d: ProductDraft, saved: CatalogueProduct,
  upload: UploadImage, link: string | null | undefined, onProductSaved: () => void,
): Promise<void> {
  const changed = productBody(d, saved).changed.length > 0;
  if (changed || link === undefined) await saveProductChanges(api, id, d, saved, upload);
  if (link === undefined) return;
  try {
    await api.setProductRedirect(id, link);
  } catch (e) {
    if (!changed) throw e;
    onProductSaved();
    throw new Error(`The product is saved, but the old-link choice was not: ${e instanceof Error && e.message ? e.message : 'please try again.'}`);
  }
}

/** A new product: check, upload its pictures, send it once. Returns its id. */
export async function createNewProduct(api: Pick<CatalogueApi, 'productImageTarget' | 'createProduct'>, d: ProductDraft, upload: UploadImage): Promise<string> {
  const first = newProductBody(d);
  if (!first.body) throw new Error(Object.values(first.errors)[0] ?? 'Fill in the product first.');
  const final = newProductBody(await uploadDraftPictures(api, null, d, upload));
  if (!final.body) throw new Error(Object.values(final.errors)[0] ?? 'Fill in the product first.');
  return api.createProduct(final.body);
}
