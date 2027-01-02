/**
 * Automatic team-chat posts for business events.
 *
 * ── ONE RULE ────────────────────────────────────────────────────────────────────
 * Each event is posted once, in the space of the team that owns the NEXT step of
 * the order workflow (services/teamWorkflowService.js), and the text names who
 * must act. A team space is private to that team (chatService.canAccess), so a
 * post in the wrong space is not merely misplaced — the people it addresses
 * cannot see it. That is how "out of stock, Sales: ask the customer" once sat in
 * #procurement where no salesperson could read it.
 *
 *   event                         space          who acts next
 *   paid order                    #procurement   procurement — stock check
 *   out of stock                  #sales         the order's seller (website order: #marketing, its head)
 *   ordered from supplier         #sales         the seller — tell the customer
 *   customer will wait            #procurement   procurement — source it
 *   refund requested              #accounts      accounts — approve or send back
 *   refund sent back              #sales         the seller — follow up
 *   refund sent (out of stock)    #sales         the seller — tell the customer
 *   refund could not be sent      #accounts      accounts — retry it from the team panel
 *   refund failed at the gateway  #accounts      accounts or an admin — retry it
 *   shipped                       #operations    operations — follow to delivery
 *   delivered                     #sales         the seller — close the loop
 *   delivery details corrected    #procurement   procurement — use the new ones when packing
 *   ship before payment approved  #procurement   procurement — stock check; and #sales, the seller who asked
 *   supplier change reviewed      #procurement   whoever made the change — go on, or sort it out
 *   B2B / B2C approved, changed   #sales         the seller — so they know what the order is now
 *   order cancelled               #procurement   procurement — stop sourcing
 *   consultation request          #sales         sales — follow up
 *   partner application           #sales         sales — call the garage / dealer
 *
 *   RETURNS (job `post-return-update`, services/returnService.js):
 *   return raised                 #operations    operations — check the evidence (1 day)
 *   return raised on the website  #marketing     the marketing head — call the customer
 *   return approved / rejected    #sales         the seller — tell the customer
 *   return goes to the supplier   #procurement   procurement — arrange the pickup
 *   two pickups failed            #sales         the seller — the return was cancelled
 *   passed inspection             #accounts      accounts — send the refund
 *   failed inspection             #sales         the seller — tell the customer
 *   supplier claim opened         #procurement   procurement — contact the supplier
 *   supplier promised money       #accounts      accounts — confirm when it arrives
 *   refund sent                   #sales         the seller — tell the customer
 *
 * WEBSITE ORDERS (no seller): every "tell / call the customer" post above that
 * says #sales goes to #marketing, @-mentioning the marketing head — except
 * "ordered from supplier" and "delivered", which are courtesy notes. There is
 * no sales head, and sales cannot open a website order (customerSide()).
 *
 * #company is never used: it is for people, not for the order feed.
 *
 * ── HOW THEY ARRIVE ─────────────────────────────────────────────────────────────
 * Events that already had an email ride that email's notification job: the job
 * finishes its email, then posts here. Workflow steps with no email use one
 * chat-only job, `post-team-chat-update`. Either way nothing is hooked into
 * checkout, payment or order code, and if chat is down the business event is
 * unaffected.
 *
 * ── IDEMPOTENCY ─────────────────────────────────────────────────────────────────
 * BullMQ retries jobs, so every post carries a key. Where an event can genuinely
 * happen twice (an item goes out of stock, is found, then goes out again) the key
 * includes the queue job id: a retry of one job reuses its id and posts once,
 * while a second real event is a second job and posts again.
 *
 * ── THREADS ─────────────────────────────────────────────────────────────────────
 * Each order is one thread per space. In #sales an order's out-of-stock alert
 * starts it; "ordered from supplier", "refund sent back" and "delivered" reply
 * under it, and people discuss the order in the same thread.
 *
 * ── MENTIONS ────────────────────────────────────────────────────────────────────
 * A post that needs one person (the seller on the order) @-mentions them, which
 * highlights it for them and lists it under their mentions. System posts never
 * email a mention: the event's own email has already gone to the same people.
 */
