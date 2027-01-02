import mongoose from 'mongoose';
import LeadResolutionSchema from './shared/leadResolutionSchema.js';
import { HANDOFF_REASONS } from '../config/whatsappAssistant.js';

/**
 * One customer's WhatsApp chat with the business number, as the assistant (Rexa)
 * sees it. Waplify has no API to read a chat's history, so the messages that arrive
 * on the webhook and the replies we send (or only draft, in shadow mode) are kept here
 * for two readers: the model (the last few messages are its memory) and staff (the
 * panel shows the conversation and why the assistant handed it over).
 *
 * Keyed by the E.164 number itself (`_id`), like WhatsAppOptOut:
 *   - "this customer's chat" is a primary-key read, and
 *   - the once-only claim of an inbound message (`inboundIds`) is one atomic upsert on
 *     `_id` — it holds even before any index is built on the live cluster (prod runs
 *     autoIndex off), which a unique index on a `phone` field would not.
 *
 * Bounded on purpose: at most MAX_STORED_MESSAGES short messages per number (older
 * ones drop off the front), never one document per message. The whole chat is deleted
 * CONVERSATION_TTL_DAYS after its last message by a TTL index on a top-level date —
 * never on the messages array (a TTL over an array deletes the document on its
 * MINIMUM date) — with a $type partial filter.
 *
 * Tool results are never stored: order and customer details stay in the collections
 * that own them.
 */


const MessageSchema = new mongoose.Schema(
  {
    dir: { type: String, enum: ['in', 'out'], required: true },
    // customer | assistant (written by the model) | system (a fixed line, no model)
    // | staff (a salesperson replied from the panel — see services/rexa/staffReplyService.js)
    by: { type: String, enum: ['customer', 'assistant', 'system', 'staff'], required: true },
    // by: 'staff' — who wrote it. The name is a snapshot (a later rename does not rewrite it).
    staff: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: undefined },
    staffName: { type: String, default: undefined, maxlength: 100 },
    // by: 'staff' — the panel's per-send key (the once-only claim, see `outboundKeys`).
    key: { type: String, default: undefined, maxlength: 64 },
    // An approved template sent outside the 24-hour window: its name.
    template: { type: String, default: undefined, maxlength: 200 },
    text: { type: String, default: '', maxlength: 4096 },
    // Inbound: Waplify's message_type (text, image, audio…).
    type: { type: String, default: 'text', maxlength: 20 },
    // Inbound: Waplify's message id. Outbound: the wamid Waplify returned.
    waId: { type: String, default: undefined, maxlength: 200 },
    // by: 'staff', state: 'failed' — Waplify did not answer in time, so it MAY have gone
    // out. Settled by Waplify's message.sent echo (services/rexa/unconfirmedSend.js).
    unconfirmed: { type: Boolean, default: undefined },
    /*
      Inbound:  pending (not answered yet) → answered | skipped | failed
      Outbound: sent | shadow (drafted for staff, NOT sent) | blocked (a draft that
                failed a safety check and was not sent) | failed (the provider refused)
                | sending (a staff reply claimed, the provider call not finished yet —
                  left like this only if the server died mid-send: it MAY have gone out)
    */
    state: {
      type: String,
      enum: ['pending', 'answered', 'skipped', 'failed', 'sent', 'shadow', 'blocked', 'sending'],
      required: true,
    },
    // Why it was skipped / blocked / failed, in a few words for staff.
    note: { type: String, default: undefined, maxlength: 300 },
    // What the assistant looked up to write this reply (names only).
    tools: { type: [String], default: undefined },
    // The English a salesperson asked for (services/rexa/translateService.js), kept so
    // the same message is never translated twice. lang = the original's language code.
    translation: {
      type: new mongoose.Schema({
        text: { type: String, maxlength: 4096 },
        lang: { type: String, maxlength: 20 },
        at: { type: Date },
      }, { _id: false }),
      default: undefined,
    },
    // A photo / voice note / video / file on the message (2026-12-16: the panel shows
    // and sends photos, so the team no longer opens Waplify for them).
    //   Inbound:  `url` — the link Waplify's webhook gave (message.media_url). Never sent
    //             to a browser: staff read it through GET …/messages/:id/media.
    //   Outbound: `ref` — where WE stored the photo a salesperson sent (private storage).
    media: {
      type: new mongoose.Schema({
        url: { type: String, maxlength: 2000 },
        publicId: { type: String, maxlength: 300 },
        provider: { type: String, enum: ['r2', 'cloudinary'] },
        storedUrl: { type: String, maxlength: 2000 },
        mime: { type: String, maxlength: 100 },
        filename: { type: String, maxlength: 200 },
      }, { _id: false }),
      default: undefined,
    },
    at: { type: Date, default: Date.now },
  },
  { _id: true },
);

