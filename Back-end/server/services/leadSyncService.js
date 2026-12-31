/**
 * leadSyncService — the ONLY writer that maps lead sources onto Lead documents.
 *
 * Centralising every source→Lead and Lead→source write here is what keeps the
 * bidirectional status mirror (Lead ↔ Consultation) from looping or drifting:
 * there is exactly one status-change path (`applyLeadStatus`) and it only writes
 * the source table when the mapped value actually differs.
 *
 * All methods are best-effort by design — a CRM sync failure must never break the
 * originating flow (placing an order, submitting a consultation). Callers wrap in
 * `safeSync(...)`; the hourly/daily sweeps reconcile anything a lost update drops.
 */

import leadRepository from '../repositories/leadRepository.js';
import consultationRepository from '../repositories/consultationRepository.js';
import userRepository from '../repositories/userRepository.js';
import { normalizeEmail, normalizePhone, buildIdentityKey } from '../utils/identity.js';
import { computeLeadScore } from '../utils/leadScore.js';
import {
  SOURCE_PRIORITY,
  REOPEN_SOURCE_TYPES,
  TERMINAL_LEAD_STATUSES,
  OPEN_LEAD_STATUSES,
  LEAD_TO_CONSULTATION,
  CONSULTATION_TO_LEAD,
} from '../config/leadConstants.js';

// Max line items to denormalize onto a lead source snapshot — keeps it "intentionally
// tiny" (see Lead.js LeadSourceSchema) while still telling sales what the prospect wanted.
const MAX_SNAPSHOT_ITEMS = 10;

/**
 * Compact, join-free view of an order's cart for the lead snapshot: what the prospect
 * had at checkout so a rep can follow up with specifics. Names/prices are already
 * snapshotted on the order line item, so no Product lookup is needed.
 */
function orderItemsSnapshot(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  return items.slice(0, MAX_SNAPSHOT_ITEMS).map((it) => ({
    name: it.name || null,
    variantLabel: it.variantLabel || null,
    quantity: it.quantity,
    price: it.price,
  }));
}

export const qrCouponSnapshot = (r, campaign) => ({
  reason: 'qr_coupon',
  summary: `Got coupon ${r.code} from "${campaign.name}"`,
  code: r.code,
  campaignName: campaign.name,
  source: r.source,
  expiresAt: r.expiresAt,
  promoOptIn: r.promoOptIn,
});
export const giftCouponSnapshot = (c) => ({
  reason: 'gift_coupon', summary: `Got gift coupon ${c.code}`, code: c.code, expiresAt: c.expiresAt ?? null,
});

class LeadSyncService {
  /** Run a sync operation without ever throwing into the caller's flow. */
  async safeSync(fn) {
    try {
      return await fn();
    } catch (err) {
      console.error('[leadSync] sync failed:', err?.message);
      return null;
    }
  }

  _highestPrioritySource(sources) {
    return sources.reduce(
      (best, s) => (SOURCE_PRIORITY[s.type] > SOURCE_PRIORITY[best] ? s.type : best),
      sources[0]?.type
    );
  }

