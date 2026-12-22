/**
 * Carkart, our wholesale shop, as a bulk buyer sees it (`/partner/shop/*`).
 * Every `…Paise` is the server's figure. The app shows it and never works one out.
 */
export type Stock = 'in' | 'low' | 'out';
export type Break = { minQty: number; pricePaise: number };

export type ShopModel = { id: string; name: string; sku: string; image: string | null; availability: Stock; askForPrice: boolean; pricePaise: number | null; breaks: Break[] };
export type ShopProduct = {
  id: string; name: string; brand: string; sku: string; image: string | null;
  availability: Stock; askForPrice: boolean; pricePaise: number | null; fromPricePaise: number | null; breaks: Break[];
  /** Empty = sold as it is; otherwise the buyer picks one. */
  models: ShopModel[];
};
export type ShopProductDetail = ShopProduct & {
  images: string[]; summary: string; specifications: { name: string; value: string }[]; inTheBox: string[];
  fits: { id: string; make: string; model: string; years: string }[];
};
export type ProductPage = { products: ShopProduct[]; total: number | null; closeMatches: boolean; nextCursor: string | null };

export type ShopSort = 'relevance' | 'newest' | 'name';
export type Picked = { value: string; label: string };
export type ShopFilters = { q: string; category: Picked | null; brand: Picked | null; vehicle: Picked | null; inStock: boolean; sort: ShopSort };
export type FilterKind = 'category' | 'brand' | 'vehicle';

export type LineState = 'ok' | 'out_of_stock' | 'unavailable' | 'ask_for_price';
export type CartLine = {
  productId: string; variantId: string | null; name: string; model: string | null; image: string | null; quantity: number;
  state: LineState; availability: Stock; unitPricePaise: number | null; linePaise: number | null; breaks: Break[]; nextBreak: Break | null;
};
export type Cart = { rev: number; lines: CartLine[]; lineCount: number; subtotalPaise: number; canSend: boolean };
export type ProblemLine = { productId: string; variantId: string | null; name: string; model: string | null; state: LineState };

export type Shipping = { fullName: string; phone: string; houseNumber: string; addressLine1: string; addressLine2: string; landmark: string; city: string; state: string; postalCode: string };
export type Billing = { addressLine1: string; addressLine2: string; city: string; postalCode: string };
export type SendDetails = {
  company: { legalName: string; gstin: string; gstinOk: boolean };
  contact: { name: string; phone: string };
  lastShippingAddress: Shipping | null;
  lastBillingAddress: Billing | null;
};
export type SendInput = { clientKey: string; shippingAddress: Shipping; billingAddress?: Billing; note?: string };

export type OrderLine = { productId: string | null; variantId: string | null; name: string; model: string | null; image: string | null; quantity: number; unitPricePaise: number; linePaise: number };

/** Also any word a newer server may send: words.ts shows it as it is. */
export type QuoteState = 'requested' | 'ready' | 'updating' | 'expired' | 'cancelled' | 'accepted' | (string & {});
export type QuoteSummary = {
  id: string; number: string; version: number; state: QuoteState; canAccept: boolean; lineCount: number; firstLine: string;
  totalPaise: number; isEstimate: boolean; requestedAt: string; validUntil: string | null; orderId: string | null;
};
export type Quote = Omit<QuoteSummary, 'lineCount' | 'firstLine'> & { lines: OrderLine[]; note: string; shippingAddress: Shipping; sharedAt: string | null };

export type OrderSummary = { id: string; number: string; placedAt: string; status: string; paymentStatus: string; totalPaise: number; lineCount: number; firstLine: string };
export type PayLink = { amountPaise: number; url: string; expiresAt: string | null };
export type PayTo = { method: string; bank: { accountName: string; accountNumber: string; ifsc: string; bankName: string } | null; upiId: string; note: string };
export type Parcel = {
  number: number; status: string; courier: string; trackingNumber: string; trackingUrl: string | null; shippedAt: string | null; deliveredAt: string | null;
  lines: { name: string; quantity: number }[]; steps: { status: string; note: string; at: string }[];
};
export type Order = {
  id: string; number: string; placedAt: string; status: string; lines: OrderLine[];
  subtotalPaise: number; shippingPaise: number; discountPaise: number; totalPaise: number;
  company: { legalName: string; gstin: string }; shippingAddress: Shipping;
  payment: {
    status: string; totalPaise: number; paidPaise: number; duePaise: number; links: PayLink[]; payTo: PayTo | null; bankSlipBeingChecked: boolean;
    payLater: { dueAt: string | null; overdueDays: number; url: string | null; urlExpiresAt: string | null } | null;
  };
  progress: { current: string; onHold: boolean; steps: { key: string; at: string | null; done: boolean }[]; expectedOn: string | null } | null;
  parcels: Parcel[];
  invoice: { number: string; date: string } | null;
};
export type Skipped = { name: string; reason: string };

export interface ShopApi {
  products(filters: ShopFilters, cursor: string | null): Promise<ProductPage>;
  product(id: string): Promise<ShopProductDetail>;
  /** Categories, brands or vehicles to filter by (the website's own public lists). */
  options(kind: FilterKind): Promise<Picked[]>;
  cart(): Promise<Cart>;
  /** SETS the quantity; 0 takes the line out. Safe to send twice. */
  setItem(productId: string, variantId: string | null, quantity: number): Promise<Cart>;
  sendDetails(): Promise<SendDetails>;
  /** The same `clientKey` never makes a second order (sendKey.ts). */
  send(input: SendInput): Promise<{ quote: Quote; replayed: boolean }>;
  quotes(cursor: string | null): Promise<{ quotes: QuoteSummary[]; nextCursor: string | null }>;
  quote(id: string): Promise<Quote>;
  /** `version` = the one on the buyer's screen. Safe to send twice. */
  accept(id: string, version: number): Promise<{ quote: Quote; orderId: string }>;
  orders(cursor: string | null): Promise<{ orders: OrderSummary[]; nextCursor: string | null }>;
  order(id: string): Promise<Order>;
  again(id: string): Promise<{ cart: Cart; skipped: Skipped[] }>;
  /** A short-lived link, or `file: true` when it can only be downloaded signed in. */
  invoice(id: string): Promise<{ url: string } | { file: true }>;
}