import { postSystemMessage } from './chatService.js';
import orderRepository from '../repositories/orderRepository.js';
import userRepository from '../repositories/userRepository.js';
import consultationRepository from '../repositories/consultationRepository.js';
import { loadPartnerApplication } from './partnerApplicationService.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import { orderNumber } from './invoiceService.js';
import { variantDisplayName } from '../utils/orderLines.js';

const SPACE = Object.freeze({
  sales: 'team:sales',
  procurement: 'team:procurement',
  accounts: 'team:accounts',
  operations: 'team:operations',
  marketing: 'team:marketing',
});

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

const customerOf = (order) => order?.shippingAddress?.fullName || order?.user?.name || 'the customer';

/** The item line an event is about, by its id within the order. */
const itemName = (order, itemId) => {
  const item = (order?.items || []).find((i) => idOf(i._id) === String(itemId));
  return item ? variantDisplayName(item.name, item.variantLabel) : 'an item';
};

const soldBy = (order) => (order?.salesUser ? `sold by ${order.salesUser.name || 'the sales team'}` : 'website order');

/** Idempotency key: per event, plus the job id when the event can recur. */
const keyOf = (base, jobId) => (jobId ? `${base}-job-${jobId}` : base);

/**
 * Who on sales answers for this order: its seller, or — for a seller who has
 * since left (or a website order's courtesy notes) — the sales heads. Mirrors teamWorkflowService's
 * `can.decide`, so the person mentioned is a person who can act.
 */
async function salesOwners(order) {
  const people = await userRepository.findChatUsers();
  const sales = people.filter((u) => u.role === 'staff' && u.staff?.team === 'sales');
  const seller = order?.salesUser && sales.find((u) => idOf(u) === idOf(order.salesUser));
  return seller ? [seller] : sales.filter((u) => u.staff?.isHead);
}

/**
 * Who talks to the customer about this order, and where. A seller's order: its
 * seller (or the sales heads) in #sales. A website order has no seller — and
 * there is no sales head — so its marketing head (owner, 2026-12-05; teamWorkflowService
 * can.decide, returnService can.website) in #marketing, which sales cannot read and
 * marketing can. `fallback` names the team when nobody fits.
 */
async function customerSide(order) {
  if (order?.salesUser) return { space: SPACE.sales, owners: await salesOwners(order), fallback: 'GTM' };
  const people = await userRepository.findChatUsers();
  const heads = people.filter((u) => u.role === 'staff' && u.staff?.team === 'marketing' && u.staff?.isHead);
  return { space: SPACE.marketing, owners: heads, fallback: 'Marketing head' };
}

const admins = async () => (await userRepository.findChatUsers()).filter((u) => u.role === 'admin');

/** "@Sam" / "@Sana @Ravi" — the names chat highlights, or a fallback when nobody fits. */
const address = (people, fallback) => (people.length ? people.map((u) => `@${u.name}`).join(' ') : fallback);

const loadOrder = (orderId) => orderRepository.findForWorkflow(orderId);

/**
 * Shared shape for an order post. Every update about one order in one space is
 * one thread (`threadOrder`): the first starts it, the rest reply to it, and a
 * reply brings the thread back to the bottom of the space.
 */
const orderPost = (order, { space, key, text, mention = [] }) => ({
  space, key, text, orderIds: [idOf(order._id)], mentions: mention.map(idOf), threadOrder: idOf(order._id),
});

/**
 * jobName → how it becomes a chat post. Each returns null when there is nothing
 * worth saying (record gone, order never reached the teams), and never throws on
 * a missing record.
 */
