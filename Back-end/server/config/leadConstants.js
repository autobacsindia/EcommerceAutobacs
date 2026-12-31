/**
 * Shared Sales-CRM enums. Kept out of the model file so controllers/routes/
 * services can import them without tripping the repository-layer lint rule
 * (no direct `models/` imports outside repositories/).
 */

export const SOURCE_TYPES = [
  'consultation',
  'payment_pending',    // Order created, awaiting payment ("left at checkout")
  'payment_failed',     // Order payment attempt failed
  'payment_cancelled',  // Customer cancelled the payment popup (vs admin order-cancel)
  'order_cancelled',    // A placed order was cancelled (admin or customer) → re-engagement target
  'cart_abandoned',     // Cart with items, no order placed
  'backorder_waitlist', // Joined the waiting list for an on-backorder product → warm prospect
  'dormant_user',       // Registered account, never placed a paid order
  'whatsapp_chat',      // Wrote to the business WhatsApp and the assistant handed the chat to a person
  'partner_application', // A garage / workshop / dealer applied on /partnership (B2B, config/partnership.js)
  'instagram_comment',  // Commented a keyword on our Instagram reel/post and got the auto-DM (services/instagram)
  'instagram_dm',       // Wrote to us in an Instagram direct message (services/instagram/dmFollowUp.js)
  'qr_coupon',          // Scanned a campaign QR and got a personal coupon (services/qrCouponService.js)
  'phone_call',         // Rang the business number and a salesperson answered (services/calls/callOwnership.js)
  'gift_coupon',        // A salesperson's one-customer coupon, picked for a follow-up (services/couponFollowUp)
];

// Signals that mean "holds a coupon": such a lead shows its coupon, asks why they did not
// buy, and closes as won when the same person pays (services/couponFollowUp).
export const COUPON_SOURCES = Object.freeze(['qr_coupon', 'gift_coupon']);

/*
  Why someone with a coupon did not buy (owner 2026-12-29), recorded with a follow-up on a
  coupon lead. The labels are served to the website and the app. `other` needs a note.
*/
export const NO_BUY_REASONS = Object.freeze({
  price: 'Price too high',
  below_minimum: 'Order was below the coupon minimum',
  coupon_problem: 'Coupon did not work for them',
  payment_problem: 'Payment problem',
  website_problem: 'Problem on the website',
  delivery: 'Delivery charge or time',
  product_missing: 'Product not available or does not fit',
  bought_elsewhere: 'Bought elsewhere',
  later: 'Will buy later',
  just_looking: 'Was only looking',
  other: 'Other reason',
});
export const NO_BUY_REASON_KEYS = Object.keys(NO_BUY_REASONS);

export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'won', 'lost'];

// Team leads sheet: a lead someone is following up on with nothing logged for this
// many days gets a "No update for N days" tag. It is NOT released automatically —
// the GTM head decides (taking a lead away mid-deal surprises people).
export const LEAD_QUIET_DAYS = 7;

export const TERMINAL_LEAD_STATUSES = ['won', 'lost'];

/*
  Follow-up statuses on the GTM leads sheet (/team/leads). Each time someone
  follows up a lead they record one of these, with an optional note ('other'
  needs one). Saved as a `follow_up` history line; the newest one is also kept on
  the lead (followUpStatus) for the badge and the filter.

  What each does to the lead's own status (teamLeadService.recordFollowUp):
    responded, whatsapp, other  → new becomes contacted
    converted                   → moves forward to qualified, stays OPEN: a lead
                                  is marked won only by a real paid order
                                  (leadSyncService), never by hand
    not_interested              → closes it as lost
    no_response                 → no change
*/
export const FOLLOW_UP_STATUSES = Object.freeze({
  responded: 'Responded',
  whatsapp: 'WhatsApp',
  converted: 'Converted',
  no_response: 'No response',
  not_interested: 'Not interested',
  other: 'Others',
});
export const FOLLOW_UP_STATUS_KEYS = Object.keys(FOLLOW_UP_STATUSES);
export const FOLLOW_UP_NOTE_MAX = 500;

// Active (workable) statuses — a live lead a rep can still move. The pool/nurture
// counts, the re-score sweep, and the stale-follow-up sweep all operate on these;
// won/lost are closed and excluded. Single source of truth for the triplet.
export const OPEN_LEAD_STATUSES = ['new', 'contacted', 'qualified'];