  /**
   * Archive the current (won/lost) cycle into `cycles[]` and reset the lead to a
   * fresh `new` cycle back in the pool. Preserves the PERMANENT person facts
   * (identity, hasPurchased, linkedUser) and the full audit trail (cycles[] +
   * activity log); clears only the working state of the closed cycle. The caller
   * pushes the triggering source onto the now-empty `sources[]`. See ADR-006.
   */
  _closeCycleAndReset(lead, triggerType) {
    const now = new Date();
    const outcome = lead.status; // 'won' | 'lost'
    lead.cycles.push({
      startedAt: lead.cycleStartedAt || lead.createdAt,
      closedAt: lead.convertedAt || now,
      outcome,
      sources: lead.sources.map((s) => ({
        type: s.type,
        ref: s.ref,
        refModel: s.refModel,
        snapshot: s.snapshot,
        capturedAt: s.capturedAt,
      })),
      primarySource: lead.primarySource,
      assignedRep: lead.assignedRep, // credited rep at close — preserves who won it
      assignedTo: lead.assignedTo,
      contactedBy: lead.contactedBy,
      convertedOrder: lead.convertedOrder,
      convertedAt: lead.convertedAt,
      lostReason: lead.lostReason,
    });

    // Reset the working state for the new cycle (identity + customer facts kept).
    // Ownership clears too, so the reopened lead genuinely returns to the shared
    // pool (assignedRep null) rather than staying stuck under the previous rep.
    lead.sources = [];
    lead.status = 'new';
    lead.assignedRep = null;
    lead.assignedTo = null;
    lead.assignedAt = null;
    lead.contactedBy = null;
    lead.lastContactedAt = null;
    lead.nextFollowUpAt = null;
    lead.nextFollowUpSetAt = null;
    // The last cycle's follow-up badge belongs to that cycle (its history stays).
    lead.followUpStatus = undefined;
    lead.followUpStatusAt = undefined;
    lead.noBuyReason = undefined;
    lead.lostReason = '';
    lead.resolution = null;
    lead.convertedOrder = null;
    lead.convertedAt = null;
    lead.cycleStartedAt = now;
    lead.reopenCount = (lead.reopenCount || 0) + 1;

    lead.activities.push({
      type: 'status_change',
      at: now,
      notes: `Reopened — new ${triggerType} signal after cycle closed as ${outcome}`,
      meta: { reopen: true, previousOutcome: outcome, trigger: triggerType },
    });
  }

  /**
   * Core upsert: attach a source signal to the lead for `identity`, creating the
   * lead on first sighting. Idempotent per (identity, source ref).
   *
   * @param {{email?:string, phone?:string, name?:string}} identity
   * @param {{type:string, ref?:any, refModel?:string, snapshot?:object}} source
   * @param {{linkedUser?:any, hasPurchased?:boolean, noReopen?:boolean}} [extra]
   *   noReopen — refresh the signal on a won/lost lead without starting a new cycle.
   * @returns the lead, or null when there is no usable contact to dedup on.
   */
  async _upsertSource(identity, source, extra = {}) {
    const email = normalizeEmail(identity.email);
    const phone = normalizePhone(identity.phone);
    // `identity.key` is for people with no email or phone at all — an Instagram
    // commenter is `ig:<instagram user id>` (upsertFromInstagramComment).
    const identityKey = identity.key || buildIdentityKey({ email, phone });
    if (!identityKey) return null; // no contact info → can't be worked, skip

    let lead = await leadRepository.findByIdentityKey(identityKey);
    if (!lead) {
      try {
        lead = await leadRepository.create({ identityKey, name: identity.name || '', email, phone, status: 'new' });
      } catch (err) {
        if (err?.code === 11000) {
          lead = await leadRepository.findByIdentityKey(identityKey); // lost a create race → adopt existing
        } else {
          throw err;
        }
      }
    }
    if (!lead) return null;

    // Backfill identity fields we didn't have before (never overwrite good data).
    if (identity.name && !lead.name) lead.name = identity.name;
    if (email && !lead.email) lead.email = email;
    if (phone && !lead.phone) lead.phone = phone;
    if (extra.linkedUser && !lead.linkedUser) lead.linkedUser = extra.linkedUser;
    if (extra.hasPurchased) lead.hasPurchased = true;

    // Merge the source (dedup by ref). Refresh snapshot/capturedAt if already present.
    const refId = source.ref ? source.ref.toString() : null;
    let existing = refId ? lead.sources.find((s) => s.ref?.toString() === refId) : null;

    // Product-scoped signals (e.g. backorder_waitlist) carry a distinct `ref` per
    // occurrence — a leave/rejoin cycle mints a brand-new StockNotificationRequest,
    // so ref-only dedup would stack a fresh source on every rejoin and grow
    // sources[] unbounded. Fold those onto the existing same-type source for the
    // same product so a rejoin REFRESHES (and re-points the ref to the live row)
    // instead of duplicating. Only kicks in when a snapshot productId is present.
    const productId = source.snapshot?.productId;
    if (!existing && productId) {
      existing = lead.sources.find(
        (s) => s.type === source.type && s.snapshot?.productId?.toString() === productId.toString()
      );
    }

    // A genuinely NEW signal = a new ref, OR a known ref whose TYPE is PROGRESSING
    // (e.g. the same order going payment_pending → order_cancelled). A same-type
    // re-sync (webhook retry) is not new. Using type-progression — not just a new
    // ref — keeps reopen behaviour consistent: cancelling a won order re-engages
    // the lead whether or not a prior payment_pending signal happened to be stored.
    // A `singleton` source (a WhatsApp chat) has no document of its own to dedup on:
    // the person has ONE such source, refreshed on every hand-over, so sources[]
    // cannot grow per message. A fresh hand-over on a CLOSED lead is still a new
    // signal — the customer came back — so it reopens like any other.
    if (!existing && source.singleton) {
      existing = lead.sources.find((s) => s.type === source.type);
    }
    const isNewSignal = !existing || existing.type !== source.type
      || (source.singleton === true && TERMINAL_LEAD_STATUSES.includes(lead.status));

    // Reopen-with-history: a genuinely new, workable signal landing on a CLOSED
    // (won/lost) lead starts a fresh cycle. Guards:
    //   • isNewSignal          — a plain re-sync (same ref + same type) refreshes.
    //   • REOPEN_SOURCE_TYPES  — passive `dormant_user` sweeps are excluded, so a
    //                            time-based signal can't resurrect a closed decision.
    //   • terminal status      — active leads just append; only won/lost reopen.
    // The paid-order path never reaches here (it goes through
    // _markConvertedByIdentity), so a conversion can't reopen itself.
    if (isNewSignal && !extra.noReopen && TERMINAL_LEAD_STATUSES.includes(lead.status) && REOPEN_SOURCE_TYPES.includes(source.type)) {
      this._closeCycleAndReset(lead, source.type);
      existing = null; // sources were cleared — fall through to push the new one
    }

    if (existing) {
      existing.type = source.type;
      existing.snapshot = source.snapshot || existing.snapshot;
      existing.capturedAt = new Date();
      // Re-point ref to the latest live source doc. A no-op for ref-matched
      // dedup; for product-scoped dedup (rejoin) it keeps the lead pointing at the
      // current pending StockNotificationRequest so the reverse-lookup that drives
      // the Stock Requests "contacted" mirror resolves to this lead.
      if (source.ref) {
        existing.ref = source.ref;
        existing.refModel = source.refModel;
      }
    } else {
      lead.sources.push({
        type: source.type,
        ref: source.ref,
        refModel: source.refModel,
        snapshot: source.snapshot || {},
        capturedAt: new Date(),
      });
    }

    lead.primarySource = this._highestPrioritySource(lead.sources);
    lead.leadScore = computeLeadScore(lead);
    await leadRepository.save(lead);
    return lead;
  }

