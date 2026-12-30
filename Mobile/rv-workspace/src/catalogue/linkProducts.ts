/**
 * Adding products to a brand or a vehicle, and taking one off (no React, tested
 * in tests/linkProducts.test.ts). A product has ONE brand, so adding it to a
 * brand takes it from its old one: the products are read again first, and if
 * someone changed a brand meanwhile nothing is sent. A vehicle is only added to
 * a list, so nothing of anyone else's can be lost there.
 */
import type { CatalogueApi, LinkedKind } from '../api/catalogue';
import { StaleError } from '../lib/catalogueForms';

export type ChosenProduct = { _id: string; name: string; brand?: string };
/** A brand save reads every product again, so it takes fewer at a time. */
export const LINK_MAX: Record<LinkedKind, number> = { brand: 20, vehicle: 200 };

const same = (a: string | undefined, b: string | undefined) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/** The question before adding: for a brand, each product's brand from and to. */
export function linkQuestion(kind: LinkedKind, name: string, chosen: ChosenProduct[]): string {
  if (kind === 'vehicle') return `Add ${chosen.map((p) => p.name).join(', ')} to the products that fit ${name}? Customers see it on the website.`;
  return `Change the brand to ${name}: ${chosen.map((p) => `${p.name} (now ${p.brand?.trim() || 'no brand'})`).join(', ')}?`;
}

export async function linkChosen(api: Pick<CatalogueApi, 'product' | 'linkProducts'>, kind: LinkedKind, id: string, chosen: ChosenProduct[]): Promise<number> {
  if (!chosen.length) return 0;
  if (chosen.length > LINK_MAX[kind]) throw new Error(`Choose at most ${LINK_MAX[kind]} products at a time.`);
  if (kind === 'brand') {
    const fresh = await Promise.all(chosen.map((p) => api.product(p._id)));
    if (fresh.some((f, i) => !same(f.brand, chosen[i].brand))) throw new StaleError();
  }
  return api.linkProducts(kind, id, chosen.map((p) => p._id));
}

/** Taking a product off a brand empties its brand, so only when it still has this one. */
export async function unlinkOne(api: Pick<CatalogueApi, 'product' | 'unlinkProduct'>, kind: LinkedKind, id: string, name: string, productId: string): Promise<void> {
  if (kind === 'brand' && !same((await api.product(productId)).brand, name)) throw new StaleError();
  await api.unlinkProduct(kind, id, productId);
}
