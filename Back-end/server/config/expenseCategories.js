/**
 * What each team may claim an expense for, and in which currencies — the ONE
 * list. services/paymentRequestService.js enforces it, and the team panel's
 * form is drawn from it (GET /payment-requests/expense-options), so the
 * dropdown can never offer something the server would refuse.
 *
 * `noteRequired`: the "Details" box must say what it was (at least 3 letters).
 * Elsewhere it is optional.
 *
 * ── OLD RECORDS ─────────────────────────────────────────────────────────────────
 * Until 2026-10 every team shared one list: fuel | travel | food | purchase |
 * other. Those values stay on the records raised with them — nothing is
 * rewritten — and LEGACY_LABELS keeps them readable. A team's list is checked
 * only when an expense is raised, or when an edit CHANGES its category: an old
 * procurement "fuel" expense can still be corrected as it is.
 *
 * ── CURRENCY ────────────────────────────────────────────────────────────────────
 * `amount` on a request is ALWAYS rupees: what the admin pays and what every
 * total adds up. A foreign-currency expense is raised and approved in its own
 * currency (`currency`, `foreignAmount`) — "THB 22,950" — with `amount` 0: the
 * rupees are not known until the bank debits them, and the admin records that
 * debit when paying (`fxRate` is then worked out from it). Never a live rate,
 * never the client's own sum. Older requests were raised with a quoted rate
 * typed in, and keep it.
 */

export const OTHER = 'other';

const c = (value, label, noteRequired = false) => Object.freeze({ value, label, noteRequired });
const others = c(OTHER, 'Others', true);

/*
  Reimbursement (owner, 2026-11-21): a staff member claiming back what they spent
  themself — Fuel (km × the admin's per-km rate, worked out by the server), Food,
  Transportation or Others. Every team has it, first on the list. Its sub-type,
  km and rate live on the request's `reimbursement` (services/reimbursement.js);
  "Others" needs details, checked there rather than by `noteRequired`.
*/
export const REIMBURSEMENT = 'reimbursement';
const reimbursement = c(REIMBURSEMENT, 'Reimbursement');

/*
  Custom payment (owner, 2026-11-30): a free-form payment that fits no other
  option — rows of description × qty × rate (+ GST, discount), worked out by the
  server (services/customPayment.js). Its own category name, payment mode and date
  live on the request's `custom`. Accounts and operations (owner, 2026-12-02: an
  office-supplies purchase — creamer, coffee, garbage bags — raised for approval
  with its own items) have it. Being on a team's list is what lets that team raise
  one: the server checks the list, so every other team is still refused.
*/
export const CUSTOM = 'custom';
const custom = c(CUSTOM, 'Custom payment');

/** Team (config/staff.js STAFF_TEAMS value) → the options it may choose, in order. */
export const TEAM_EXPENSE_CATEGORIES = Object.freeze({
  procurement: Object.freeze([
    reimbursement,
    // Buying stock for an order outside a supplier payment (owner, 2026-11-20).
    c('product_purchase', 'Product purchase'),
    c('import_purchase', 'Import purchase'),
    c('forwarder_cha', 'Freight forwarder / CHA (customs agent)'),
    // Courier / shipping cost of sending an order out.
    c('dispatch', 'Dispatch (courier / shipping)'),
    others,
  ]),
  accounts: Object.freeze([
    reimbursement,
    custom,
    c('gst', 'GST', true),
    c('salary', 'Salary', true),
    c('epf', 'EPF', true),
    others,
  ]),
  // Fuel / Food / Travel stay as typed-amount options beside Reimbursement
  // (owner, 2026-11-25: #593 had folded them into Reimbursement only, and the
  // team lost options it uses). A fuel claim worked out by km is Reimbursement →
  // Fuel; a fuel bill paid as it is stays "Fuel". tests/teamExpenseCategories
  // pins this list so it cannot shrink silently again.
  operations: Object.freeze([
    reimbursement,
    custom,
    c('fuel', 'Fuel'),
    c('food', 'Food'),
    c('travel', 'Travel'),
    others,
  ]),
  marketing: Object.freeze([
    reimbursement,
    c('meta_ads', 'Meta ads'),
    c('google_ads', 'Google ads'),
    c('claude', 'Claude'),
    c('tools', 'Tools', true),
    others,
  ]),
  developer: Object.freeze([
    reimbursement,
    c('hosting', 'Servers & hosting'),
    c('domains', 'Domains'),
    c('software', 'Software subscriptions'),
    c('ai_tools', 'AI tools'),
    others,
  ]),
  hr: Object.freeze([
    reimbursement,
    c('recruitment', 'Recruitment (job ads, agencies)'),
    c('training', 'Training'),
    c('staff_welfare', 'Staff welfare'),
    others,
  ]),
  // GTM (stored as 'sales').
  sales: Object.freeze([
    reimbursement,
    c('customer_travel', 'Travel to customers (fuel, cab, train)'),
    c('customer_food', 'Food with customers'),
    c('samples', 'Samples / demo items'),
    c('courier', 'Courier'),
    others,
  ]),
});