const UPDATES = {
  // Paid (website, payment link or sales panel — all three enqueue this). The
  // workflow starts with a stock check, which is procurement's.
  'send-staff-sales-paid-alert': async ({ orderId }) => {
    const order = await loadOrder(orderId);
    if (!order) return null;
    return orderPost(order, {
      space: SPACE.procurement,
      key: `order-paid-${orderId}`,
      text: `🟢 Paid order ${orderNumber(order)} — ${inr(order.totalAmount)} — ${customerOf(order)} (${soldBy(order)}). Procurement: please check stock.`,
    });
  },

  // Shipping before the customer pays (services/payLaterService.js). No "paid" post comes
  // for these, so procurement hears here that the order is theirs. Once per order.
  'send-staff-pay-later-approved-alert': async ({ orderId }) => {
    const order = await loadOrder(orderId);
    if (!order) return null;
    return orderPost(order, {
      space: SPACE.procurement,
      key: `pay-later-approved-${orderId}`,
      text: `🟢 Ship before payment: ${orderNumber(order)} — ${inr(order.totalAmount)}, NOT paid yet — ${customerOf(order)} (${soldBy(order)}). Procurement: please check stock and ship as usual.`,
    });
  },

  // Procurement could not source a line. Only sales may record the customer's answer.
  'send-team-out-of-stock-alert': async ({ orderId, itemId }, { jobId }) => {
    const order = await loadOrder(orderId);
    if (!order) return null;
    const { space, owners, fallback } = await customerSide(order);
    return orderPost(order, {
      space,
      key: keyOf(`out-of-stock-${orderId}-${itemId}`, jobId),
      mention: owners,
      text: `🟠 Out of stock on ${orderNumber(order)} — ${itemName(order, itemId)}. ${address(owners, fallback)}: ask ${customerOf(order)} whether they will wait or want a refund.`,
    });
  },

  // Sales recorded "refund". Accounts approves or sends it back.
  'send-team-refund-requested-alert': async ({ orderId, itemId }, { jobId }) => {
    const order = await loadOrder(orderId);
    if (!order) return null;
    return orderPost(order, {
      space: SPACE.accounts,
      key: keyOf(`refund-requested-${orderId}-${itemId}`, jobId),
      text: `🔴 Refund requested on ${orderNumber(order)} — ${itemName(order, itemId)} — ${customerOf(order)}. Accounts: please approve or send it back.`,
    });
  },

  // Legacy: approvals used to wait for an admin to pay. Accounts now sends the refund
  // itself, so nothing enqueues this any more; kept so jobs already queued still run.
  'send-admin-team-refund-ready-alert': async ({ orderId, itemId }, { jobId }) => {
    const order = await loadOrder(orderId);
    if (!order) return null;
    const people = await admins();
    return orderPost(order, {
      space: SPACE.accounts,
      key: keyOf(`refund-approved-${orderId}-${itemId}`, jobId),
      mention: people,
      text: `✅ Refund approved on ${orderNumber(order)} — ${itemName(order, itemId)}. ${address(people, 'Admin')}: please pay it from Admin → Refunds.`,
    });
  },

  // The gateway rejected a refund: the customer is still owed money.
  'send-admin-refund-failed-alert': async ({ orderId }, { jobId }) => {
    const order = await loadOrder(orderId);
    if (!order) return null;
    const people = await admins();
    return orderPost(order, {
      space: SPACE.accounts,
      key: keyOf(`refund-failed-${orderId}`, jobId),
      mention: people,
      text: `⚠️ Refund FAILED at the payment gateway on ${orderNumber(order)} — ${customerOf(order)} is still owed money. Accounts (or ${address(people, 'Admin')}): please retry it from the order in the team panel or Admin → Refunds.`,
    });
  },

  // The supplier (or our own warehouse) has dispatched. Operations follows the parcel from here.
  'send-team-shipped-alert': async ({ orderId, shipmentId, fromWarehouse = false }) => {
    const order = await loadOrder(orderId);
    if (!order) return null;
    const parcel = (order.shipments || []).find((s) => idOf(s._id) === String(shipmentId));
    const detail = [parcel?.carrier?.name, parcel?.trackingNumber].filter(Boolean).join(' · ') || 'no tracking yet';
    return orderPost(order, {
      space: SPACE.operations,
      key: `shipped-${orderId}-${shipmentId}`,
      text: `📦 Shipped ${orderNumber(order)}${parcel?.sequence ? ` (parcel ${parcel.sequence})` : ''}${fromWarehouse ? ' from our warehouse' : ''} — ${detail}. Operations: please follow it to delivery.`,
    });
  },

  // A human cancelled the order. Only worth a post once the teams were working it.
  'send-admin-order-cancelled-alert': async ({ orderId }) => {
    const order = await loadOrder(orderId);
    if (!order?.workflow?.enteredAt) return null;
    return orderPost(order, {
      space: SPACE.procurement,
      key: `order-cancelled-${orderId}`,
      text: `⛔ Order ${orderNumber(order)} was cancelled — ${customerOf(order)}. Procurement: stop any supplier order for it.`,
    });
  },

  // A new enquiry from the website.
  'send-admin-consultation-alert': async ({ consultationId }) => {
    const lead = await consultationRepository.findById(consultationId);
    if (!lead) return null;
    const car = lead.vehicleNumber ? ` · ${lead.vehicleNumber}` : '';
    return {
      space: SPACE.sales,
      key: `lead-${consultationId}`,
      text: `💬 New consultation request from ${lead.name}${car}. GTM: please follow up.`,
    };
  },

  // A garage / dealer applied on /partnership (already on the GTM leads sheet).
  'send-admin-partner-application-alert': async ({ leadId, submissionId }) => {
    const app = await loadPartnerApplication({ leadId, submissionId });
    if (!app) return null;
    const where = app.city ? ` · ${app.city}` : '';
    return {
      space: SPACE.sales,
      key: `partner-app-${submissionId || leadId}`,
      text: `🤝 New partner application — ${app.businessName} (${app.businessTypeLabel})${where}, contact ${app.name} ${app.phone}. GTM: please call them; it is on the leads sheet.`,
    };
  },
};

