import SearchService from '../searchService.js';
import orderRepository from '../../repositories/orderRepository.js';
import { effectivePrice } from '../../utils/productPrice.js';
import { stripOrderPrefix } from '../../utils/orderRef.js';
import { scrub } from '../sprocket/tools.js';
import { orderRef } from '../whatsapp/orderWhatsAppService.js';
import { MAX_CARDS } from '../../config/rexaWeb.js';

/**
 * Rexa's tools on the website. All READ ONLY. The shopper's text is untrusted, so
 * the tools are built so that nothing the model is talked into can hurt:
 *
 *   - the catalogue reads go through SearchService (Atlas Search) — active products
 *     only, the catalogue price via effectivePrice(). The price the shopper SEES is
 *     the product card, built here from that read, never text the model wrote;
 *   - `my_orders` takes NO identity input. The signed-in user comes from the session
 *     (`ctx.userId`, set by the server). A guest gets "sign in"; an order number only
 *     FILTERS the shopper's own orders;
 *   - `offer_team_contact` changes nothing: it only asks the widget to show the
 *     "Talk to our team" button.
 *
 * Every tool result is kept in `ctx.results`, so services/rexa/guard.js can refuse a
 * reply that carries a rupee amount no tool returned.
 */

const SEARCH_LIMIT = 6;
const MAX_ORDERS = 3;

const STOCK = { in: 'in stock', low: 'low stock', out: 'out of stock', backorder: 'on backorder' };

const imageOf = (p) => {
  const imgs = Array.isArray(p.images) ? p.images : [];
  const primary = imgs.find((i) => i?.isPrimary) || imgs[0];
  const url = typeof primary === 'string' ? primary : primary?.url;
  return typeof url === 'string' && /^https:\/\//.test(url) ? url : null;
};

/** A product card for the widget: every number here is the catalogue's. */
export function toCard(p, now = new Date()) {
  const price = Number(effectivePrice(p, now));
  const mrp = Number(p.originalPrice);
  return {
    id: String(p._id),
    name: scrub(p.name, 100),
    brand: scrub(p.brand?.name || (typeof p.brand === 'string' ? p.brand : ''), 40) || null,
    price: Number.isFinite(price) ? price : null,
    mrp: Number.isFinite(mrp) && Number.isFinite(price) && mrp > price ? mrp : null,
    stock: STOCK[p.stock] ? p.stock : null,
    href: `/products/${encodeURIComponent(p.slug)}`,
    image: imageOf(p),
  };
}

/** What the model sees for a card: no ids, no links (the widget shows the card). */
const forModel = (c) => ({
  name: c.name,
  brand: c.brand,
  priceRupees: c.price,
  ...(c.mrp ? { mrpRupees: c.mrp } : {}),
  stock: STOCK[c.stock] || 'ask the team',
  ...(c.fitment ? { fitment: c.fitment } : {}),
  ...(c.about ? { about: c.about } : {}),
  ...(c.keyPoints?.length ? { keyPoints: c.keyPoints } : {}),
});