/** A team added to config/staff.js before it has a list here can still claim — as "Others", with details. */
const FALLBACK = Object.freeze([reimbursement, others]);

/**
 * A subscription / due marked paid (services/subscriptionDueService.js "Mark
 * paid"). Never on a team's list: only that step raises it, so nobody picks it by hand.
 */
export const SUBSCRIPTION_CATEGORY = 'subscription';

/**
 * A payment owed to a saved courier partner (services/courierPaymentService.js, owner
 * 2026-12-15). Never on a team's list either: it is recorded from Courier partners,
 * which links the partner, so nobody picks it by hand on the expense form.
 */
export const COURIER_CATEGORY = 'courier_partner';

/**
 * Pay: what each person earns (services/hr/payroll/payouts.js raises one 'salary'
 * request per payslip) and its EPF. Kept out of any view of another team's payments
 * that is not accounts' or the admin's.
 */
export const PAYROLL_CATEGORIES = Object.freeze(['salary', 'epf']);

/** The shared list every team used before per-team lists (still on old records). */
export const LEGACY_LABELS = Object.freeze({
  fuel: 'Fuel',
  travel: 'Travel',
  food: 'Food',
  purchase: 'Purchase for the company',
  other: 'Others',
});

/** A reimbursement's sub-types, in the order shown. */
export const REIMBURSEMENT_TYPES = Object.freeze([
  Object.freeze({ value: 'fuel', label: 'Fuel' }),
  Object.freeze({ value: 'food', label: 'Food' }),
  Object.freeze({ value: 'transport', label: 'Transportation' }),
  Object.freeze({ value: 'other', label: 'Others' }),
]);
export const reimbursementTypeLabel = (t) => REIMBURSEMENT_TYPES.find((x) => x.value === t)?.label || '';

/** Codes the requester may pick, in the order shown. INR first: it is the default. */
export const EXPENSE_CURRENCIES = Object.freeze([
  Object.freeze({ code: 'INR', label: 'Indian rupee (₹)' }),
  Object.freeze({ code: 'USD', label: 'US dollar' }),
  Object.freeze({ code: 'EUR', label: 'Euro' }),
  Object.freeze({ code: 'GBP', label: 'UK pound' }),
  Object.freeze({ code: 'JPY', label: 'Japanese yen' }),
  Object.freeze({ code: 'CNY', label: 'Chinese yuan' }),
  Object.freeze({ code: 'THB', label: 'Thai baht' }),
  Object.freeze({ code: 'AED', label: 'UAE dirham' }),
  Object.freeze({ code: 'SGD', label: 'Singapore dollar' }),
  Object.freeze({ code: 'HKD', label: 'Hong Kong dollar' }),
  Object.freeze({ code: 'MYR', label: 'Malaysian ringgit' }),
  Object.freeze({ code: 'KRW', label: 'Korean won' }),
  Object.freeze({ code: 'TWD', label: 'Taiwan dollar' }),
]);
export const BASE_CURRENCY = 'INR';