/*
  WhatsApp leads vs Website leads (owner, 2026-12-12: "keep WhatsApp leads out of
  Website leads"). A lead whose ONLY signals are WhatsApp chats came in on
  WhatsApp: it is worked from the WhatsApp chats screen (the chat has an owner
  there) and is not on the Website leads sheet, its hot-soup alerts or its counts.
  A person who ALSO did something on the website (a consultation, a cart, a
  failed payment…) stays on Website leads — that signal is the website's.

  Display and filtering only: no lead is changed, moved or deleted. A lead with no
  sources at all (none exist today) counts as a website lead, so nothing vanishes.

  `$nor`, not `$or`: these are merged into filters that already carry their own
  `$or` (keyset cursors), and two `$or` keys in one object would overwrite.
*/
export const WHATSAPP_SOURCE = 'whatsapp_chat';
export const WHATSAPP_ONLY_LEAD = Object.freeze({
  'sources.type': WHATSAPP_SOURCE,
  sources: { $not: { $elemMatch: { type: { $ne: WHATSAPP_SOURCE } } } },
});
export const WEBSITE_LEAD = Object.freeze({ $nor: [WHATSAPP_ONLY_LEAD] });
/** The same rule for one lead already in memory. */
export const isWhatsAppOnlyLead = (lead) => {
  const types = (lead?.sources || []).map((s) => s?.type);
  return types.length > 0 && types.every((t) => t === WHATSAPP_SOURCE);
};

// Source types that represent a fresh, rep-workable action BY THE PERSON. When a
// new one of these lands on a CLOSED lead (won/lost), it starts a new sales cycle
// (reopen-with-history). `dormant_user` is deliberately EXCLUDED: it's a passive,
// time-based sweep signal and must never resurrect a rep's closed decision. See
// ADR-006. Used only by leadSyncService's reopen guard.
export const REOPEN_SOURCE_TYPES = SOURCE_TYPES.filter((t) => t !== 'dormant_user');

// Badge priority when a person has several signals — highest wins `primarySource`.
export const SOURCE_PRIORITY = {
  order_cancelled: 8,  // strongest re-engagement signal — they placed AND cancelled a real order
  payment_failed: 7,
  payment_cancelled: 6,
  payment_pending: 5,
  consultation: 4,
  partner_application: 4, // a business asking to partner — as warm as a consultation
  whatsapp_chat: 4,      // wrote to us and is waiting for a person — as warm as a consultation
  backorder_waitlist: 3, // named a specific product they want — warm, on par with a consultation
  qr_coupon: 3,          // gave name, phone and email for a coupon — wants to buy, not yet in touch
  gift_coupon: 3,        // a salesperson made them a coupon, as warm as a QR one
  phone_call: 4,         // rang us and spoke to a salesperson — as warm as a consultation
  instagram_dm: 4,       // wrote to us on Instagram and is waiting for an answer, like whatsapp_chat
  instagram_comment: 3,  // asked for details under a reel — interested, not yet talking to us
  cart_abandoned: 2,
  dormant_user: 1,
};

// Intent contribution (of the 0–100 leadScore) for the strongest source a person
// carries. Absolute band 0–45 — mirrors SOURCE_PRIORITY's ordering but tuned as a
// hotness weight: a stalled *payment* is far more sales-ready than an abandoned
// cart, which beats a passive never-purchased signup. See utils/leadScore.js.
export const SOURCE_INTENT_SCORE = {
  order_cancelled: 45,   // placed a real order then cancelled — hottest re-engagement
  payment_failed: 42,    // tried to pay, card/bank declined — very live
  payment_cancelled: 38, // dismissed the payment popup
  payment_pending: 34,     // reached checkout, never paid ("left at checkout")
  consultation: 26,        // asked for advice — warm, needs nurture
  partner_application: 30, // a business asked to partner — repeat B2B buyer, call back fast
  whatsapp_chat: 26,       // asked on WhatsApp and is waiting for a person
  backorder_waitlist: 24,  // wants a specific out-of-stock product — warm buy intent
  qr_coupon: 25,           // holds a 7-day coupon and left a phone number — call while it is valid
  gift_coupon: 25,         // asked a salesperson, was given a coupon, did not buy
  phone_call: 28,          // took the trouble to ring us
  instagram_dm: 26,        // asked us something on Instagram, as warm as a WhatsApp chat
  instagram_comment: 20,   // commented a keyword for the link — interest, no contact number yet
  cart_abandoned: 16,      // items in cart, never checked out
  dormant_user: 4,       // passive: registered, never bought
};

// The one source that is a passive marketing/nurture segment, not a rep worklist
// item. Excluded from the default active pipeline view and surfaced under its own
// "Nurture" bucket. See leadController buildListQuery + docs (never resurrects a
// closed cycle either — REOPEN_SOURCE_TYPES).
export const NURTURE_SOURCE = 'dormant_user';