  // ── Source ingestors ────────────────────────────────────────────────────────

  /**
   * Consultation submitted/updated → warm lead. Email is captured on the form and
   * is the canonical identity key, so the lead dedups onto the same person's
   * account/order lead automatically (no phone-based stitching needed); the phone
   * is still carried for backfill/contact and as a fallback for legacy rows.
   */
  async upsertFromConsultation(consultation) {
    return this._upsertSource(
      { name: consultation.name, email: consultation.email, phone: consultation.whatsapp },
      {
        type: 'consultation',
        ref: consultation._id,
        refModel: 'Consultation',
        snapshot: {
          makeModel: consultation.makeModel,
          city: consultation.city,
          upgrades: consultation.upgrades,
          mode: consultation.mode,
        },
      }
    );
  }

  /**
   * A garage / workshop / dealer applied on /partnership → a B2B lead on the GTM
   * sheet. The lead IS the record (no collection of its own), so the card's
   * snapshot carries the business details and the history line carries the whole
   * application, message included. One `partner_application` source per person
   * (singleton): applying again refreshes it instead of stacking sources.
   *
   * Unlike the other upserts this one must NOT be wrapped in safeSync by the
   * caller: if it fails nothing was saved anywhere, so the visitor must be told.
   *
   * @param {object} app - validated output of validatePartnerApplication
   */
  async upsertFromPartnerApplication(app) {
    const lead = await this._upsertSource(
      { name: app.contactName, email: app.email, phone: app.phone },
      {
        type: 'partner_application',
        singleton: true,
        snapshot: {
          businessName: app.businessName,
          businessType: app.businessType,
          city: app.city,
          state: app.state,
          gstin: app.gstin || null,
          yearsInBusiness: app.yearsInBusiness,
          interests: app.interests,
          submissionId: app.submissionId,
        },
      },
    );
    if (lead) {
      // 'status_change', not 'note': a note counts as "we contacted them", and nobody has yet.
      await this.logActivity(lead._id, {
        type: 'status_change',
        notes: app.summary,
        meta: { partnerApplication: true, submissionId: app.submissionId },
      });
    }
    return lead;
  }

