/**
 * Feature switches — the list of every app and every switch the Developer head can
 * turn on or off from /team/features.
 *
 * The list lives in CODE on purpose. The database (models/FeatureFlag.js) stores only
 * the switches someone has changed. So:
 *   - a new switch appears with the deploy that adds its feature, already at its default;
 *   - a database row for a switch that is no longer listed here is ignored, so a removed
 *     feature can never be "switched" back on by stale data;
 *   - if the database is unreachable, every app gets these defaults (see
 *     services/featureFlagService.js) — nothing crashes and nobody is locked out.
 *
 * Never list here: login, cart, checkout, payment / Razorpay, the payment webhook,
 * order tracking, or this switch page itself. Turning one of those off by mistake
 * stops sales or leaves a paid customer without an order; an emergency there is a
 * deploy, not a switch. tests/featureFlags.test.js fails if one sneaks in.
 *
 * Not listed because marketing already switches them on/off on their own screens, and
 * a second off-switch elsewhere would contradict theirs: the festive theme
 * (/team/marketing/festival-theme) and the spin-the-wheel campaign (/team/marketing/spin).
 *
 * `risky: true` switches need the feature's label typed back to turn OFF (the
 * second step) — e.g. clock-in, where off means attendance stops being recorded.
 *
 * `audience` decides who may READ an app's switches:
 *   public — anyone (storefront, customer app, partner app — partner users are
 *            suppliers, not staff). Only switch names and on/off go out; nothing secret.
 *   staff  — a signed-in active staff member or admin (staff panel and staff apps).
 */

export const FEATURE_APPS = Object.freeze({
  storefront: { label: 'Website (storefront)', audience: 'public' },
  'team-panel': { label: 'Staff panel (/team)', audience: 'staff' },
  'customer-app': { label: 'Autobacs customer app', audience: 'public' },
  'rv-team': { label: 'RV Team (employee app)', audience: 'staff' },
  'rv-workspace': { label: 'RV Workspace', audience: 'staff' },
  'rv-chats': { label: 'RV Chat', audience: 'staff' },
  'partner-app': { label: 'Partner app', audience: 'public' },
});

export const FEATURE_APP_KEYS = Object.freeze(Object.keys(FEATURE_APPS));

const f = (key, label, description, extra = {}) =>
  Object.freeze({ key, label, description, defaultEnabled: true, risky: false, ...extra });

