import orderRepository from '../../repositories/orderRepository.js';
import { storefrontOrigin, trackOrderUrl } from '../../utils/storefrontUrl.js';
import { stripOrderPrefix } from '../../utils/orderRef.js';
import { orderRef } from '../whatsapp/orderWhatsAppService.js';
import { RefBook, scrub, searchProducts, vehicleFitment } from '../sprocket/tools.js';
import { MODEL_HANDOFF_REASONS, SOFT_HANDOFF_REASONS } from '../../config/whatsappAssistant.js';

/**
 * Rexa's tools — what the customer WhatsApp assistant may look up.
 *
 * The customer's text is untrusted, so the tools are built so that NOTHING the model
 * is talked into can hurt:
 *   - all but one only READ, and the catalogue reads are the same ones Sprocket uses
 *     (Atlas Search through SearchService) — active products only, catalogue prices;
 *   - `my_orders` takes NO phone number, name or order id as a lookup key. The sender's
 *     number comes from the webhook (`ctx.phone`, set by the server); the optional
 *     order number only FILTERS that sender's own orders;
 *   - `no_reply_needed` only keeps us quiet, and only when the server agrees;
 *   - `hand_to_team` is the single action: it asks the server to pass THIS chat to a
 *     person. It can target nobody else and change nothing else.
 *
 * Every link a tool returns is recorded in `ctx.links`; services/rexa/guard.js refuses
 * a reply that carries any other link or a rupee amount no tool returned.
 */

const MAX_PRODUCTS = 5;
const MAX_ORDERS = 3;

// ── catalogue ───────────────────────────────────────────────────────────────

const STOCK_WORDS = {
  in: 'in stock',
  low: 'low stock (few left)',
  out: 'out of stock',
  backorder: 'on backorder (can be ordered now, ships when it is back in stock; no date known)',
};

const normLink = (l) => String(l).replace(/[.,;:!?…।*_~]+$/u, '').replace(/\/+$/, '').toLowerCase();

/** Sprocket's product rows (name, price, stock + a ref) → rows with the public link. */
function toCustomerProducts(out, refs, ctx) {
  const origin = storefrontOrigin();
  const hrefs = new Map(refs.list().map((r) => [r.key, r.href]));
  const products = (out.products || []).slice(0, MAX_PRODUCTS).map((p) => {
    const href = hrefs.get(p.ref);
    const link = origin && href ? `${origin}${href}` : null;
    // Already sent in this chat (owner 2026-12-16): no link again, so it cannot be repeated.
    const repeat = !!link && ctx.sentLinks?.has(normLink(link));
    if (link && !repeat) ctx.links.add(link);
    if (repeat) {
      return { name: p.name, alreadySentInThisChat: true, note: 'Already sent in this chat. Do not send it again; say "the one I sent above".' };
    }
    return {
      name: p.name,
      brand: p.brand,
      priceRupees: p.priceRupees,
      ...(p.mrpRupees ? { mrpRupees: p.mrpRupees } : {}),
      stock: STOCK_WORDS[p.stock] || 'ask the team',
      canBeOrderedNow: p.stock !== 'out',
      link,
    };
  });
  return {
    found: out.total ?? products.length,
    products,
    ...(products.length === 0 ? { note: 'Nothing in the catalogue matched. Say so, and offer to ask the team.' } : {}),
    ...(origin ? {} : { linkNote: 'Product links are unavailable right now. Do not write any link.' }),
  };
}

const squash = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const NAMED_FOR_CAR_NOTE = 'No product has a recorded fit for this car, but these are named for it, so they ARE listed. Never say nothing is listed for the car. Say our team confirms the fit before the customer buys.';

/**
 * Nothing is recorded as fitting this car. Some products are only NAMED for it (live
 * 2027-01-02: two XUV500 suspensions, and the AI said "no XUV500 products listed"): look
 * for the model in the product names before saying so.
 */