  /**
   * The customer WhatsApp assistant handed a chat to a person (services/rexa) → a
   * warm lead for the phone number that wrote in, so it lands on the GTM leads sheet.
   * Phone is the only identity WhatsApp gives us. One `whatsapp_chat` source per
   * person (singleton), refreshed on each hand-over, plus a history line saying why.
   *
   * @param {{ phone: string, name?: string, reason: string, summary?: string }} args
   */
  async upsertFromWhatsAppChat({ phone, name = '', reason, summary = '' }) {
    const lead = await this._upsertSource(
      { name, phone },
      {
        type: 'whatsapp_chat',
        singleton: true,
        snapshot: { reason, summary: String(summary).slice(0, 300) },
      },
    );
    if (lead) {
      // 'status_change', not 'note': a note counts as "we contacted them", and nobody has yet.
      await this.logActivity(lead._id, {
        type: 'status_change',
        notes: `WhatsApp chat handed to the team (${reason.replace(/_/g, ' ')})${summary ? `: ${String(summary).slice(0, 300)}` : ''}`,
        meta: { whatsappHandoff: true, reason },
      });
    }
    return lead;
  }

  /**
   * A customer wrote to the business WhatsApp (any message, before anyone or the
   * assistant answered) → a lead for that number, so every enquiry lands on the GTM
   * sheet. If a lead already carries this phone — even one keyed by e-mail — the
   * signal goes onto THAT lead (no duplicate person). One `whatsapp_chat` source per
   * person (singleton); a hand-over's reason already on it is kept.
   *
   * @param {{ phone: string, name?: string }} args - phone in any form Lead accepts
   * @returns {Promise<{ lead: object|null, created: boolean }>}
   */
  async upsertFromWhatsAppEnquiry({ phone, name = '' }) {
    const existing = await leadRepository.findForPhone(normalizePhone(phone), OPEN_LEAD_STATUSES);
    const hasChatSource = !!existing?.sources?.some((s) => s.type === 'whatsapp_chat');
    const lead = await this._upsertSource(
      { name, phone, email: existing?.email || null },
      {
        type: 'whatsapp_chat',
        singleton: true,
        ...(hasChatSource ? {} : { snapshot: { reason: 'enquiry', summary: 'Wrote to us on WhatsApp' } }),
      },
      // A bare message ("where is my parcel?") does not reopen a won / lost lead; a
      // hand-over to the team (upsertFromWhatsAppChat) still does.
      { noReopen: true },
    );
    return { lead, created: !!lead && !existing };
  }

  /**
   * A salesperson answered a call from someone who has no lead → a lead for that number,
   * so the customer has somebody following up (services/calls/callOwnership.js). One
   * `phone_call` source per person (singleton). A call does not reopen a closed lead.
   */
  async upsertFromPhoneCall({ phone, name = '' }) {
    return this._upsertSource(
      { name, phone },
      { type: 'phone_call', singleton: true, snapshot: { summary: 'Rang us' } },
      { noReopen: true },
    );
  }

