/** The real Carkart buyer API. Paths and bodies live only here; bodies are strict (an unknown key is refused). */
import { ApiError, http, publicGet } from '../api/client';
import { productQuery } from './rules';
import type { Cart, FilterKind, Order, OrderSummary, Picked, ProductPage, Quote, QuoteSummary, SendDetails, SendInput, ShopApi, ShopProductDetail, Skipped } from './types';

const S = '/partner/shop';
const id = encodeURIComponent;
const page = (cursor: string | null) => (cursor ? `?cursor=${id(cursor)}` : '');

/** The website's public lists, read without the supplier's token. */
async function options(kind: FilterKind): Promise<Picked[]> {
  if (kind === 'category') {
    const r = await publicGet<{ categories?: { name?: string; slug?: string }[] }>('/categories?limit=200&v=2');
    return (r.categories ?? []).flatMap((c) => (c.name && c.slug ? [{ value: c.slug, label: c.name }] : [])).sort((a, b) => a.label.localeCompare(b.label));
  }
  if (kind === 'brand') {
    const r = await publicGet<{ brands?: { name?: string }[] }>('/products/brands');
    return (r.brands ?? []).flatMap((b) => (b.name ? [{ value: b.name, label: b.name }] : [])).sort((a, b) => a.label.localeCompare(b.label));
  }
  const r = await publicGet<{ vehicles?: { _id?: string; make?: string; model?: string }[] }>('/vehicles?limit=500');
  return (r.vehicles ?? []).flatMap((v) => (v._id && v.make && v.model ? [{ value: String(v._id), label: `${v.make} ${v.model}` }] : [])).sort((a, b) => a.label.localeCompare(b.label));
}

export const realShopApi: ShopApi = {
  products: (f, cursor) => http.get<ProductPage>(`${S}/products${productQuery(f, cursor)}`),
  product: async (pid) => (await http.get<{ product: ShopProductDetail }>(`${S}/products/${id(pid)}`)).product,
  options,
  cart: async () => (await http.get<{ cart: Cart }>(`${S}/cart`)).cart,
  setItem: async (productId, variantId, quantity) => (await http.put<{ cart: Cart }>(`${S}/cart/items`, { productId, variantId, quantity })).cart,
  sendDetails: () => http.get<SendDetails>(`${S}/send-details`),
  send: (input: SendInput) => http.post<{ quote: Quote; replayed: boolean }>(`${S}/send`, input),
  quotes: (cursor) => http.get<{ quotes: QuoteSummary[]; nextCursor: string | null }>(`${S}/quotes${page(cursor)}`),
  quote: async (qid) => (await http.get<{ quote: Quote }>(`${S}/quotes/${id(qid)}`)).quote,
  accept: (qid, version) => http.post<{ quote: Quote; orderId: string }>(`${S}/quotes/${id(qid)}/accept`, { version }),
  orders: (cursor) => http.get<{ orders: OrderSummary[]; nextCursor: string | null }>(`${S}/orders${page(cursor)}`),
  order: async (oid) => (await http.get<{ order: Order }>(`${S}/orders/${id(oid)}`)).order,
  again: (oid) => http.post<{ cart: Cart; skipped: Skipped[] }>(`${S}/orders/${id(oid)}/again`),
  async invoice(oid) {
    try {
      return { url: (await http.get<{ url: string }>(`${S}/orders/${id(oid)}/invoice`)).url };
    } catch (e) {
      if (e instanceof ApiError && e.code === 'USE_FILE') return { file: true };
      throw e;
    }
  },
};
export const invoiceFilePath = (oid: string) => `${S}/orders/${id(oid)}/invoice/file`;
