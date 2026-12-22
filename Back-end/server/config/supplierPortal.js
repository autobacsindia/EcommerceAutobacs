/**
 * Autobacs Partner (supplier app) — shared constants. One place so the supplier
 * API, the procurement API, the tests and the mobile app agree.
 */
export const SUPPLIER_TOKEN_AUDIENCE = 'autobacs-partner';
export const SUPPLIER_TOKEN_TTL = '30d';
// Domain-separation label for the supplier signing key (middleware/supplierAuth.js).
export const SUPPLIER_KEY_LABEL = 'autobacs-partner-token-v1';

// What a supplier may set. `backorder` is a staff-only status.
export const SUPPLIER_AVAILABILITY = Object.freeze(['in', 'low', 'out']);
export const GST_RATES = Object.freeze([0, 5, 12, 18, 28]);

// Margin = profit ÷ selling price WITHOUT GST, in basis points (1% = 100 bp) —
// the same definition as the procurement price calculator
// (Front-end/web/src/components/procurement/pricing.ts, priceBy 'margin').
// Used when no MarginRule row exists. Owner-approved starting point 2026-11-22.
export const DEFAULT_MARGIN_BP = 3000; // 30%
export const DEFAULT_FLOOR_BP = 1000;  // 10% — selling below this needs an explicit override
export const MAX_MARGIN_BP = 9000;
// The minimum margin on what procurement BUYS for an order (models/MarginConfig.js):
// customer's price (with GST, after coupon) vs the supplier's bill (with GST).
// Below it needs a reason and accounts' approval. Owner, 2026-11-26: 30%.
export const DEFAULT_BUY_MIN_BP = 3000;

export const MAX_LISTING_IMAGES = 6;
export const MAX_COST_PAISE = 100_000_000; // ₹10,00,000 per unit — anything above is a typo

// ── Supplier inventory (their own stock; never drives the storefront by itself) ──
// Owner, 2026-11-29: quantities live in supplier records ONLY. The storefront keeps
// the in/low/out the supplier (or staff) set; making quantity drive it is an owner call.
export const MAX_STOCK_QTY = 1_000_000;
export const MAX_VARIANTS = 20;
export const MAX_FITMENT_ROWS = 50;
// Why stock moved. `count` = "I counted, there are N" (sets the number).
// `transfer` = moved between two of the supplier's godowns (the total does not change).
export const STOCK_REASONS = Object.freeze(['opening', 'received', 'sold', 'returned', 'damaged', 'count', 'adjust', 'transfer']);
export const STOCK_IN_REASONS = Object.freeze(['received', 'returned', 'adjust']);
export const STOCK_OUT_REASONS = Object.freeze(['sold', 'damaged', 'adjust']);

// ── Godowns (owner, 2026-12-10) ─────────────────────────────────────────────
// Every supplier has a main godown; these are the extra places they keep stock.
// A product's stock at the main godown is its total minus what the others hold,
// so stock counted before godowns existed simply sits in the main godown.
export const MAX_GODOWNS = 10;
export const GODOWN_NAME_MAX = 40;
export const MAIN_GODOWN_DEFAULT_NAME = 'Main godown';

// ── Serial numbers (owner, 2026-12-10) — e.g. dash cams, batteries under warranty ──
// A serial-tracked product changes stock only with the serials that moved, so
// its count and its in-stock serials always match.
export const SERIAL_STATUSES = Object.freeze(['in_stock', 'sold', 'damaged', 'missing']);
export const SERIAL_MAX_LEN = 40;
export const SERIALS_PER_MOVE_MAX = 500;
export const SERIALS_PAGE_MAX = 100;
// Picked units per label link: their ids ride in the link's token, so keep it a sane URL.
export const LABEL_MAX_UNIT_IDS = 100;

// ── The supplier's private expenses ledger (owner, 2026-11-29) ────────────────
export const EXPENSE_CATEGORIES = Object.freeze(['purchase', 'rent', 'salaries', 'transport', 'utilities', 'repairs', 'marketing', 'tax', 'other']);
export const EXPENSE_METHODS = Object.freeze(['cash', 'upi', 'bank', 'card', 'cheque', 'other']);
export const MAX_EXPENSE_PAISE = 10_000_000_00; // ₹1 crore — one expense line
export const EXPENSE_REPORT_MAX_MONTHS = 12;

// ── The supplier's stock report (owner, 2026-12-09: suppliers run their own stock) ──
// Rows shown in "what you have now"; past this the report says there are more.
export const STOCK_REPORT_MAX_ROWS = 2000;
// Longest date range for "what moved" (one aggregation over the owner's moves).
export const STOCK_REPORT_MAX_DAYS = 366;
export const SALES_INSIGHT_DAYS = Object.freeze([7, 30, 90]);
// Stock takes: a page of the list, and how many "not counted" products are kept / shown.
export const STOCK_TAKES_PAGE_MAX = 50;
export const STOCK_TAKE_NOT_COUNTED_MAX = 500;
// Monthly payment statement: rows per section, and its 10-minute PDF / CSV link.
export const STATEMENT_MAX_ROWS = 500;
export const STATEMENT_LINK_TTL_SECONDS = 10 * 60;
export const STATEMENT_LINK_AUDIENCE = 'autobacs-partner-statement';
export const STATEMENT_KEY_LABEL = 'autobacs-partner-statement-v1';

// ── Printed barcode labels (owner, 2026-12-10) ───────────────────────────────
// The app asks for a short-lived link and opens the PDF in the phone's browser
// (which can print or share it), so no native print module is needed.
export const LABEL_LINK_TTL_SECONDS = 10 * 60;
export const LABEL_LINK_AUDIENCE = 'autobacs-partner-labels';
export const LABEL_KEY_LABEL = 'autobacs-partner-labels-v1';
export const LABEL_MAX_ITEMS = 50; // different products/variants in one sheet run
export const LABEL_MAX_COPIES = 200; // of one item
export const LABEL_MAX_TOTAL = 1000; // labels in one PDF
// Narrowest bar a phone camera / shop scanner reads reliably off a laser print.
export const LABEL_MIN_MODULE_MM = 0.19;
export const EXPENSES_PAGE_MAX = 50;

// ── CSV bulk add / edit ───────────────────────────────────────────────────────
export const IMPORT_MAX_ROWS = 500;
// Below the app-wide 500 kB JSON body limit (app.js), so the file always reaches the parser.
export const IMPORT_MAX_BYTES = 400 * 1024;