  /**
   * Commented a keyword under our Instagram reel/post (services/instagram/autoDmService.js).
   *
   * Instagram gives no phone or email, so the person is keyed by their Instagram user
   * id (`ig:<id>`): one lead per Instagram account. Each keyword is its own source,
   * deduped by the rule (`ref`), so ten comments of "PRICE" are one source that is
   * refreshed, and "PRICE" then "FITTING" is one lead with two sources (owner,
   * 2026-12-18: one card per person). A new keyword on a closed lead reopens it like
   * any new signal; the same keyword again does not.
   *
   * @param {{ igUserId: string, username?: string, rule: { _id: any, name?: string }, keyword: string, mediaId?: string, commentId?: string }} args
   * @returns {Promise<{ lead: object|null, created: boolean }>}
   */
  async upsertFromInstagramComment({ igUserId, username = '', rule, keyword, mediaId = '', commentId = '' }) {
    const id = String(igUserId || '').trim();
    if (!id || !rule?._id) return { lead: null, created: false };
    const key = `ig:${id}`;
    const existing = await leadRepository.findByIdentityKey(key);
    const handle = String(username || '').replace(/^@/, '').slice(0, 60);
    const lead = await this._upsertSource(
      { key, name: handle ? `@${handle}` : '' },
      {
        type: 'instagram_comment',
        ref: rule._id,
        refModel: 'InstagramAutoDmRule',
        snapshot: {
          reason: 'instagram_comment',
          summary: `Commented "${String(keyword).slice(0, 40)}" on Instagram`,
          instagramUserId: id,
          instagramUsername: handle,
          keyword: String(keyword).slice(0, 40),
          ruleName: String(rule.name || '').slice(0, 80),
          mediaId: String(mediaId || ''),
          commentId: String(commentId || ''),
        },
      },
    );
    return { lead, created: !!lead && !existing };
  }

  /**
   * Wrote to us in an Instagram direct message (services/instagram/dmFollowUp.js). Same
   * card as their Instagram comments: keyed by the Instagram user id. One `instagram_dm`
   * source per person. A bare message does not reopen a won / lost lead; a hand-over to
   * the team (`reason` set) does, and is written on the lead's history.
   *
   * @param {{ igUserId: string, username?: string, name?: string, reason?: string, summary?: string }} args
   * @returns {Promise<{ lead: object|null, created: boolean }>}
   */
  async upsertFromInstagramDm({ igUserId, username = '', name = '', reason = '', summary = '' }) {
    const id = String(igUserId || '').trim();
    if (!id) return { lead: null, created: false };
    const key = `ig:${id}`;
    const existing = await leadRepository.findByIdentityKey(key);
    const handle = String(username || '').replace(/^@/, '').slice(0, 60);
    const before = existing?.sources?.find((s) => s.type === 'instagram_dm')?.snapshot;
    const lead = await this._upsertSource(
      { key, name: handle ? `@${handle}` : String(name || '').slice(0, 100) },
      {
        type: 'instagram_dm',
        singleton: true,
        snapshot: {
          // A bare message keeps an earlier hand-over's reason.
          reason: reason || before?.reason || 'enquiry',
          summary: reason ? String(summary).slice(0, 300) : before?.summary || 'Wrote to us on Instagram',
          instagramUserId: id,
          instagramUsername: handle || before?.instagramUsername || '',
        },
      },
      { noReopen: !reason },
    );
    if (lead && reason) {
      // 'status_change', not 'note': a note counts as "we contacted them", and nobody has yet.
      await this.logActivity(lead._id, {
        type: 'status_change',
        notes: `Instagram chat handed to the team (${reason.replace(/_/g, ' ')})${summary ? `: ${String(summary).slice(0, 300)}` : ''}`,
        meta: { instagramHandoff: true, reason },
      });
    }
    return { lead, created: !!lead && !existing };
  }

  /**
   * Scanned a campaign QR and got a personal coupon (services/qrCouponService.js) → a
   * lead with a phone number, left unassigned: GTM picks its own. One source per campaign
   * registration. The email is what they TYPED, not a proven one.
   */
  async upsertFromQrCoupon({ registration: r, campaign }) {
    return this._upsertSource(
      { name: r.name, email: r.email, phone: r.phone },
      {
        type: 'qr_coupon',
        ref: r._id,
        refModel: 'QrRegistration',
        snapshot: qrCouponSnapshot(r, campaign),
      },
    );
  }

  /**
   * A salesperson's one-customer coupon, when they pick that customer for a follow-up
   * (services/couponFollowUp). Never called when a coupon is only made.
   */
  async upsertFromGiftCoupon({ coupon: c }) {
    return this._upsertSource(
      { name: c.salesCustomer.name, phone: c.salesCustomer.phone },
      { type: 'gift_coupon', ref: c._id, refModel: 'Coupon', snapshot: giftCouponSnapshot(c) },
    );
  }