export const FEATURE_FLAGS = Object.freeze({
  storefront: [
    f('rexa-chat', 'Rexa chat bot', 'The AI chat that answers customers — on the website and in the customer app. Off = the FAQ help bot instead.'),
    f('installer-finder', 'Installer finder', 'The "find an installer near you" page and links.'),
    f('reviews', 'Reviews', 'Customer reviews on product pages.'),
    f('questions', 'Product questions', 'Ask a question on a product page, and the answered ones.'),
    f('wishlist', 'Wishlist', 'Save products to a wishlist.'),
    f('consultation', 'Book a consultation', 'The consultation booking page and buttons.'),
    f('blog', 'Blog', 'Blog articles and links to them.'),
    // Off unless switched on. Smallest numbers shown: config/livePresence.js.
    f('live-visitors', 'Live visitor count', 'How many people are on the website now, and viewing each product now. Real numbers only, shown from 1 person. Signed-in staff are not counted and do not see it.', { defaultEnabled: false }),
    // Off until the owner says to go live. Off = nothing is collected and nobody is asked.
    f('customer-behaviour', 'Customer behaviour', 'Records how visitors use the website (pages, searches, cart, checkout steps) for the Customer behaviour page, and asks each visitor whether we may remember their visit. Off = nothing is recorded and the question is not shown.', { defaultEnabled: false }),
    // Off until procurement and Sachin sign off. The backend alone reads it, so the website,
    // the app, emails and WhatsApp all follow this one switch (services/shipsFromView.js).
    f('ships-from', 'Ships-from information', 'Tells customers that orders ship through our nationwide warehouse network, then the city once procurement confirms it ("Partner warehouse, Delhi"). Covers the website, customer app, emails, WhatsApp and app alerts. Turning it on messages nobody by itself.', { defaultEnabled: false }),
    // Off until the owner says to go live. Off = no terms
    // page, no "pre-order" on any product and no NEW booking. Bookings already placed carry
    // on: the payment webhook, balance requests and refunds never read this switch.
    f('advance-booking', 'Pre-orders', 'GTM can send an item that is coming later as an on-order booking. Accounts approves it, then the customer pays 50% on a private link and the rest before dispatch. Also shows the Pre-Order Terms page, its footer link and the FAQs. Turning it off stops new bookings only.', { defaultEnabled: false }),
    f('product-change-email', 'Product changed email', 'Emails the customer when the Marketing head changes a product in their order. Turning it back on sends nothing for changes already made.'),
  ],
  'team-panel': [
    f('sprocket', 'Sprocket AI', 'The staff AI assistant.'),
    f('chat-calls', 'Team-chat calls', 'Voice calls inside team chat.'),
    f('lessons', 'Lessons / training', 'Training lessons for staff.'),
    f('roav-points', 'Roav points', 'Staff points and leaderboards.'),
    f('sales-playbook', 'Sales playbook', 'The GTM sales playbook page.'),
    f('whatsapp-chats', 'WhatsApp chats', 'Customer WhatsApp conversations in the panel.'),
    f('google-reviews', 'Google reviews', 'The Google reviews screen.'),
    f('calendar', 'Sales calendar', 'Follow-ups, dues, meetings and tasks by date.'),
    // Off until the owner has seen it; admins see it either way.
    f('company-calendar', 'Company calendar', 'The calendar for every team: meetings, holidays, leave, salary date and events. Admins always see it.', { defaultEnabled: false }),
    // Off until Google has answered the licence question and the owner says to go live.
    f('google-services', 'Google services', 'Staff use their department\'s Google account through our system: outside guests on meetings and Meet links. Admins can always set it up and try it.', { defaultEnabled: false }),
    // Off until every team's part is built and tried. An order whose journey has started keeps it either way.
    f('installer-journey', 'Installer journey', 'Orders that need an installer are followed by Operations, GTM and Procurement until the vehicle is back with the customer. Off = only the installer note and list. Turning it on messages no customer.', { defaultEnabled: false }),
    f('installer-customer-messages', 'Installation date email', 'Emails the customer once the customer and the installer agree on a date, and again if it changes. Read the wording first: Admin → Installer needed. Off = GTM tells the customer.', { defaultEnabled: false }),
    // Off until the owner picks the day. Only orders placed after it is turned on are in it (services/lifeCycle/).
    f('life-cycle', 'Customer call and handover steps', 'GTM records a call with the customer on every new sale: what they need, fitting or not, and the handover date. An order our team sold, or one that needs fitting, cannot be dispatched until that call is recorded; a team head or an admin can allow it with a reason. When fitting is needed, Operations checks the product with photos when it reaches us, and it cannot be sent to the garage until that check and the garage are confirmed. A supplier payment that is not on an order asks whether it is for a customer. After the handover GTM asks the customer how it went. Covers only orders placed after it is turned on. Off = nobody is asked and nothing is held.', { defaultEnabled: false }),
  ],
  'customer-app': [
    // Off by default: owner 2026-12-11 — only one sample car so far. It also needs an app
    // build made with EXPO_PUBLIC_GARAGE_3D=1 (eas.json sets it from 2026-12-21); on an older
    // build this switch does nothing. The 3D "showroom" screen IS this garage, so it has no
    // switch of its own (a separate "Showroom" switch was removed 2026-12-21: it did nothing).
    f('garage-3d', 'Garage (3D car)', 'The 3D garage tab. Shows only in an app build that includes it.', { defaultEnabled: false }),
    f('reels', 'Reels', 'Short product videos.'),
    f('installers', 'Installers', 'Find an installer.'),
    f('reviews', 'Reviews', 'Product reviews.'),
    f('questions', 'Product questions', 'Ask a question on a product page, and the answered ones.'),
    f('saved', 'Saved items', 'Save products for later.'),
    f('price-drop-alerts', 'Price drop alerts', 'One notification when a saved product gets cheaper, at most one a day per customer.', { defaultEnabled: false }),
  ],
  'rv-team': [
    f('clock-in', 'Clock-in (face check)', 'Marking attendance with a face check. Off = attendance stops being recorded.', { risky: true }),
    f('leave', 'Leave', 'Applying for leave.'),
    f('payslips', 'Payslips', 'Viewing and sharing payslips.'),
    f('approvals', 'Approvals', 'Heads approving leave and requests.'),
    f('team-calendar', 'Team calendar', 'Who is in or on leave.'),
    f('company-calendar', 'Company calendar', 'Meetings, holidays, leave, salary date and events for every team. Admins always see it.', { defaultEnabled: false }),
    f('alarm', 'Alarm', 'The clock-in reminder alarm.'),
    f('documents', 'Documents', 'Employee documents.'),
  ],
  'rv-workspace': [
    f('sprocket', 'Sprocket AI', 'The staff AI assistant.'),
    f('leads', 'Leads', 'Sales leads.'),
    f('tasks', 'Tasks', 'Team tasks.'),
    f('training', 'Training', 'Training lessons.'),
    f('roav-points', 'Roav points', 'Staff points.'),
    f('shipping-calculator', 'Shipping calculator', 'Delivery cost calculator.'),
    f('meta-leads', 'Meta leads', 'Leads from Facebook / Instagram ads.'),
    f('calendar', 'Sales calendar', 'Follow-ups, dues, meetings and tasks by date.'),
  ],
  'rv-chats': [
    f('calls', 'Calls', 'Voice calls.'),
    f('mentions', 'Mentions', 'The mentions tab.'),
    f('starred', 'Starred', 'Starred messages.'),
    f('tasks', 'Make a task', 'Making a staff task from a chat message.'),
  ],
  'partner-app': [
    f('scan', 'Barcode scan', 'Scanning product barcodes.'),
    f('serials', 'Serials', 'Serial number tracking.'),
    f('labels', 'Labels', 'Printing labels.'),
    f('stock-count', 'Stock count', 'Counting stock in a session.'),
    f('reorder', 'Reorder', 'Reorder suggestions.'),
    f('import', 'Import', 'Bulk importing products.'),
    f('expenses', 'Expenses', 'Recording expenses.'),
  ],
});

/** Words that must never appear in a switch key — the money and access paths. */
export const FORBIDDEN_FLAG_WORDS = Object.freeze([
  'login', 'signin', 'sign-in', 'auth', 'cart', 'checkout', 'payment', 'pay', 'razorpay',
  'webhook', 'order', 'track', 'feature',
]);

export const isFeatureApp = (app) => Object.prototype.hasOwnProperty.call(FEATURE_APPS, app);

export const findFlagDef = (app, key) =>
  (isFeatureApp(app) ? FEATURE_FLAGS[app].find((d) => d.key === key) : undefined) || null;

/** The coded defaults for one app: { key: boolean }. */
export const defaultFlagsFor = (app) =>
  Object.fromEntries((FEATURE_FLAGS[app] || []).map((d) => [d.key, d.defaultEnabled]));

export const FEATURE_CACHE_PREFIX = 'public:features:';
export const featureCacheKey = (app) => `${FEATURE_CACHE_PREFIX}${app}`;
/** Seconds. Every change purges the key, so this only bounds a missed purge. */
export const FEATURE_CACHE_TTL = 300;
/** The live event type sent to open staff-panel tabs (routes/chat.js stream). */
export const FEATURE_EVENT = 'features';