/** What the product page itself says, so Rexa answers detail questions from the listing. */
export function productFacts(p) {
  const about = scrub(String(p?.shortDescription || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '), 240) || null;
  const keyPoints = (Array.isArray(p?.features) ? p.features : [])
    .map((f) => scrub(String(f ?? '').replace(/^[\s•\-*]+/, ''), 110))
    .filter(Boolean)
    .slice(0, 4);
  return { about, keyPoints };
}

const FIT_LISTED = 'listed for this car on our site';
const FIT_NAMED = 'the product name mentions this car; fit is not separately listed, so the team confirms before buying';

const squash = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** True when the product's own name or specs name the car (model, or make when no model). */
export function namesCar(p, { make, model }) {
  const want = squash(model || make);
  if (want.length < 2) return false;
  const specs = (Array.isArray(p?.specifications) ? p.specifications : []).map((x) => x?.value).join(' ');
  return squash(`${p?.name || ''} ${specs}`).includes(want);
}

/** The words for the site search page: model (or make if no model) + what they want. */
export function searchText({ query, make, model }) {
  return [scrub(model || make, 40), scrub(query, 80)].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

/** The widget card is only the catalogue's display fields (no text for the model). */
const toWidget = ({ id, name, brand, price, mrp, stock, href, image }) => ({ id, name, brand, price, mrp, stock, href, image });

const usable = (p) => p?.slug && p.isActive !== false;

async function catalogue({ query, make, model }, ctx) {
  const car = Boolean(make || model);
  const result = await SearchService.searchProducts({
    q: query || '',
    limit: SEARCH_LIMIT,
    page: 1,
    ...(make ? { vehicleMake: make } : {}),
    ...(model ? { vehicleModel: model } : {}),
  });
  const picked = (result?.products || []).filter(usable).slice(0, SEARCH_LIMIT)
    .map((p) => ({ p, fitment: car ? FIT_LISTED : null }));
  let found = result?.pagination?.total ?? picked.length;

  // Many products carry the car only in their name ("…for Suzuki Jimny"), not in the
  // fitment list, so the filtered search alone said "nothing" for parts we sell.
  // Top up from a plain text search, but keep ONLY products whose own name or specs
  // name the car: a text search for "fortuner floor mats" also returns Hilux mats.
  if (car && picked.length < SEARCH_LIMIT) {
    const text = searchText({ query, make, model });
    const extra = text ? await SearchService.searchProducts({ q: text, limit: SEARCH_LIMIT * 2, page: 1 }) : null;
    const have = new Set(picked.map(({ p }) => String(p._id)));
    const named = (extra?.products || []).filter((p) => usable(p) && !have.has(String(p._id)) && namesCar(p, { make, model }));
    for (const p of named) {
      if (picked.length >= SEARCH_LIMIT) break;
      picked.push({ p, fitment: FIT_NAMED });
    }
    found = Math.max(picked.length, picked.some((x) => x.fitment === FIT_LISTED) ? found : 0);
  }

  const cards = picked
    .map(({ p, fitment }) => ({ ...toCard(p, ctx.now), ...productFacts(p), ...(fitment ? { fitment } : {}) }))
    .filter((c) => c.price !== null);
  for (const c of cards) {
    if (ctx.cards.length < MAX_CARDS && !ctx.cards.some((x) => x.id === c.id)) ctx.cards.push(toWidget(c));
  }
  // "See all" opens the site's own search for the same thing. Model before make:
  // "hilux suspension" ranks Hilux parts first; adding "toyota" pulls in other Toyotas.
  if (cards.length && !ctx.more) {
    const q = searchText({ query, make, model });
    if (q) ctx.more = { href: `/products/search?q=${encodeURIComponent(q)}`, total: Number.isFinite(found) ? found : null };
  }
  return {
    found,
    products: cards.map(forModel),
    note: cards.length
      ? (car ? '' : 'Plain text matches, NOT checked against any car: never say one fits a car unless its name says so; if the shopper has a car, search again with car_make / car_model. ') + 'The shopper sees these as product cards with photo, price and a link. Do not repeat prices or links in your text. Answer questions about a product only from its name, about and keyPoints here; if the detail is not there, say the product page or the team has it. Say the fitment exactly as given: "listed for this car" is confirmed; "name mentions this car" means the team confirms the fit.'
      : (car
        ? 'Nothing for this car in the catalogue. Say so plainly; do not suggest products made for other cars. Offer other words or the team, who can source it.'
        : 'Nothing in the catalogue matched. Say so, and suggest other words or the team.'),
  };
}

const findProducts = (input, ctx) => catalogue({ query: input.query, make: input.car_make, model: input.car_model }, ctx);

async function whatFitsMyCar(input, ctx) {
  const out = await catalogue({ query: input.product_type, make: input.car_make, model: input.car_model }, ctx);
  return {
    car: [input.car_make, input.car_model].filter(Boolean).join(' '),
    fitmentNote: 'Fitment is recorded by car make and model only, not by year or variant. If those matter, the team confirms before the shopper buys.',
    ...out,
  };
}

// ── the signed-in shopper's own orders ──────────────────────────────────────

const ORDER_STATUS = {
  awaiting_payment: 'waiting for payment',
  processing: 'being prepared',
  shipped: 'shipped',
  delivered: 'delivered',
  returned: 'returned',
  cancelled: 'cancelled',
};

const day = (d) => {
  const x = d ? new Date(d) : null;
  return x && !Number.isNaN(x.getTime())
    ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(x)
    : null;
};

const refTail = (s) => stripOrderPrefix(String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')).slice(-8);

const ORDER_FIELDS = '_id createdAt status paymentStatus items.name items.quantity shipments.status shipments.carrier.name shipments.trackingNumber shipments.estimatedDelivery shipments.deliveredAt trackingNumber carrier.name estimatedDelivery deliveredAt';

function orderRow(o, ctx) {
  const id = String(o._id);
  ctx.orders.push({ id, ref: orderRef(o), href: `/orders/${id}` });
  const parcels = (o.shipments || []).filter((s) => s.status !== 'lost').slice(0, 3).map((s) => ({
    status: s.status,
    courier: scrub(s.carrier?.name, 40) || null,
    trackingNumber: s.trackingNumber || null,
    expectedBy: day(s.estimatedDelivery),
    deliveredOn: day(s.deliveredAt),
  }));
  if (parcels.length === 0 && o.trackingNumber) {
    parcels.push({
      status: o.status, courier: scrub(o.carrier?.name, 40) || null, trackingNumber: o.trackingNumber,
      expectedBy: day(o.estimatedDelivery), deliveredOn: day(o.deliveredAt),
    });
  }
  return {
    orderNumber: orderRef(o),
    placedOn: day(o.createdAt),
    status: ORDER_STATUS[o.status] || o.status,
    paid: o.paymentStatus === 'paid',
    items: (o.items || []).slice(0, 6).map((i) => ({ name: scrub(i.name, 80), quantity: i.quantity })),
    parcels,
  };
}

async function myOrders(input, ctx) {
  if (!ctx.userId) {
    ctx.signInSuggested = true;
    return {
      signedIn: false,
      note: 'The shopper is not signed in, so you cannot see any order. Ask them to sign in (a Sign in button is shown), or use the Track Order page with their tracking number. Never look anything up from a number they type.',
    };
  }
  const orders = await orderRepository.findByUser(ctx.userId, { limit: 5, withProducts: false, select: ORDER_FIELDS });
  if (orders.length === 0) return { found: 0, note: 'This account has no orders. If they ordered as a guest or with another account, the team can help.' };
  const wanted = input.order_number ? refTail(input.order_number) : '';
  const mine = wanted ? orders.filter((o) => refTail(orderRef(o)) === wanted) : orders;
  if (wanted && mine.length === 0) {
    return {
      found: 0,
      note: 'That order number is not one of this account\'s recent orders. Do not confirm or deny that it exists. Offer their own recent orders or the team.',
      theirOrderNumbers: orders.slice(0, MAX_ORDERS).map((o) => orderRef(o)),
    };
  }
  return { found: mine.length, orders: mine.slice(0, MAX_ORDERS).map((o) => orderRow(o, ctx)) };
}

// ── talk to a person ────────────────────────────────────────────────────────

async function offerTeamContact(input, ctx) {
  ctx.handoff = { reason: input.reason };
  return {
    ok: true,
    tellShopper: 'A "Talk to our team" button (WhatsApp) is now shown under your reply. Point to it in one short line. Do not promise a time.',
  };
}

// ── definitions ─────────────────────────────────────────────────────────────

export const HANDOFF_REASONS = Object.freeze([
  'asked_for_human', 'complaint', 'refund_or_return', 'bulk_order', 'payment_issue', 'fitting_or_custom', 'not_sure',
]);

const str = (max) => ({ type: 'string', maxLength: max });

/** Fixed order and wording: the tools are the start of the cached prompt prefix. */
export const REXA_WEB_TOOL_DEFS = Object.freeze([
  {
    name: 'find_products',
    description: 'Search the live catalogue. Returns product names, current price in rupees, stock, and what the product page says (about, keyPoints); the shopper sees them as product cards with photo and link. When the shopper has named their car, ALWAYS pass it as car_make / car_model (not inside query): only then is each result checked against that car (see fitment). The ONLY source of products, prices, stock and product details.',
    input_schema: {
      type: 'object',
      properties: { query: str(100), car_make: str(40), car_model: str(40) },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'what_fits_my_car',
    description: 'Products recorded as fitting a car, e.g. car_make "Mahindra", car_model "Thar". Optional product_type narrows it ("seat covers", "lights"). Fitment is by make and model only, not year or variant.',
    input_schema: {
      type: 'object',
      properties: { car_make: str(40), car_model: str(40), product_type: str(60) },
      required: ['car_make'],
      additionalProperties: false,
    },
  },
  {
    name: 'my_orders',
    description: 'The signed-in shopper\'s own recent orders: order number, date, status, items, courier and tracking number. Takes no name, phone or email; it cannot see anyone else\'s orders. If they are not signed in it says so. Optional order_number picks one of THEIR orders.',
    input_schema: {
      type: 'object',
      properties: { order_number: str(40) },
      additionalProperties: false,
    },
  },
  {
    name: 'offer_team_contact',
    description: 'Show the shopper a "Talk to our team" button (WhatsApp). Use for: asks for a person, complaint, refund, return, cancellation, payment problem, bulk or business order, fitting or custom job, or when you are not sure.',
    input_schema: {
      type: 'object',
      properties: { reason: { type: 'string', enum: HANDOFF_REASONS } },
      required: ['reason'],
      additionalProperties: false,
    },
  },
].map((t) => ({ ...t, eager_input_streaming: true })));

const RUNNERS = {
  find_products: findProducts,
  what_fits_my_car: whatFitsMyCar,
  my_orders: myOrders,
  offer_team_contact: offerTeamContact,
};

/** Checks a tool input against its schema. Null when it does not fit. */
export function validateRexaWebInput(name, input) {
  const def = REXA_WEB_TOOL_DEFS.find((t) => t.name === name);
  if (!def || !input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { properties = {}, required = [] } = def.input_schema;
  const out = {};
  for (const key of Object.keys(input)) if (!(key in properties)) return null;
  for (const key of required) if (typeof input[key] !== 'string' || !input[key].trim()) return null;
  for (const [key, spec] of Object.entries(properties)) {
    const v = input[key];
    if (v === undefined) continue;
    if (typeof v !== 'string' || v.length > spec.maxLength) return null;
    if (spec.enum && !spec.enum.includes(v)) return null;
    out[key] = v.trim();
  }
  return out;
}

/** A fresh per-question context. `userId` (from the session) is the only identity any tool acts on. */
export const newWebToolContext = ({ userId = null, now = new Date() } = {}) => ({
  userId: userId ? String(userId) : null,
  now,
  cards: [], // product cards for the widget, built from catalogue reads
  more: null, // { href, total }: the site search for the first lookup that found products
  orders: [], // the shopper's own orders the tool returned (links for the widget)
  results: [], // every tool result's JSON (the price guard reads the amounts)
  used: [],
  handoff: null,
  signInSuggested: false,
});

/** Runs one tool. Bad input → an error result, never a throw. */
export async function runRexaWebTool(name, input, ctx) {
  const run = RUNNERS[name];
  if (!run) return { content: JSON.stringify({ error: 'unknown tool' }), isError: true };
  const clean = validateRexaWebInput(name, input);
  if (!clean) return { content: JSON.stringify({ error: 'invalid input' }), isError: true };
  const content = JSON.stringify(await run(clean, ctx));
  ctx.used.push(name);
  ctx.results.push(content);
  return { content };
}