/**
 * Workflow steps that send no email, delivered by the chat-only job
 * `post-team-chat-update` ({ event, orderId, itemId?, by?, supplier?, note? }).
 */
const WORKFLOW_EVENTS = {
  // Procurement ordered it from a supplier — the customer will want to know.
  ordered: async (order, { itemId, supplier, by }, { jobId }) => {
    const owners = await salesOwners(order);
    return orderPost(order, {
      space: SPACE.sales,
      key: keyOf(`ordered-${idOf(order._id)}-${itemId}`, jobId),
      mention: owners,
      text: `🟡 ${orderNumber(order)} — ${itemName(order, itemId)} ordered from ${supplier || 'the supplier'}${by ? ` by ${by}` : ''}. ${address(owners, 'GTM')}: let ${customerOf(order)} know it is on the way to us.`,
    });
  },

  // The customer chose to wait: the line is back in procurement's stock check.
  customer_waits: async (order, { itemId, by }, { jobId }) => orderPost(order, {
    space: SPACE.procurement,
    key: keyOf(`customer-waits-${idOf(order._id)}-${itemId}`, jobId),
    text: `⏳ ${customerOf(order)} will wait for ${itemName(order, itemId)} on ${orderNumber(order)}${by ? ` (recorded by ${by})` : ''}. Procurement: please source it when it is back.`,
  }),

  // The seller (or the admin) corrected the name, number or street before dispatch.
  address_changed: async (order, { by }, { jobId }) => orderPost(order, {
    space: SPACE.procurement,
    key: keyOf(`address-changed-${idOf(order._id)}`, jobId),
    text: `📍 Delivery details changed on ${orderNumber(order)}${by ? ` by ${by}` : ''}. Procurement: please open the order and use the new ones, and tell any supplier who sends it straight to the customer.`,
  }),

  // The marketing head put another product in an out-of-stock one's place (customer agreed).
  product_changed: async (order, { itemId, by, note }, { jobId }) => orderPost(order, {
    space: SPACE.procurement,
    key: keyOf(`product-changed-${idOf(order._id)}-${itemId}`, jobId),
    text: `🔁 Product changed on ${orderNumber(order)}${by ? ` by ${by}` : ''}: ${note}. The customer agreed. Procurement: do not buy the old one; please check stock for the new one.`,
  }),
  product_change_unpaid: async (order, { itemId, by, note }, { jobId }) => orderPost(order, {
    space: SPACE.procurement,
    key: keyOf(`product-change-unpaid-${idOf(order._id)}-${itemId}`, jobId),
    text: `🔁 Product changed on ${orderNumber(order)}${by ? ` by ${by}` : ''}: ${note}. Procurement: do not buy anything yet. The customer pays the difference first, and we will tell you here.`,
  }),
  product_change_paid: async (order, { itemId, note }, { jobId }) => orderPost(order, {
    space: SPACE.procurement,
    key: keyOf(`product-change-paid-${idOf(order._id)}-${itemId}`, jobId),
    text: `✅ ${customerOf(order)} paid the difference${note ? ` (${note})` : ''} on ${orderNumber(order)}. Procurement: please check stock for ${itemName(order, itemId)}.`,
  }),
  product_change_undone: async (order, { itemId, by, note }, { jobId }) => orderPost(order, {
    space: SPACE.procurement,
    key: keyOf(`product-change-undone-${idOf(order._id)}-${itemId}`, jobId),
    text: `↩️ The product change on ${orderNumber(order)} was taken back${by ? ` by ${by}` : ''}. The item is ${itemName(order, itemId)} again and waits for the customer's answer${note ? `. Reason: “${String(note).slice(0, 200)}”` : ''}.`,
  }),
  // What Accounts has to do about it: approve money, note a price given away, replace an invoice.
  product_change_accounts: async (order, { itemId, by, note }, { jobId }) => orderPost(order, {
    space: SPACE.accounts,
    key: keyOf(`product-change-accounts-${idOf(order._id)}-${itemId}`, jobId),
    text: `🧾 Product changed on ${orderNumber(order)}${by ? ` by ${by}` : ''}. Accounts: ${note}`,
  }),

  // Accounts sent the refund back with a reason.
  refund_rejected: async (order, { itemId, by, note }, { jobId }) => {
    const { space, owners, fallback } = await customerSide(order);
    const reason = String(note || '').trim().slice(0, 300);
    return orderPost(order, {
      space,
      key: keyOf(`refund-rejected-${idOf(order._id)}-${itemId}`, jobId),
      mention: owners,
      text: `↩️ Accounts${by ? ` (${by})` : ''} sent back the refund on ${orderNumber(order)} — ${itemName(order, itemId)}${reason ? `: “${reason}”` : ''}. ${address(owners, fallback)}: please follow up with ${customerOf(order)}.`,
    });
  },

  // Accounts approved an out-of-stock refund and it went to Razorpay.
  refund_sent: async (order, { itemId, by, note }, { jobId }) => {
    const { space, owners, fallback } = await customerSide(order);
    const detail = String(note || '').trim().slice(0, 200);
    return orderPost(order, {
      space,
      key: keyOf(`refund-sent-${idOf(order._id)}-${itemId || 'order'}`, jobId),
      mention: owners,
      text: `💸 Refund sent on ${orderNumber(order)}${itemId ? ` — ${itemName(order, itemId)}` : ''}${by ? ` by ${by}` : ''}${detail ? ` (${detail})` : ''}. ${address(owners, fallback)}: let ${customerOf(order)} know — it usually takes 5–9 business days.`,
    });
  },

  // The send was refused (gateway down, nothing captured…): the customer is still owed.
  refund_send_failed: async (order, { itemId, by, note }, { jobId }) => {
    const reason = String(note || '').trim().slice(0, 300);
    return orderPost(order, {
      space: SPACE.accounts,
      key: keyOf(`refund-send-failed-${idOf(order._id)}-${itemId || 'order'}`, jobId),
      text: `⚠️ The refund on ${orderNumber(order)}${itemId ? ` — ${itemName(order, itemId)}` : ''} was approved${by ? ` by ${by}` : ''} but could not be sent${reason ? `: “${reason}”` : ''}. Accounts: please retry it from the order in the team panel.`,
    });
  },

  // Accounts answered procurement's supplier change. Reviewed once per change, so the part is the key.
  supplier_change_reviewed: (order, { itemId, partId, approved, from, to, note, userId, by }) => orderPost(order, {
    space: SPACE.procurement,
    key: `supplier-change-reviewed-${partId}`,
    mention: userId ? [userId] : [],
    text: `${approved ? '✅' : '⛔'} ${by || 'Accounts'} ${approved ? 'approved' : 'rejected'} the supplier change on ${orderNumber(order)} — ${itemName(order, itemId)}: ${from || 'no supplier'} → ${to || 'the new supplier'}${!approved && note ? `. Reason: “${String(note).slice(0, 300)}”` : ''}. ${approved
      ? 'Procurement: please continue with the new supplier.'
      : 'Procurement: please sort it out. The new supplier stays on the order until you change it.'}`,
  }),

  // Accounts / the admin decided what kind of sale it is. Approved once; a change carries its number.
  sales_type_approved: async (order, { type, by }) => {
    const owners = await salesOwners(order);
    return orderPost(order, {
      space: SPACE.sales,
      key: `sales-type-approved-${idOf(order._id)}`,
      mention: owners,
      text: `✅ ${by || 'Accounts'} approved ${orderNumber(order)} as ${type}. ${address(owners, 'GTM')}: nothing to do.`,
    });
  },
  sales_type_changed: async (order, { from, type, by, note, change }) => {
    const owners = await salesOwners(order);
    return orderPost(order, {
      space: SPACE.sales,
      key: `sales-type-changed-${idOf(order._id)}-${change}`,
      mention: owners,
      text: `🔁 ${by || 'Accounts'} changed ${orderNumber(order)} from ${from} to ${type}. Reason: “${String(note || '').slice(0, 300)}”. The amount did not change. ${address(owners, 'GTM')}: please check it with ${customerOf(order)} if needed.`,
    });
  },
  // The seller's half of "ship before payment"; procurement is told by the email's own job.
  pay_later_approved: async (order, { by }) => {
    const owners = await salesOwners(order);
    return orderPost(order, {
      space: SPACE.sales,
      key: `pay-later-approved-sales-${idOf(order._id)}`,
      mention: owners,
      text: `✅ ${by || 'The admin'} let ${orderNumber(order)} ship before payment. ${address(owners, 'GTM')}: please collect the payment from ${customerOf(order)} after it is dispatched. No link is sent by itself.`,
    });
  },

  // Operations confirmed delivery.
  delivered: async (order, { by }, { jobId }) => {
    const owners = await salesOwners(order);
    return orderPost(order, {
      space: SPACE.sales,
      key: keyOf(`delivered-${idOf(order._id)}`, jobId),
      mention: owners,
      text: `🏁 Delivered ${orderNumber(order)} — ${customerOf(order)}${by ? ` (confirmed by ${by})` : ''}. ${address(owners, 'GTM')}: a good moment to check they are happy.`,
    });
  },
};

