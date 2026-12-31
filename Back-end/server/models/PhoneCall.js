import mongoose from 'mongoose';

/**
 * One customer phone call to the business number, as the telephony provider reported
 * it (Exotel today — services/calls/exotelProvider.js). Written only by the provider's
 * webhook (middleware/exotelWebhook.js); staff read it in the sales panel and the admin
 * panel ("Calls") and on a lead's page.
 *
 * Keyed by `<provider>:<call id>` (`_id`), like WhatsAppConversation is keyed by the
 * phone number: the once-only write of a call is one atomic upsert on `_id`, so a
 * replayed or doubled webhook is ONE row — and that holds before any index is built on
 * the live cluster (prod runs autoIndex off), which a unique index on a field would not.
 *
 * Provider-neutral on purpose: switching to another provider (e.g. Acefone) is a new
 * provider module that writes the same fields, not a second call log.
 *
 * `recordingUrl` is the provider's private link. It is never sent to a browser: staff
 * play a recording through GET /staff/calls/:id/recording, which fetches it with the
 * provider's API key on the server.
 */
export const CALL_STATUSES = Object.freeze({
  RINGING: 'ringing', // the call started; the final report has not arrived (yet)
  ANSWERED: 'answered',
  MISSED: 'missed',
});
export const CALL_STATUS_VALUES = Object.freeze(Object.values(CALL_STATUSES));

/** What an answered call did to who has the customer. */
export const CALL_OWNERSHIP_OUTCOMES = Object.freeze([
  'claimed', 'already_theirs', 'kept', 'closed', 'unknown_answerer', 'not_sales', 'no_customer',
]);

const personSnapshot = {
  type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null,
};

const PhoneCallSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true }, // `${provider}:${callId}`
    provider: { type: String, required: true, enum: ['exotel'] },
    callId: { type: String, required: true, maxlength: 100 },
    direction: { type: String, enum: ['inbound', 'outbound'], default: 'inbound' },

    // The customer: 10 significant digits (utils/identity.js normalizePhone), and the
    // spelling the provider sent, clipped.
    callerPhone: { type: String, default: null, maxlength: 20 },
    callerRaw: { type: String, default: '', maxlength: 30 },
    businessNumber: { type: String, default: '', maxlength: 30 },

    status: { type: String, enum: CALL_STATUS_VALUES, required: true },
    providerStatus: { type: String, default: '', maxlength: 40 },
    durationSec: { type: Number, default: 0, min: 0 },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date, default: null },
    // The final report arrived (answered / missed are settled, not guessed).
    finalAt: { type: Date, default: null },

    // One of our own people rang the business number (e.g. redialled it from their call
    // history). Kept in the log, but never a customer: no lead, no call back, not counted.
    internal: { type: Boolean, default: false },

    // The salesperson who answered, or the one phone rung on a missed call (matched by
    // their phone to a panel login). Null on an answered call = the report did not say.
    agent: personSnapshot,
    agentName: { type: String, default: '', maxlength: 100 },
    agentPhone: { type: String, default: null, maxlength: 20 },
    // How many different phones were rung (0 = the caller hung up before anyone was).
    rungCount: { type: Number, default: 0, min: 0 },
    // Who answered this caller's most recent earlier answered call — "their usual
    // salesperson", the same idea as the provider's sticky agent. Snapshot at write.
    usualAgent: personSnapshot,
    usualAgentName: { type: String, default: '', maxlength: 100 },

    // Who the caller is to us, matched by phone when the call was written.
    lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
    customerName: { type: String, default: '', maxlength: 120 },

    recordingUrl: { type: String, default: null, maxlength: 1000 },

    // A missed call waits on "To call back" until someone calls back. `owner` is who
    // should: the salesperson who was rung, else the caller's usual salesperson, else
    // nobody (anyone in sales may). Closed by the "Called back" button or by a later
    // answered call from the same number.
    callback: {
      needed: { type: Boolean, default: false },
      owner: personSnapshot,
      ownerName: { type: String, default: '', maxlength: 100 },
      doneAt: { type: Date, default: null },
      // Calls back that nobody picked up, as the salesperson reported them (they call from
      // their own phone, so no phone company tells us). The newest MAX_TRIES.
      tries: {
        type: [new mongoose.Schema({
          by: personSnapshot, byName: { type: String, default: '', maxlength: 100 }, at: { type: Date, required: true },
          late: { type: Boolean, default: false }, // tried after it was due
        }, { _id: false })],
        default: undefined,
      },
      // Call back by: CALLBACK_DUE_MIN office minutes after the miss. Past it, the GTM
      // head is told once (`escalatedAt`).
      dueAt: { type: Date, default: null },
      escalatedAt: { type: Date, default: null },
      // How many times this customer has tried since somebody last spoke to them.
      attempts: { type: Number, default: 1, min: 0 },
      // When the person who should call back was told (services/leadAutoAssign/waitingAlerts.js).
      alertedAt: { type: Date, default: null },
      // The "we will call you back" WhatsApp message (services/calls/callBackText.js).
      text: { type: String, enum: ['due', 'sending', 'sent', 'shadow', 'skipped', 'failed', null], default: null },
      doneBy: personSnapshot,
      doneByName: { type: String, default: '', maxlength: 100 },
      // 'called_again': they rang again and missed us again; the newer call carries on.
      how: { type: String, enum: ['button', 'answered_later', 'called_again', null], default: null },
    },

    // When the team was told this call is ringing (services/calls/ringAlert.js): once.
    ringAlertAt: { type: Date, default: null },
    // Who has the customer after an answered call (services/calls/callOwnership.js).
    ownership: {
      claimedAt: { type: Date, default: null }, // a server is working on it
      outcome: { type: String, enum: [...CALL_OWNERSHIP_OUTCOMES, null], default: null },
      lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
      owner: personSnapshot,
      ownerName: { type: String, default: '', maxlength: 100 },
      at: { type: Date, default: null },
    },
  },
  { timestamps: true, versionKey: false },
);

// Every list is newest first, keyset on (startedAt, _id).
PhoneCallSchema.index({ startedAt: -1, _id: -1 }, { name: 'phone_call_recent' });
// One salesperson's calls.
PhoneCallSchema.index({ agent: 1, startedAt: -1, _id: -1 }, { name: 'phone_call_agent' });
// The admin's answered / missed filter and the missed-call counts.
PhoneCallSchema.index({ status: 1, startedAt: -1, _id: -1 }, { name: 'phone_call_status' });
// A caller's calls (lead page, usual salesperson, closing their missed calls).
PhoneCallSchema.index({ callerPhone: 1, startedAt: -1 }, { name: 'phone_call_caller' });
// "To call back": only the open ones are indexed.
PhoneCallSchema.index(
  { 'callback.owner': 1, startedAt: -1, _id: -1 },
  { name: 'phone_call_callback_open', partialFilterExpression: { 'callback.needed': true } },
);

export default mongoose.models.PhoneCall || mongoose.model('PhoneCall', PhoneCallSchema);