  /**
   * Joined the waiting list for an on-backorder product → warm lead. The signing
   * customer is always logged in (the button is login-only), so identity comes
   * from their account. `ref` is the StockNotificationRequest so the Stock
   * Requests screen can reverse-look-up the lead to mirror its "contacted" state.
   *
   * @param {{ request: object, user: object, product: object, variantLabel?: string|null }} args
   */
  async upsertFromWaitlist({ request, user, product, variantLabel = null, phone = null }) {
    return this._upsertSource(
      // The number typed on the waitlist form, else the account's.
      { name: user.name, email: user.email, phone: phone || user.phone },
      {
        type: 'backorder_waitlist',
        ref: request._id,
        refModel: 'StockNotificationRequest',
        snapshot: {
          productId: product._id,
          productName: product.name,
          productSlug: product.slug,
          variantLabel: variantLabel || null,
        },
      },
      { linkedUser: user._id },
    );
  }

  /**
   * Order changed state → sync the matching lead.
   *  - pending  → payment_pending signal ("left at checkout")
   *  - expired  → payment_pending too (abandoned & auto-settled by the sweep — same
   *               "left at checkout" prospect, just closed out on the order side)
   *  - failed   → payment_failed signal
   *  - paid     → conversion (mark won, tag as customer) — never creates a lead
   *  - cancelled→ order_cancelled re-engagement signal (admin OR customer cancel).
   *               The same order ref that carried payment_pending is upgraded in
   *               place to order_cancelled, so the person stays workable in the CRM.
   */
  async upsertFromOrder(order) {
    const doc = order;
    // Best contact: guest email/phone on the order, else the linked user's.
    let email = doc.guestEmail || null;
    let phone = doc.shippingAddress?.phone || null;
    let name = doc.shippingAddress?.fullName || null;
    if ((!email || !phone) && doc.user) {
      const user = await userRepository.findById(doc.user);
      if (user) {
        email = email || user.email;
        phone = phone || user.phone;
        name = name || user.name;
      }
    }

    // A cancelled order is a re-engagement target, not a dead end — surface it as
    // an `order_cancelled` lead so sales can follow up and try to re-close. This
    // holds whether the money was captured (cancel-with-refund) or not.
    if (doc.status === 'cancelled') {
      return this._upsertSource(
        { name, email, phone },
        {
          type: 'order_cancelled',
          ref: doc._id,
          refModel: 'Order',
          snapshot: {
            total: doc.totalAmount,
            itemCount: doc.items?.length || 0,
            items: orderItemsSnapshot(doc),
            orderNumber: doc.orderNumber,
            cancelledBy: doc.cancelledBy || null,
            wasPaid: doc.paymentStatus === 'paid' || doc.paymentStatus === 'refunded',
          },
        },
        { linkedUser: doc.user || null }
      );
    }

    // Read the PAYMENT axis (paymentStatus), not fulfillment — payment success/
    // failure/abandonment are payment facts now (post two-axis split).
    if (doc.paymentStatus === 'paid') {
      // Offline link flow deferred conversion of a specific lead to payment time.
      // Convert it explicitly (its identity may not match the order's), crediting
      // the closing rep — separate from the identity-based conversion below.
      if (doc.crmLeadId) {
        await this.safeSync(() =>
          this.applyLeadStatus(doc.crmLeadId, 'won', {
            repId: doc.salesRep || null,
            notes: 'Closed via offline payment link',
            convertedOrder: doc._id,
          })
        );
      }
      const converted = await this._markConvertedByIdentity({ email, phone }, doc._id, doc.user);
      await this.safeSync(() => this._closeCouponFollowUps({ email, phone }, doc._id));
      return converted;
    }

    const type =
      doc.paymentStatus === 'failed'
        ? 'payment_failed'
        : doc.paymentStatus === 'cancelled'
          ? 'payment_cancelled' // customer dismissed the payment popup
          : (doc.paymentStatus === 'pending' || doc.paymentStatus === 'expired') && doc.status === 'awaiting_payment'
            ? 'payment_pending' // created, never paid (still stuck OR auto-expired) → "left at checkout"
            : null;
    if (!type) return null; // other states carry no lead signal

    return this._upsertSource(
      { name, email, phone },
      {
        type,
        ref: doc._id,
        refModel: 'Order',
        snapshot: {
          total: doc.totalAmount,
          itemCount: doc.items?.length || 0,
          items: orderItemsSnapshot(doc),
          orderNumber: doc.orderNumber,
        },
      },
      { linkedUser: doc.user || null }
    );
  }