/**
 * Return steps, delivered by the chat-only job `post-return-update` ({ event, returnId }).
 * One thread per order per space, like every order update.
 */
export const RETURN_CHAT_JOB = 'post-return-update';

const returnItems = (rr) => (rr.items || [])
  .map((i) => `${variantDisplayName(i.product?.name || i.name, i.variantLabel)}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`)
  .join(', ') || 'items';
const returnTag = (rr) => `return ${idOf(rr._id).slice(-8).toUpperCase()}`;

const RETURN_EVENTS = {
  raised_ops: (order, rr) => orderPost(order, {
    space: SPACE.operations,
    key: `return-raised-${idOf(rr._id)}`,
    text: `↩️ New ${returnTag(rr)} on ${orderNumber(order)} — ${returnItems(rr)} — ${customerOf(order)}. Operations: check the photos today.`,
  }),
  raised_sales: async (order, rr) => {
    const { space, owners, fallback } = await customerSide(order);
    return orderPost(order, {
      space,
      key: `return-raised-sales-${idOf(rr._id)}`,
      mention: owners,
      text: `↩️ ${customerOf(order)} asked to return ${returnItems(rr)} on ${orderNumber(order)} (website). ${address(owners, fallback)}: please call them.`,
    });
  },
  approved: async (order, rr) => {
    const { space, owners, fallback } = await customerSide(order);
    const where = rr.destination?.kind === 'supplier' ? `straight to ${rr.destination.supplierName}` : 'to our warehouse';
    return orderPost(order, {
      space,
      key: `return-approved-${idOf(rr._id)}`,
      mention: owners,
      text: `✅ ${returnTag(rr)} on ${orderNumber(order)} approved — pickup ${where}. ${address(owners, fallback)}: let ${customerOf(order)} know.`,
    });
  },
  rejected: async (order, rr) => {
    const { space, owners, fallback } = await customerSide(order);
    return orderPost(order, {
      space,
      key: `return-rejected-${idOf(rr._id)}`,
      mention: owners,
      text: `⛔ ${returnTag(rr)} on ${orderNumber(order)} rejected — ${rr.rejectionReason || 'see the return'}. ${address(owners, fallback)}: please call ${customerOf(order)}.`,
    });
  },
  supplier_pickup: (order, rr) => orderPost(order, {
    space: SPACE.procurement,
    key: `return-supplier-pickup-${idOf(rr._id)}`,
    text: `🚚 ${returnTag(rr)} on ${orderNumber(order)} goes straight to ${rr.destination?.supplierName || 'the supplier'} — ${returnItems(rr)}. Procurement: arrange the pickup.`,
  }),
  pickup_cancelled: async (order, rr) => {
    const { space, owners, fallback } = await customerSide(order);
    return orderPost(order, {
      space,
      key: `return-pickup-cancelled-${idOf(rr._id)}`,
      mention: owners,
      text: `⚠️ ${returnTag(rr)} on ${orderNumber(order)} was cancelled after two failed pickups. ${address(owners, fallback)}: please call ${customerOf(order)}.`,
    });
  },
  inspected_pass: (order, rr) => orderPost(order, {
    space: SPACE.accounts,
    key: `return-passed-${idOf(rr._id)}`,
    text: `🧾 ${returnTag(rr)} on ${orderNumber(order)} passed inspection — ${returnItems(rr)}. Accounts: please send the refund from Return refunds.`,
  }),
  inspected_fail: async (order, rr) => {
    const { space, owners, fallback } = await customerSide(order);
    return orderPost(order, {
      space,
      key: `return-failed-${idOf(rr._id)}`,
      mention: owners,
      text: `⛔ ${returnTag(rr)} on ${orderNumber(order)} failed inspection — ${rr.inspection?.notes || 'see the return'}. ${address(owners, fallback)}: please call ${customerOf(order)}.`,
    });
  },
  supplier_claim_opened: (order, rr) => orderPost(order, {
    space: SPACE.procurement,
    key: `return-claim-${idOf(rr._id)}`,
    text: `📮 ${returnTag(rr)} on ${orderNumber(order)}: claim from ${(rr.supplierClaims || []).map((c) => c.supplierName).join(', ') || 'the supplier'}. Procurement: please contact them.`,
  }),
  settlement_promised: (order, rr, { claimId }) => {
    const claim = (rr.supplierClaims || []).find((c) => idOf(c._id) === String(claimId));
    if (!claim) return null;
    const amount = claim.settlement?.amountPaise ? ` ${inr(claim.settlement.amountPaise / 100)}` : '';
    return orderPost(order, {
      space: SPACE.accounts,
      key: `return-promised-${idOf(rr._id)}-${claimId}`,
      text: `💰 ${claim.supplierName} promised${amount} (${String(claim.settlement?.kind || '').replace('_', ' ')}) for ${returnTag(rr)} on ${orderNumber(order)}. Accounts: confirm it when it arrives.`,
    });
  },
  /*
    Bank-transfer refunds the admin pays (services/returnPayoutService.js). Never the
    bank details — chat posts push to phones: only the amount, the return and the order.
    Can recur (edit, resend), so keyed by the job.
  */
  payout_requested: async (order, rr, { amount }, { jobId }) => {
    const admins = (await userRepository.findChatUsers()).filter((u) => u.role === 'admin');
    return orderPost(order, {
      space: SPACE.accounts,
      key: keyOf(`return-payout-${idOf(rr._id)}`, jobId),
      mention: admins,
      text: `🏦 Refund${amount ? ` of ${inr(amount)}` : ''} for ${returnTag(rr)} on ${orderNumber(order)} (${customerOf(order)}) is waiting for the admin to pay by bank transfer. Admin: Returns workflow → Refunds to pay.`,
    });
  },
  payout_edited: (order, rr, _data, { jobId }) => orderPost(order, {
    space: SPACE.accounts,
    key: keyOf(`return-payout-edited-${idOf(rr._id)}`, jobId),
    text: `✏️ The bank details for the refund on ${returnTag(rr)} (${orderNumber(order)}) were changed before payment. Admin: check them again before paying.`,
  }),
  payout_cancelled: (order, rr, _data, { jobId }) => orderPost(order, {
    space: SPACE.accounts,
    key: keyOf(`return-payout-cancelled-${idOf(rr._id)}`, jobId),
    text: `↩️ The bank-transfer refund request on ${returnTag(rr)} (${orderNumber(order)}) was cancelled — nothing to pay.`,
  }),
  payout_rejected: (order, rr, { requesterId }, { jobId }) => orderPost(order, {
    space: SPACE.accounts,
    key: keyOf(`return-payout-rejected-${idOf(rr._id)}`, jobId),
    mention: requesterId ? [requesterId] : [],
    text: `⛔ The admin sent back the refund on ${returnTag(rr)} (${orderNumber(order)}). Accounts: open Refunds → Returned items to see why and resend it.`,
  }),
  // Can recur: a withdrawn offline record can be refunded again — keyed by the job.
  refunded: async (order, rr, _data, { jobId }) => {
    const { space, owners, fallback } = await customerSide(order);
    return orderPost(order, {
      space,
      key: keyOf(`return-refunded-${idOf(rr._id)}`, jobId),
      mention: owners,
      text: `💸 Refund of ${inr(rr.refund?.finalAmount)} sent for ${returnTag(rr)} on ${orderNumber(order)}. ${address(owners, fallback)}: let ${customerOf(order)} know.`,
    });
  },
};
export const RETURN_CHAT_EVENTS = Object.freeze(Object.keys(RETURN_EVENTS));