// Lead status → Consultation status (mirror out).
export const LEAD_TO_CONSULTATION = {
  new: 'new',
  contacted: 'contacted',
  qualified: 'contacted',
  won: 'completed',
  lost: 'cancelled',
};

// Consultation status → Lead status (mirror in).
export const CONSULTATION_TO_LEAD = {
  new: 'new',
  contacted: 'contacted',
  completed: 'won',
  cancelled: 'lost',
};

/*
  Meta leads: next follow-up deadlines (services/metaLeadDeadlineService.js).
  Deadlines and reminders live inside office hours, India time: a follow-up set
  for 9 pm moves to opening time the next working day, and nobody is pinged at night.
*/
export const META_LEAD_OFFICE = Object.freeze({
  // No hours of its own: each day uses the company's (config/officeHours.js).
  // 0 = Sunday … 6 = Saturday
  days: Object.freeze([1, 2, 3, 4, 5, 6]),
});
export const META_LEAD_REMINDER_MIN = 10; // pop-up this long before a deadline
export const META_LEAD_ESCALATE_HEAD_MIN = 2 * 60; // overdue this long → GTM head
export const META_LEAD_ESCALATE_MANAGERS_MIN = 24 * 60; // overdue this long → admin + Marketing head
export const META_LEAD_FIRST_FOLLOW_UP_MIN = 60; // office minutes after taking a lead
export const META_LEAD_NEXT_MAX_DAYS = 60; // furthest a next follow-up may be set
export const META_LEAD_REASON_MIN = 5; // characters: "ok" is not a reason
export const META_LEAD_REASON_MAX = 500;
/*
  Resolve (owner 2026-12-27): the team closes a lead it no longer needs to contact.
  On a website lead this IS status `lost` (there is no second closed state); on a Meta
  lead it is `resolution`. The label is served to the website and the app, so both
  always show the same words. `other` needs a note.
*/
export const RESOLVE_REASONS = Object.freeze({
  not_interested: 'Not interested',
  wrong_number: 'Wrong number',
  bought_elsewhere: 'Bought elsewhere',
  already_bought: 'Already bought from us',
  duplicate: 'Duplicate',
  other: 'Other',
});
export const RESOLVE_REASON_KEYS = Object.keys(RESOLVE_REASONS);
// A Meta lead marked "Not interested" before Resolve existed counts as resolved too:
// no data was rewritten for it, so both clauses must stay.
export const META_LEAD_RESOLVED = Object.freeze({ $or: [{ 'resolution.at': { $type: 'date' } }, { followUpStatus: 'not_interested' }] });
export const META_LEAD_OPEN = Object.freeze({ 'resolution.at': null, followUpStatus: { $ne: 'not_interested' } });
export const isMetaLeadResolved = (d) => !!d?.resolution?.at || d?.followUpStatus === 'not_interested';

// These close the lead: no next follow-up is asked for.
export const FOLLOW_UP_CLOSING = Object.freeze(['converted', 'not_interested']);

/*
  Automatic lead hand-out (services/leadAutoAssign/, owner 2026-12-19). Every new
  Website lead and Meta lead goes to the next salesperson in turn; untouched after
  the time below (office minutes), it moves on once; missed again, the GTM head hears.
  A lead that arrived outside office hours waits for opening time and gets the longer window:
  ~20 overnight leads land at once and nobody can call six in 15 minutes.
*/
export const LEAD_AUTO_ASSIGN = Object.freeze({
  touchMin: 15, // office minutes to touch a lead given during office hours
  overnightTouchMin: 60, // … one that arrived at night / on Sunday
  maxRounds: 2, // first owner + one move; then it stays and the GTM head is told
  lookbackHours: 72, // never reach further back than this (a long weekend + slack)
  // A lead still waiting on its deadline was handed out within the look-back and can wait
  // at most two rounds (≈ two days each over a weekend). The due sweep reads only leads
  // written this recently, which lets it ride existing indexes instead of a full scan.
  dueLookbackDays: 10,
  batch: 100, // leads per source per sweep: a backlog drains over a few minutes
  counter: 'lead-auto-assign', // its own turn order, apart from WhatsApp chats'
  waitingAlertEveryMin: 30, // a WhatsApp customer still waiting: at most one alert per chat this often
});
// The website lead signals that are not auto-assigned: dormant sign-ups (a nurture
// list, not someone asking), WhatsApp-only leads (their chat already has an owner) and
// Instagram chats (owner 2026-12-24: GTM pick their own).
export const NOT_AUTO_ASSIGNED_SOURCES = Object.freeze(['dormant_user', 'whatsapp_chat', 'instagram_dm', 'phone_call']);