  /** Abandoned cart (items present, no order) with usable contact → warm lead. */
  async upsertFromCart(cart, { user } = {}) {
    if (!cart?.items?.length) return null;
    const email = user?.email || cart.guestEmail || null;
    const phone = user?.phone || cart.guestPhone || null;
    return this._upsertSource(
      { name: user?.name, email, phone },
      {
        type: 'cart_abandoned',
        ref: cart._id,
        refModel: 'Cart',
        snapshot: { itemCount: cart.items.length },
      },
      { linkedUser: user?._id || cart.user || null }
    );
  }

  /** Registered user who never placed a paid order → cold re-engagement lead. */
  async upsertFromDormantUser(user) {
    return this._upsertSource(
      { name: user.name, email: user.email, phone: user.phone },
      { type: 'dormant_user', ref: user._id, refModel: 'User', snapshot: {} },
      { linkedUser: user._id }
    );
  }

  // ── Conversion ──────────────────────────────────────────────────────────────

  /** On a paid order: mark the identity's lead won + tag as customer. */
  async _markConvertedByIdentity({ email, phone }, orderId, userId) {
    const identityKey = buildIdentityKey({ email, phone });
    if (!identityKey) return null;
    const lead = await leadRepository.findByIdentityKey(identityKey);
    if (!lead) return null;

    // Persist the tag/link FIRST — applyLeadStatus reloads a fresh doc, so an
    // unsaved in-memory change here would be lost.
    lead.hasPurchased = true;
    if (userId && !lead.linkedUser) lead.linkedUser = userId;
    lead.leadScore = computeLeadScore(lead); // won-path below zeroes it; keep consistent if already won
    await leadRepository.save(lead);

    if (lead.status !== 'won') {
      return this.applyLeadStatus(lead._id, 'won', {
        repId: lead.assignedRep || null, // credit the owner-at-close on the conversion (matches offline)
        notes: 'Auto-converted: order paid',
        meta: { orderId },
        convertedOrder: orderId,
      });
    }
    return lead;
  }

  /**
   * A paid order also closes this person's open COUPON follow-ups that the identity key
   * misses: a coupon follow-up can live on a lead keyed by phone while the order carries an
   * e-mail (services/couponFollowUp uses the lead the customer already has). Idempotent:
   * only open leads are read, and a won one is not open.
   */
  async _closeCouponFollowUps({ email, phone }, orderId) {
    const leads = await leadRepository.findOpenCouponLeads({ email: normalizeEmail(email), phone: normalizePhone(phone) });
    for (const lead of leads) {
      await leadRepository.markPurchased(lead._id);
      await this.applyLeadStatus(lead._id, 'won', {
        repId: lead.assignedRep || null, notes: 'Bought: the order is paid', meta: { orderId, couponFollowUp: true }, convertedOrder: orderId,
      });
    }
  }

  // ── Status (single write path) ──────────────────────────────────────────────

