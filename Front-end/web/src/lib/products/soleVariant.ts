/**
 * The model to preselect on a product page, or null when the shopper must choose.
 *
 * A product with exactly ONE model has nothing to choose, yet the page still showed
 * "Choose a model…" and greyed out Add to cart until the single option was picked —
 * which reads as "out of stock" (live check 2026-12-08, the Auxbeam pod lights).
 *
 * Deliberately only when there is ONE model in total. With several, the choice stays
 * required even if only one is in stock: models are usually vehicle fitments, and
 * preselecting "the one we have" would quietly put the wrong part in someone's cart.
 *
 * A sole model that is sold out is still preselected, so the shopper lands on its
 * "Sold out / Notify me" state instead of a prompt to pick something.
 */
export function soleVariantId(
  product: { productType?: string; variants?: { _id: string }[] | null } | null | undefined,
): string | null {
  if (!product || product.productType !== 'variable') return null;
  const variants = product.variants ?? [];
  return variants.length === 1 ? variants[0]._id : null;
}