/*
  Every team may pay in any currency on the list (owner decision 2026-11-05: "every
  amount box has the currencies — we do not pay only in rupees"). It was
  procurement only. A foreign bill is approved in its own currency and its rupees
  are recorded when paid (the bank debit), the same for every team.
  Money the CUSTOMER pays or gets back (quotes, refunds) is rupees only and does
  not use this list.
*/

/** Rate guard: rupees for ONE unit. A won is ~₹0.06, a pound ~₹110; a bank debit implying a rate outside this is a typo. */
export const MIN_FX_RATE = 0.0001;
export const MAX_FX_RATE = 1000;

export const categoriesFor = (team) => TEAM_EXPENSE_CATEGORIES[team] || FALLBACK;

export const findCategory = (team, value) => categoriesFor(team).find((x) => x.value === value) || null;

/**
 * Must the details be filled for this category? A team option says so itself.
 * A value no longer on the team's list (an old record) was raised when details
 * were required on every expense, so it keeps that rule — which no old record
 * breaks, because each was saved with them.
 */
export const noteRequiredFor = (team, value) => findCategory(team, value)?.noteRequired ?? true;

const ALL_LABELS = Object.freeze(Object.assign(
  {},
  LEGACY_LABELS,
  ...Object.values(TEAM_EXPENSE_CATEGORIES).map((list) => Object.fromEntries(list.map((x) => [x.value, x.label]))),
  { supplier: 'Supplier payment', [SUBSCRIPTION_CATEGORY]: 'Subscription / due', [COURIER_CATEGORY]: 'Courier partner payment' },
));

/** The readable name of any category ever stored — new, old, or 'supplier'. Unknown values show as stored. */
export const categoryLabel = (value) => ALL_LABELS[value] || String(value || '');

export const currenciesFor = () => EXPENSE_CURRENCIES;

export const isCurrencyAllowed = (team, code) => currenciesFor(team).some((x) => x.code === code);

/** What the form needs for one team. */
export const expenseOptionsFor = (team) => ({
  team,
  categories: categoriesFor(team).map((x) => ({ ...x })),
  currencies: currenciesFor(team).map((x) => ({ ...x })),
  baseCurrency: BASE_CURRENCY,
});

/**
 * For the Payments list's "What for" filter: every category a viewer can meet on
 * the list, with its name. A team sees its own options plus the old shared ones
 * (its old records carry them); `null` (admin / accounts) means every team's.
 * 'supplier' is the supplier-payment kind, filtered by type instead.
 */
export function filterCategories(team = null) {
  const lists = team ? [categoriesFor(team)] : Object.values(TEAM_EXPENSE_CATEGORIES);
  const seen = new Map();
  for (const list of lists) {
    for (const x of list) {
      if (seen.has(x.value)) continue;
      seen.set(x.value, x.label);
      // "Reimbursement – Fuel" etc. (listQuery reads `reimbursement:<type>`).
      if (x.value === REIMBURSEMENT) for (const t of REIMBURSEMENT_TYPES) seen.set(`${REIMBURSEMENT}:${t.value}`, `${x.label} – ${t.label}`);
    }
  }
  for (const [value, label] of Object.entries(LEGACY_LABELS)) if (!seen.has(value)) seen.set(value, label);
  if (!team || ['procurement', 'operations'].includes(team)) seen.set(COURIER_CATEGORY, ALL_LABELS[COURIER_CATEGORY]);
  return [...seen].map(([value, label]) => ({ value, label }));
}

/** Category values whose name contains `word` (case-insensitive), for the list's search. */
export const categoriesNamed = (word) => {
  const w = String(word).toLowerCase();
  return Object.entries(ALL_LABELS).filter(([v, label]) => v !== 'supplier' && label.toLowerCase().includes(w)).map(([v]) => v);
};