/** Instagram chats clone this shape into their own collection (models/InstagramConversation.js). */
export const WhatsAppConversationSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true }, // +91XXXXXXXXXX
    contactName: { type: String, default: '', maxlength: 100 },
    messages: { type: [MessageSchema], default: [] },
    // The last inbound message ids seen — the once-only claim. Bounded.
    inboundIds: { type: [String], default: [] },
    // The last panel send keys seen — a double-click or a retried request sends once. Bounded.
    outboundKeys: { type: [String], default: [] },

    // The assistant stays quiet on this chat while true (a person is handling it).
    paused: { type: Boolean, default: false },
    // Shown in the panel's "Needs a person" list until staff resume the assistant.
    needsHuman: { type: Boolean, default: false },
    // When the chat's owner was last told a customer is waiting (services/leadAutoAssign/
    // waitingAlerts.js): once per new customer message, at most every 30 minutes.
    needsHumanAlertedAt: { type: Date, default: null },
    // Set when the AI hands over a discount request; kept after the chat goes back to it,
    // so it never repeats a special price a salesperson gave (services/rexa/replyService.js).
    discountAskedAt: { type: Date },
    handoff: {
      reason: { type: String, enum: HANDOFF_REASONS },
      summary: { type: String, maxlength: 400 },
      at: Date,
      lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead' },
      // Who paused / resumed it from the panel (null when the assistant did).
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    },

    // "What happened in this chat?" as a salesperson last asked for it
    // (services/rexa/catchUpService.js). Good while `lastMessage` is still the newest one.
    catchUp: {
      type: new mongoose.Schema({
        customer: String,
        wants: [String],
        discussed: [String],
        promised: [String],
        pending: [String],
        unreadable: Number,
        lastMessage: String,
        at: Date,
      }, { _id: false }),
      default: undefined,
    },

    // The sales lead for this number (services/rexa/enquiryLeadService.js), and when it
    // was last refreshed from an inbound message — at most once per LEAD_SYNC_EVERY_MS.
    lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
    leadSyncedAt: { type: Date, default: null },

    // The salesperson who owns this chat — THE owner for every reader (panel, replies,
    // AI auto-replies): read it with chatOwnerService.chatOwner(). Kept equal to the
    // Waplify conversation's assignee (services/rexa/chatOwnerService.js): Waplify's
    // assignment webhooks write it here, and a move made in the panel is made in Waplify
    // first. Only the owner, the GTM head or the admin may reply. Name = list snapshot.
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    ownerName: { type: String, default: '', maxlength: 100 },
    ownerAssignedAt: { type: Date, default: null },
    // The Waplify agent the conversation is assigned to, as Waplify last told us (null =
    // unassigned there). When that agent has no matching panel login, `owner` is null but
    // this still marks the chat as taken, so nobody in the panel grabs it by replying.
    waplifyOwnerId: { type: String, default: null, maxlength: 100 },
    waplifyOwnerName: { type: String, default: '', maxlength: 100 },
    // Time of the newest assignment applied, from either side. A late or retried Waplify
    // event older than this is ignored, so an old assignment never overwrites a newer one.
    ownerSyncedAt: { type: Date, default: null },
    // Last time the chat was closed in Waplify (conversation.resolved). A hand-over from
    // before it is over: the assistant no longer says the team will reply (smallTalk.js).
    closedAt: { type: Date, default: null },

    /*
      The one automatic welcome reply for this chat (AI_REPLY_STYLE=first_reply,
      services/rexa/firstReplyService.js). Each step is one compare-and-set on
      `state`, so a webhook retry, two quick messages or two workers send it once:
        (absent) → scheduled → claimed → sending → sent
                                       ↘ skipped (a person answered / STOP / paused)
                                       ↘ shadow  (drafted only; AI_REPLY_MODE not sending)
                             sending ↘ failed (the provider refused for good)
      `sending` left behind by a crash MAY have gone out, so it is never sent again.
    */
    firstReply: {
      state: { type: String, enum: ['scheduled', 'claimed', 'sending', 'sent', 'skipped', 'shadow', 'failed'] },
      dueAt: Date,
      claimedAt: Date,
      at: Date,
      note: { type: String, maxlength: 300 },
    },

    // One reply at a time per number: a job holds this lease while it writes.
    replyLockUntil: { type: Date, default: null },

    lastInboundAt: { type: Date, default: null },
    lastMessageAt: { type: Date, default: Date.now },
    // "Hide chat" (admin / GTM head): off the panel list until the customer writes
    // again — recordInbound clears it. Nothing is deleted; "Hidden" lists them.
    hiddenAt: { type: Date, default: null },
    hiddenByName: { type: String, default: '' },
    // "Resolve": the team is done with this chat. `hiddenAt` is set with it, so every
    // list and count that skips hidden chats skips it too; the customer writing again
    // clears both. The log keeps each resolve and reopen.
    resolution: { type: LeadResolutionSchema, default: null },
    resolutionLog: {
      type: [{
        _id: false,
        type: { type: String, enum: ['resolve', 'reopen'], required: true },
        at: { type: Date, required: true },
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        byName: { type: String, default: '' },
        reason: { type: String, default: '' },
        note: { type: String, default: '' },
      }],
      default: undefined,
    },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, versionKey: false },
);

// The panel's two lists (newest first, keyset on lastMessageAt + _id).
WhatsAppConversationSchema.index({ lastMessageAt: -1, _id: -1 }, { name: 'wa_conversation_recent' });
WhatsAppConversationSchema.index(
  { needsHuman: 1, lastMessageAt: -1, _id: -1 },
  { name: 'wa_conversation_needs_human' },
);
// "My chats" — one salesperson's chats, newest first.
WhatsAppConversationSchema.index(
  { owner: 1, lastMessageAt: -1, _id: -1 },
  { name: 'wa_conversation_owner' },
);
WhatsAppConversationSchema.index(
  { expiresAt: 1 },
  { name: 'wa_conversation_ttl', expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: 'date' } } },
);

export default mongoose.models.WhatsAppConversation
  || mongoose.model('WhatsAppConversation', WhatsAppConversationSchema);
