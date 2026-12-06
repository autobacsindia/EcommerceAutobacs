/**
 * Demo data for the Products screens (EXPO_PUBLIC_WS_MOCK=1), in memory. Nothing
 * is sent anywhere. The save follows the server's rules: a stale `updatedAt` is
 * a 409, a variable product takes only `variants`, the "was" price must be higher.
 */
import { ApiError } from './http';
import type { PriceStockProduct, ProductsApi, ProductRow } from './products';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const STOCK = ['in', 'low', 'out', 'backorder'];
const soon = new Date(Date.now() + 5 * 86400_000).toISOString();

const products: PriceStockProduct[] = [
  {
    id: 'pd1', name: 'Roav Dash Cam 4K', slug: 'roav-dash-cam-4k', sku: 'RV-DC-4K', brand: 'Roav', isActive: true, image: null, productType: 'simple',
    price: 12499, originalPrice: 14999, saleEndsAt: null, stock: 'in', priceMin: null, priceMax: null, variants: [], stockOptions: STOCK, updatedAt: '2026-12-01T06:00:00.000Z',
  },
  {
    id: 'pd2', name: 'All-weather floor mats', slug: 'all-weather-floor-mats', sku: null, brand: 'Autobacs', isActive: true, image: null, productType: 'variable',
    price: 3499, originalPrice: null, saleEndsAt: null, stock: 'in', priceMin: 3499, priceMax: 4299, stockOptions: STOCK, updatedAt: '2026-12-02T06:00:00.000Z',
    variants: [
      { id: 'v1', label: 'Thar · Black', sku: 'FM-TH-BK', price: 3499, originalPrice: 3999, saleEndsAt: soon, stock: 'in' },
      { id: 'v2', label: 'Jimny · Black', sku: 'FM-JM-BK', price: 4299, originalPrice: null, saleEndsAt: null, stock: 'low' },
    ],
  },
  {
    id: 'pd3', name: 'LED fog lamp kit (draft)', slug: 'led-fog-lamp-kit', sku: 'FL-LED', brand: null, isActive: false, image: null, productType: 'simple',
    price: 5999, originalPrice: null, saleEndsAt: null, stock: 'out', priceMin: null, priceMax: null, variants: [], stockOptions: STOCK, updatedAt: '2026-12-03T06:00:00.000Z',
  },
];

const rowOf = (p: PriceStockProduct): ProductRow => ({
  _id: p.id, name: p.name, price: p.price, stock: p.stock, isActive: p.isActive, productType: p.productType,
  variantCount: p.variants.length, priceMin: p.priceMin, priceMax: p.priceMax, images: p.image ? [{ url: p.image }] : [],
});
const copy = (p: PriceStockProduct): PriceStockProduct => ({ ...p, variants: p.variants.map((v) => ({ ...v })) });
const bad = (message: string) => new ApiError(message, 400);

type Row = { price: number; originalPrice: number | null; stock: string };
function apply(target: Row, patch: { price?: number; originalPrice?: number | null; stock?: string }): boolean {
  const price = patch.price ?? target.price;
  const original = patch.originalPrice !== undefined ? patch.originalPrice : target.originalPrice;
  if (original !== null && original <= price) throw bad('The original price must be higher than the price.');
  if (patch.stock !== undefined && !STOCK.includes(patch.stock)) throw bad('That is not a stock choice.');
  const changed = price !== target.price || original !== target.originalPrice || (patch.stock !== undefined && patch.stock !== target.stock);
  target.price = price;
  target.originalPrice = original;
  if (patch.stock !== undefined) target.stock = patch.stock;
  return changed;
}

export function createMockProductsApi(): ProductsApi {
  const find = (id: string) => {
    const p = products.find((x) => x.id === id);
    if (!p) throw new ApiError('Product not found', 404);
    return p;
  };
  return {
    async list({ search }) {
      await wait();
      const term = search.trim().toLowerCase();
      const rows = products.filter((p) => !term || p.name.toLowerCase().includes(term) || (p.sku ?? '').toLowerCase().includes(term));
      return { products: rows.map(rowOf), page: 1, pages: 1, total: rows.length };
    },
    async priceStock(id) { await wait(); return copy(find(id)); },
    async savePriceStock(id, body) {
      await wait();
      const p = find(id);
      if (body.updatedAt !== p.updatedAt) throw new ApiError('Someone else changed this product just now. Check the new values and try again.', 409);
      let changed = false;
      if (p.productType === 'variable') {
        if (body.price !== undefined || body.originalPrice !== undefined || body.stock !== undefined) throw bad('This product has models — change the price and stock on each model.');
        for (const patch of body.variants ?? []) {
          const v = p.variants.find((x) => x.id === patch.id);
          if (!v) throw bad('That model is not on this product.');
          changed = apply(v, patch) || changed;
        }
        const prices = p.variants.map((v) => v.price);
        p.priceMin = Math.min(...prices);
        p.priceMax = Math.max(...prices);
      } else {
        if (body.variants) throw bad('This product has no models.');
        changed = apply(p, body);
      }
      if (changed) p.updatedAt = new Date().toISOString();
      return { product: copy(p), changed };
    },
  };
}
