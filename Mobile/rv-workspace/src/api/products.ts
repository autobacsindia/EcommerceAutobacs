/**
 * Products on the phone: find one, then change its price and stock — nothing
 * else (RV web keeps the full product form). The marketing team and the admin
 * (the server's `adminOrMarketing`).
 *
 *   GET   /products/admin/list?page=&limit=20&search=   RV web's own product table read (it pages by number;
 *                                                       the server caps how deep a page may go)
 *   GET   /products/:id/price-stock                     { product }
 *   PATCH /products/:id/price-stock                     { updatedAt, price?, originalPrice?|null, stock?,
 *                                                         variants?: [{ id, price?, originalPrice?|null, stock? }] }
 *                                                       → { product, changed }
 *
 * `updatedAt` is the guard: it must be the one loaded, or the server answers 409
 * with a plain message (the screen shows it and reads the product again). The
 * body is built by lib/productEdit (only what changed). Nothing is optimistic:
 * the screen prints the product the server sends back.
 */
import type { Http } from './http';
import type { PriceStockBody, PriceStockProduct } from '../lib/productEdit';

const enc = encodeURIComponent;

export type { PriceStockBody, PriceStockProduct, PriceStockVariant } from '../lib/productEdit';

export type ProductRow = {
  _id: string;
  name: string;
  price?: number | null;
  stock?: string | null;
  isActive?: boolean;
  productType?: 'simple' | 'variable' | 'grouped';
  variantCount?: number;
  priceMin?: number | null;
  priceMax?: number | null;
  images?: { url?: string }[];
};
export type ProductPage = { products: ProductRow[]; page: number; pages: number; total: number };

export const PRODUCT_PAGE_SIZE = 20;

/** Exported for tests: the exact paths. */
export const productsPaths = {
  list: (page: number, search: string) => {
    const term = search.trim().slice(0, 80);
    return `/products/admin/list?page=${page}&limit=${PRODUCT_PAGE_SIZE}${term ? `&search=${enc(term)}` : ''}`;
  },
  priceStock: (id: string) => `/products/${enc(id)}/price-stock`,
};

export interface ProductsApi {
  list(input: { page: number; search: string }): Promise<ProductPage>;
  priceStock(id: string): Promise<PriceStockProduct>;
  savePriceStock(id: string, body: PriceStockBody): Promise<{ product: PriceStockProduct; changed: boolean }>;
}

type ListAnswer = { products?: ProductRow[]; total?: number; pages?: number; currentPage?: number };

export function createProductsApi(http: Http): ProductsApi {
  return {
    async list({ page, search }) {
      const r = await http.get<ListAnswer>(productsPaths.list(page, search));
      return { products: r.products ?? [], page: r.currentPage ?? page, pages: r.pages ?? 1, total: r.total ?? 0 };
    },
    priceStock: async (id) => (await http.get<{ product: PriceStockProduct }>(productsPaths.priceStock(id))).product,
    async savePriceStock(id, body) {
      const r = await http.patch<{ product: PriceStockProduct; changed?: boolean }>(productsPaths.priceStock(id), body);
      return { product: r.product, changed: r.changed === true };
    },
  };
}