async function namedForCar(model, what, ctx) {
  const wanted = squash(model);
  if (wanted.length < 2) return null;
  const refs = new RefBook();
  const out = await searchProducts(null, { query: [model, what].filter(Boolean).join(' ').slice(0, 100) }, { refs, now: ctx.now });
  const products = (out.products || []).filter((p) => squash(p.name).includes(wanted));
  if (!products.length) return null;
  return { ...toCustomerProducts({ products, total: products.length }, refs, ctx), fitNote: NAMED_FOR_CAR_NOTE };
}

async function findProducts(input, ctx) {
  const refs = new RefBook();
  const out = await searchProducts(null, {
    query: input.query,
    ...(input.car_make ? { vehicle_make: input.car_make } : {}),
    ...(input.car_model ? { vehicle_model: input.car_model } : {}),
  }, { refs, now: ctx.now });
  if (!out.products?.length && input.car_model) {
    const named = await namedForCar(input.car_model, input.query, ctx);
    if (named) return named;
  }
  return toCustomerProducts(out, refs, ctx);
}

async function whatFitsMyCar(input, ctx) {
  const refs = new RefBook();
  const out = await vehicleFitment(null, {
    make: input.car_make, model: input.car_model, category: input.product_type,
  }, { refs, now: ctx.now });
  if (!out.products?.length && input.car_model) {
    const named = await namedForCar(input.car_model, input.product_type, ctx);
    if (named) return { car: out.vehicle, ...named };
  }
  return {
    car: out.vehicle,
    fitmentNote: 'Fitment is recorded by car make and model only, not by year or variant. If the year or variant matters, the team confirms before the customer buys.',
    ...toCustomerProducts(out, refs, ctx),
  };
}

// ── the sender's own orders ─────────────────────────────────────────────────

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