  /**
   * The one place a lead's status changes. Logs the change, handles won/lost
   * side-effects, and mirrors OUT to a linked Consultation (guarded on a real
   * difference so it can't ping-pong). Pass `mirror:false` when the change
   * originated FROM the consultation admin, to avoid writing back.
   */
  async applyLeadStatus(leadId, status, { actorId, repId, notes, lostReason, convertedOrder, resolution, meta, mirror = true } = {}) {
    const lead = await leadRepository.findById(leadId);
    if (!lead) return null;
    if (lead.status === status && !convertedOrder) return lead; // no-op guard (loop safety)

    const prev = lead.status;
    lead.status = status;
    if (status === 'won') {
      lead.convertedAt = lead.convertedAt || new Date();
      if (convertedOrder) lead.convertedOrder = convertedOrder;
    }
    if (status === 'lost' && lostReason) lead.lostReason = lostReason;
    // Only a lost lead is resolved; any other status opens or wins it.
    lead.resolution = status === 'lost' ? (resolution ?? lead.resolution ?? null) : null;
    if (status === 'contacted' && !lead.lastContactedAt) {
      lead.lastContactedAt = new Date();
      if (actorId) lead.contactedBy = actorId;
    }
    lead.activities.push({
      type: status === 'won' ? 'conversion' : 'status_change',
      by: actorId,
      rep: repId || null,
      at: new Date(),
      notes: notes || `Status ${prev} → ${status}`,
      meta: meta || {},
    });
    // Recompute after the status change — won/lost drop to 0 (closed leads sink),
    // a forward move keeps the active score fresh.
    lead.leadScore = computeLeadScore(lead);
    await leadRepository.save(lead);

    if (mirror) await this._mirrorToConsultation(lead, status);
    return lead;
  }

  /** The consultation behind a lead that was closed or reopened by leadResolveService. */
  async mirrorStatus(leadId) {
    const lead = await leadRepository.findById(leadId);
    if (lead) await this._mirrorToConsultation(lead, lead.status);
  }

  /** Write the mapped status onto the lead's Consultation source, if different. */
  async _mirrorToConsultation(lead, leadStatus) {
    const consultationSource = lead.sources.find((s) => s.type === 'consultation' && s.ref);
    if (!consultationSource) return;
    const target = LEAD_TO_CONSULTATION[leadStatus];
    if (!target) return;
    const consultation = await consultationRepository.findById(consultationSource.ref);
    if (consultation && consultation.status !== target) {
      await consultationRepository.update(consultation._id, { status: target });
    }
  }

  /**
   * Mirror IN: the consultation admin changed a status → reflect it on the lead.
   * Uses `mirror:false` so we don't immediately write back to the consultation.
   */
  async syncFromConsultationStatus(consultationId, consultationStatus) {
    const target = CONSULTATION_TO_LEAD[consultationStatus];
    if (!target) return null;
    const lead = await leadRepository.findOne({ 'sources.ref': consultationId, 'sources.type': 'consultation' });
    if (!lead) return null;
    return this.applyLeadStatus(lead._id, target, {
      notes: `Mirrored from consultancy (${consultationStatus})`,
      mirror: false,
    });
  }

  // ── Activity + assignment ────────────────────────────────────────────────────

  /** Log an interaction. Calls/notes/emails mark the lead contacted. */
  async logActivity(leadId, { type, actorId, repId, notes, meta, nextFollowUpAt }) {
    const lead = await leadRepository.findById(leadId);
    if (!lead) return null;

    const contactMade = ['call', 'note', 'email', 'sms'].includes(type);
    lead.activities.push({ type, by: actorId, rep: repId || null, at: new Date(), notes: notes || '', meta: meta || {} });
    if (contactMade) {
      lead.lastContactedAt = new Date();
      lead.contactedBy = actorId;
    }
    if (nextFollowUpAt !== undefined) {
      lead.nextFollowUpAt = nextFollowUpAt ? new Date(nextFollowUpAt) : null;
      // Not a GTM-sheet deadline: never counted as overdue (models/Lead.js).
      lead.nextFollowUpSetAt = null;
    }
    await leadRepository.save(lead);

    // A first contact bumps a brand-new lead into "contacted" (mirrors out too).
    if (contactMade && lead.status === 'new') {
      return this.applyLeadStatus(lead._id, 'contacted', { actorId, repId, notes: 'First contact logged' });
    }
    return lead;
  }

  /** Atomic claim for a named rep (compare-and-set on the pool). */
  claimLead(leadId, repId, adminId) {
    return leadRepository.claimRepIfUnassigned(leadId, repId, adminId);
  }

  /** Release a lead's named owner back to the pool. */
  releaseLead(leadId, adminId) {
    return leadRepository.releaseRep(leadId, adminId);
  }
}

export default new LeadSyncService();