UPDATES[RETURN_CHAT_JOB] = async (data, ctx) => {
  const build = RETURN_EVENTS[data?.event];
  if (!build) return null;
  const rr = await returnRequestRepository.findById(data.returnId).populate('items.product', 'name').lean();
  if (!rr) return null;
  const order = await loadOrder(rr.order);
  if (!order) return null;
  return build(order, rr, data, ctx);
};

export const WORKFLOW_CHAT_JOB = 'post-team-chat-update';
export const WORKFLOW_CHAT_EVENTS = Object.freeze(Object.keys(WORKFLOW_EVENTS));

UPDATES[WORKFLOW_CHAT_JOB] = async (data, ctx) => {
  const build = WORKFLOW_EVENTS[data?.event];
  if (!build) return null;
  const order = await loadOrder(data.orderId);
  if (!order) return null;
  return build(order, data, ctx);
};

/** Every space an automatic update may post into — #company is deliberately absent. */
export const UPDATE_SPACES = Object.freeze(Object.values(SPACE));

/** Job names that produce a chat post — cheap check before doing any work. */
export const hasChatUpdate = (jobName) => Object.hasOwn(UPDATES, jobName);

/**
 * Post the chat line for a finished notification job.
 * Always resolves; failures are logged and swallowed so the job still succeeds.
 *
 * @param {string} jobName
 * @param {object} data     the job's data
 * @param {{ jobId?: string|number }} ctx  the queue job id, for events that can recur
 */
export async function postBusinessUpdate(jobName, data = {}, { jobId } = {}) {
  const build = UPDATES[jobName];
  if (!build) return null;
  try {
    const update = await build(data, { jobId: jobId == null ? undefined : String(jobId) });
    if (!update) return null;
    if (!UPDATE_SPACES.includes(update.space)) {
      // A programming error, not a runtime condition: #company stays for people.
      throw new Error(`refusing automatic post to ${update.space}`);
    }
    return await postSystemMessage(update.space, update.text, {
      key: update.key, orderIds: update.orderIds, mentions: update.mentions, threadOrder: update.threadOrder,
    });
  } catch (err) {
    console.error(`[chat] business update for ${jobName} failed (ignored):`, err.message);
    return null;
  }
}