/** "AB-5ADAB5BF", "#5adab5bf", "5ADAB5BF" → "5ADAB5BF". */
const refTail = (s) => stripOrderPrefix(String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')).slice(-8);

function orderRow(o, ctx) {
  const parcels = (o.shipments || []).filter((s) => s.status !== 'lost').slice(0, 4).map((s) => {
    const link = s.trackingNumber ? trackOrderUrl(s.trackingNumber) : null;
    if (link) ctx.links.add(link);
    return {
      parcel: s.sequence,
      status: s.status,
      courier: scrub(s.carrier?.name, 40) || null,
      trackingNumber: s.trackingNumber || null,
      shippedOn: day(s.shippedAt),
      deliveredOn: day(s.deliveredAt),
      expectedBy: day(s.estimatedDelivery),
      trackingLink: link,
    };
  });
  // An order shipped before parcels existed carries one flat tracking number.
  if (parcels.length === 0 && o.trackingNumber) {
    const link = trackOrderUrl(o.trackingNumber);
    if (link) ctx.links.add(link);
    parcels.push({
      parcel: 1, status: o.status, courier: scrub(o.carrier?.name, 40) || null,
      trackingNumber: o.trackingNumber, deliveredOn: day(o.deliveredAt), expectedBy: day(o.estimatedDelivery), trackingLink: link,
    });
  }
  return {
    orderNumber: orderRef(o),
    placedOn: day(o.createdAt),
    status: ORDER_STATUS[o.status] || o.status,
    paid: o.paymentStatus === 'paid',
    items: (o.items || []).slice(0, 8).map((i) => ({ name: scrub(i.name, 80), quantity: i.quantity })),
    parcels,
  };
}

async function myOrders(input, ctx) {
  const orders = await orderRepository.findForDeliveryPhone(ctx.phone, 5);
  if (orders.length === 0) {
    return {
      found: 0,
      note: 'No order was placed with the phone number this customer is messaging from. Ask them to message from the number they used for the order, or hand over to the team. Do not look anywhere else.',
    };
  }
  const wanted = input.order_number ? refTail(input.order_number) : '';
  const mine = wanted ? orders.filter((o) => refTail(orderRef(o)) === wanted) : orders;
  if (wanted && mine.length === 0) {
    return {
      found: 0,
      note: 'That order number is not among the orders placed with this customer\'s phone number. Do not confirm or deny that it exists. Offer their own recent orders or hand over to the team.',
      theirOrderNumbers: orders.slice(0, MAX_ORDERS).map((o) => orderRef(o)),
    };
  }
  return { found: mine.length, orders: mine.slice(0, MAX_ORDERS).map((o) => orderRow(o, ctx)) };
}

// ── hand over to a person ───────────────────────────────────────────────────

/** Live 2027-01-02: the answer was written before this call, and only what follows it is sent. */
const WRITE_ALL = 'Nothing you wrote before this call was sent. Write the complete reply now, starting with the answer to what they asked.';

async function handToTeam(input, ctx) {
  // Recorded only. The reply service does the hand-over after the reply is checked.
  // Two in one reply ("will it fit, and can you fit it for me?"): the one that needs a
  // person most wins whatever the order; both summaries are kept. A discount pause ends
  // by itself, so it never hides a complaint or a refund.
  const next = { reason: input.reason, summary: scrub(input.summary, 300) };
  const prev = ctx.handoff;
  const weight = (r) => (SOFT_HANDOFF_REASONS.includes(r) ? 0 : r === 'discount' ? 1 : 2);
  const keepPrev = prev && weight(prev.reason) > weight(next.reason);
  ctx.handoff = {
    reason: keepPrev ? prev.reason : next.reason,
    summary: (prev && prev.summary !== next.summary ? `${prev.summary} ${next.summary}` : next.summary).slice(0, 300),
  };
  if (input.reason === 'business_offer') {
    return {
      ok: true,
      teamIsOpenNow: ctx.teamOpen,
      tellCustomer: 'Thank them for writing and say our team will look at the message. One short line, no products, no promise of a reply.',
    };
  }
  if (SOFT_HANDOFF_REASONS.includes(input.reason)) {
    return {
      ok: true,
      teamIsOpenNow: ctx.teamOpen,
      tellCustomer: 'Use the approved line for this case if your instructions have one; otherwise tell the customer in one short line that our team will check our inventory and confirm. Then keep helping: offer similar products from the catalogue with their links, or ask what else they need. Do not promise a time.',
      important: WRITE_ALL,
    };
  }
  return {
    ok: true,
    teamIsOpenNow: ctx.teamOpen,
    tellCustomer: ctx.teamOpen
      ? 'Use the approved line for this case if your instructions have one; otherwise tell the customer in one short line that a team member will reply to them here shortly. Do not promise a time.'
      : 'Use the approved line for this case if your instructions have one, plus when the team is back; otherwise tell the customer in one short line that the team is closed right now and a team member will reply here when they are back. Do not promise a time.',
    important: `${WRITE_ALL} You stop answering this chat after this reply, so ask no question unless it is in the approved line: nobody would read the answer until a salesperson is free.`,
  };
}

/** The server decides whether silence is allowed (noReplyNeeded.js), never the model alone. */
function noReply(_input, ctx) {
  if (!ctx.mayStaySilent) return { ok: false, important: 'This message needs an answer. Write the reply now.' };
  ctx.noReply = true;
  return { ok: true, important: 'Nothing will be sent. Write nothing more.' };
}

// ── definitions ─────────────────────────────────────────────────────────────

const str = (max) => ({ type: 'string', maxLength: max });

/** Fixed order and wording: the tools are the start of the cached prompt prefix. */
export const REXA_TOOL_DEFS = Object.freeze([
  {
    name: 'find_products',
    description: 'Search the live catalogue. Returns real product names, the current price in rupees, stock (in stock / low stock / out of stock) and the product\'s link on the website. Optional car_make / car_model limit results to products recorded as fitting that car. This is the ONLY source of products, prices, stock and product links.',
    input_schema: {
      type: 'object',
      properties: { query: str(100), car_make: str(40), car_model: str(40) },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'what_fits_my_car',
    description: 'Products in the catalogue recorded as fitting a car, e.g. car_make "Mahindra", car_model "Thar". Optional product_type narrows it ("seat covers", "lights", "floor mats"). Fitment is recorded by make and model only, not by year or variant.',
    input_schema: {
      type: 'object',
      properties: { car_make: str(40), car_model: str(40), product_type: str(60) },
      required: ['car_make'],
      additionalProperties: false,
    },
  },
  {
    name: 'my_orders',
    description: 'The recent orders placed with the phone number this customer is messaging from: order number, date, status, items, courier, tracking number and tracking link. It cannot look up any other phone number. Optional order_number picks one of THEIR orders.',
    input_schema: {
      type: 'object',
      properties: { order_number: str(40) },
      additionalProperties: false,
    },
  },
  {
    name: 'hand_to_team',
    description: 'Pass this chat to a person in the team. Use it when the customer asks for a person or for a discount or better price, has a complaint, a refund, return, cancellation or payment problem, a bulk or business order, a fitting or custom job, or when you are not sure. For a product that is not in the catalogue, or a fit the catalogue cannot confirm, use reason product_enquiry: the team checks our inventory and you KEEP helping the customer with anything else. For someone selling to us or offering a service, use reason business_offer. After calling it, tell the customer what the result says.',
    input_schema: {
      type: 'object',
      properties: {
        reason: { type: 'string', enum: MODEL_HANDOFF_REASONS },
        summary: str(300),
      },
      required: ['reason', 'summary'],
      additionalProperties: false,
    },
  },
  {
    name: 'no_reply_needed',
    description: 'Send nothing. Use it only when the customer\'s message ends the conversation or just accepts what was said ("will discuss at home and tell you", "noted, will come on Saturday"), and our last message asked them nothing. Never for a question, a request, a complaint, or a customer waiting for something from us.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
].map((t) => ({ ...t, eager_input_streaming: true })));

const RUNNERS = {
  find_products: findProducts,
  what_fits_my_car: whatFitsMyCar,
  my_orders: myOrders,
  hand_to_team: handToTeam,
  no_reply_needed: noReply,
};

/** Checks a tool input against its schema. Null when it does not fit. */
export function validateRexaInput(name, input, defs = REXA_TOOL_DEFS) {
  const def = defs.find((t) => t.name === name);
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

/**
 * A fresh per-reply context. `phone` is the sender (from the webhook) and is the only
 * identity any tool acts on.
 */
export const newToolContext = ({ phone, teamOpen, now = new Date(), sentLinks = [] }) => ({
  phone, teamOpen, now,
  // Links already sent to this customer in this chat (normalised): products behind them
  // come back marked alreadySentInThisChat, with no link.
  sentLinks: new Set([...sentLinks].map(normLink)),
  links: new Set(), // every link a tool returned this reply
  results: [], // every tool result's JSON this reply (the guard reads the amounts)
  used: [], // tool names, for the staff view
  handoff: null,
  mayStaySilent: false, // set by the reply job
  noReply: false,
});

/**
 * Runs one tool for the sender in `ctx`. Bad input, or a tool that is not in `defs` (the
 * tools this channel may use) → an error result, never a throw.
 */
export async function runRexaTool(name, input, ctx, defs = REXA_TOOL_DEFS) {
  const run = RUNNERS[name];
  if (!run) return { content: JSON.stringify({ error: 'unknown tool' }), isError: true };
  const clean = validateRexaInput(name, input, defs);
  if (!clean) return { content: JSON.stringify({ INVALID_JSON: JSON.stringify(input ?? null) }), isError: true };
  const content = JSON.stringify(await run(clean, ctx));
  ctx.used.push(name);
  ctx.results.push(content);
  return { content };
}
