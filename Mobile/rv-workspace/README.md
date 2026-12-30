# RV Workspace (staff work app)

Expo SDK 58 app for the day-to-day work of the RV web staff panel (`/team`), on
the phone. One of three staff apps: **RV Team** (HR: attendance, leave, pay),
**RV Chats** (chat), **RV Workspace** (everything else). RV web keeps everything;
this app gets the phone-friendly parts. Light theme matched to the website.

## What each person sees (same as their RV web menu — `src/lib/roles.ts`)

| Screen | Who | Server endpoints (the panel's own) |
|---|---|---|
| Home (today's numbers + menu) | everyone | `/staff/tasks/summary` (+ accounts: first page of each approval queue) |
| Search (from Home): orders, leads, customers, tasks and quotations in one box, one page of each, grouped; a group that fails says so on its own | everyone; only the groups their role and the feature switches allow (`src/lib/globalSearch.ts`) | the lists' own `q`: `/staff/orders/paid`, `/staff/sales/orders`, `/staff/leads`, `/staff/meta-leads`, `/staff/customers`, `/staff/tasks`, `/staff/sales/quotations`, `/orders/admin/all` (marketing) |
| Notifications (bell) | everyone | `/staff/tasks/inbox` (read one / read all) |
| Tasks: List / Board / Week / Month / Jobs; mine, given, followed, my team's, Personal, Dates to approve, comments given to me, Trash; group by, `#tag` search, change several at once | everyone; approvals for heads and the admin; each change by the server's `can` | `/staff/tasks` (`view`, `state`, `scope`, `tag`, `list`), `/staff/tasks/{month,bulk,assigned-comments}` |
| One task: title, notes, dates, tags, estimate, repeat, order, project, list; steps, sub-tasks, linked tasks, time, any files, comments (edit, delete, react, give to someone), duplicate, share link, Trash | the task's `can` | `/staff/tasks/:id` + `/checklist`, `/subtasks`, `/links`, `/time`, `/files`, `/comments`; `/staff/tasks/time/{current,stop}` |
| Folders and lists of a team | the team; changed by its head or the admin (`canManage`) | `/staff/tasks/space`, `/space/items` |
| Jobs (projects): create, edit, delete / restore, lists, own statuses, job details (fill from an order), slips as PDF, updates with or without files (edit, delete, versions, by person) | the project's `can`; `canCreate` from the list. Job templates are made on RV web | `/staff/tasks/projects*` |
| Daily project reminder (Home) | whoever the server has one for; Got it hides it for the day | `/staff/tasks/projects/reminder`, `POST …/dismiss` |
| New dates on a task: ask with a reason, approve / another date / not approve | the task's `can.askNewDate` / `decideNewDate` / `approveDue` | `POST /staff/tasks/:id/{new-date,new-date/decision,due-approval}` |
| Problems log | everyone | `/staff/problems` (report with files, edit, add / remove files, add what I tried, solved, reopen) |
| Workflows: step-by-step guides for each role (`src/lib/workflows` is a copy of the web's; a test fails when they differ) | everyone (Tools and learning), each role's own | none (static) |
| Waiting for you (Home): counts of what needs this person | whoever the server has counts for | `/notifications/summary` |
| Orders: My/Team orders, On hold | GTM head + GTM leads (sellers) | `/staff/sales/orders`, `/staff/sales/orders/:id` |
| Orders: Processing, Delivered | Accounts, Procurement, Operations, GTM head, admin | `/staff/orders/paid`, `/staff/work/orders/:id` |
| Order lists: search, sort, payment, day or chosen dates, amount and seller filters, the server's count and total, pin an order to the top | as each list | the same lists; pin through `ordersApi.setPinned` |
| On an order, to look at only: money, what is still to collect, money sent back, payment ID, sale history, product changes, supplier bills, other payments, supplier credit, the full history; the order summary PDF | each part only when the server sends it (supplier money: accounts, procurement, admin) | `/staff/work/orders/:id`, `/staff/orders/:id/{product-changes,order-summary}`, `/suppliers/credit/by-order/:id` |
| Why a parcel is overdue (reason, note, one photo or PDF) | the parcel's `canExplainOverdue` | `PUT /staff/work/orders/:id/parcels/:shipmentId/overdue-reason` |
| Parcel: tracking step / expected date / delivered / undo delivered | when the server's `canAddStep` / `canSetEta` / `canMarkDelivered` / `canUndoDelivered` say so | `/staff/work/orders/:id/parcels/:shipmentId/{steps,eta}`, `…/delivered` |
| Quotations (+ PDF, discount approve/reject) | sellers, admin; deciding only when the server's `canDecide` | `/staff/sales/quotations` |
| Quotes to chase (top of Quotations) | sellers (own), GTM head and admin (team) | `/staff/sales/quotations-to-chase` |
| Make a quote from a lead, and the lead's quotations | sellers; the server checks who may quote the lead | `/staff/sales/leads/:kind/:id/{quote-prefill,quotations}` |
| Send review request on a delivered order (one WhatsApp per order, after a yes) | sales team, admin | `/staff/sales-inbox/reviews/:orderId/whatsapp` |
| Customer rating of our team on an order, and the link the salesman sends the customer to rate us (nothing is sent from the app) | the order’s salesman, team heads, admin (the server decides) | `/order-ratings/panel/order/:id`, `POST …/share-link` |
| GTM team points (on My Roav Points) | sales team | `/incentives/team/points` |
| Review asked / delivered, and who is on call after hours (Sales report) | GTM head, admin; on call: admin only | `/staff/sales-inbox/reviews/stats`, `/staff/sales-activity/on-call` |
| What a partner can do in the Partner app (warehouse / Carkart buyer) | procurement, admin | `PATCH /procurement/partners/accounts/:id/roles` |
| New / edit quotation (customer, B2B or B2C, address, catalogue or custom items, offer price, % discount + reason, notes) · Request approval · Share on WhatsApp (after a yes) | sellers (the server's `canSell`); edit while open / expired, or accepted with nothing paid (`editAfterAccept`) | `/staff/sales/products?q=`, `POST /staff/sales/quotations`, `PUT /staff/sales/quotations/:id`, `POST …/approval/request` |
| After a quotation exists: Client accepted — create order · Cancel · On hold / Resume · Payment first · New quotation for this customer (each after a yes where it creates or cancels) | sellers; buttons follow RV web's rules on the server's status and approval state | `POST /staff/sales/quotations/:id/{accept,cancel,hold,resume}` |
| A seller's unpaid order: the server's payment figures, create one Razorpay link for the server's `amountToRequest`, send a link / saved bank details on WhatsApp (after a yes), cancel a link, hold / resume, cancel the order. Nothing is ever marked paid from the phone. | sellers (My orders / On hold) | `/staff/sales/orders/:id`, `POST …/payment-parts { amounts }`, `…/payment-parts/:partId/cancel`, `…/hold`, `…/resume`, `…/cancel` |
| Customers · B2B / B2C (search, switch type, GST details, reason, history) | Accounts, admin | `/staff/customers`, `/staff/customers/:id`, `PUT …/account-type` (`expectedType`) |
| Past sales (search, dates, salesman, bill total, totals per salesman, details + history; Add a past sale; Correct one with the server's `version`; Delete / Restore after a yes) | Accounts, sellers, admin (the server scopes the list; buttons only when the sale's `can.delete` / `can.restore`) | `/staff/past-sales`, `/staff/past-sales/:id`, `POST /staff/past-sales`, `PUT …/:id`, `/staff/past-sales/sellers`, `/staff/past-sales/totals`, `DELETE …/:id`, `POST …/:id/restore` |
| Service ratings (read only, by month) | GTM head, admin | `/order-ratings/panel/monthly?month=` |
| Waiting for approval: payments, bank transfers | Accounts, every team head, admin (the server picks the kinds) | `/payment-requests?status=submitted`, `/staff/bank-transfers?status=pending` |
| Team summary | team heads, admin (picks a team) | `/staff/tasks/overview` |
| Leads: Website / Meta (open on All, newest first; new leads belong to nobody until taken) | GTM, admin / + marketing head | `/staff/leads`, `/staff/meta-leads` |
| On a lead: move it to someone, edit its details (Meta: the date stays on RV web) | GTM head, admin move; the person following up may edit a website lead; + marketing head edits Meta (server decides) | `POST …/:id/reassign`, `PATCH …/:id`, `GET …/people` |
| Instagram chat, from the Sales inbox (read, reply, pause the AI, move, hide) | GTM, admin | `/staff/instagram-chats` |
| My delays (say why a parcel is late, mark a task done); by person: a head sees their team, the admin everyone | everyone; by person: heads, admin | `/staff/delays/me`, `/staff/delays`, `/staff/delays/people/:id`, `PATCH /staff/tasks/:id` |
| Hot soup: mine (reason, next step, follow-up time); the board with holders and the daily trend; the admin gives an item nobody holds to someone | mine: staff · board: heads, admin | `/staff/hot-soup/{me,board,trend}`, `POST /staff/hot-soup/:id/reason`, `POST /staff/hot-soup/assign` |
| Payments: my requests (+ cancel while waiting), raise an expense (+ Custom payment for accounts/operations) | everyone (the server scopes types and lists) | `/payment-requests`, `/payment-requests/expense-options`, `POST /payment-requests/expenses`, `POST /payment-requests/:id/cancel` |
| My Roav Points (read only) | GTM | `/incentives/me`, `/incentives/me/orders` |
| Google reviews: mine / check (verify, reject) | GTM / marketing head, admin | `/google-reviews/policy`, `/google-reviews[/mine]`, `POST /google-reviews/:id/verify\|reject` |
| Order work queues: To do · Deliveries · Customer decisions · Refunds (cancelled orders) | procurement · operations (+procurement) · GTM sellers · accounts | `/staff/work?queue=…` |
| Order line buttons: In stock / Our warehouse / Out of stock / Undo; Customer will wait / wants refund / Undo | only when the line's server `actions` list them | `POST /staff/work/orders/:id/lines/:itemId/{stock,decision,undo-stock,undo-decision}` |
| Packing & dispatch: from the supplier (proof photos required) · from our warehouse (partner + tracking) | on the order, only when the server's `canShip` / `canDispatchOwn` (procurement, admin) and the line's `ship` / `dispatch_own` action | `POST /staff/work/orders/:id/ship`, `…/dispatch-own` (multipart `photo[]`), `/orders/tracking/carriers`, `/payment-requests/order/:id` (read: supplier balance holds) |
| Parcel dispatch photos · Edit dispatch details · Send to customer (WhatsApp) | everyone who opens the order · when the parcel's `canEdit` · when `canContactCustomer` | proofs via `/staff/work/orders/:id/parcels/:sid/photo(s)`, `PUT /staff/work/orders/:id/parcels/:sid` |
| Installer needed: orders whose customer needs someone to fit the parts; the card on every order (mark it, note, who was found) | list: operations, admin · card: anyone who can open the order | `/staff/order-installers?status=needed\|found\|done`, `/staff/order-installers/:orderId` (+`/note`, `/remove`, `/details`) |
| GST invoices: waiting list (with Send to customer / Send again on uploaded ones), the card on an order (view PDF, send / send again; upload the PDF, or replace / correct it after a yes) | Accounts, admin | `/gst-invoices/pending?show=missing\|unsent`, `/gst-invoices/orders/:id` (+`/file`), `POST …/send`, `POST /gst-invoices/orders/:id` (multipart `invoice` + number, date, replace, `version`, note) |
| Raise a return for a customer: items + reason, problem, customer photos (required), unboxing video file (up to 100 MB, uploaded straight to private storage with progress and Cancel) or a Drive / YouTube link — after a yes (the customer is emailed) | on the order when the server's `canRaiseReturn` (GTM sellers, operations, admin) | `/staff/returns/orders/:orderId/options`, `POST /staff/returns/upload-targets`, `POST /staff/returns` |
| Bank transfers (Waiting / Confirmed / Rejected / Withdrawn / All), with the payment screenshot (also under Approvals, before confirming) | Accounts, GTM sellers (their own; the server scopes), admin | `/staff/bank-transfers?status=&cursor=` |
| One bank transfer: customer, order, quotation, history; edit it (UTR, date, note, or split into payments that add up to the same amount) or withdraw it, each after a yes | the same people, when the transfer's `can.edit` / `can.withdraw` | `/staff/bank-transfers/:id[/details]`, `PUT …/:id`, `POST …/:id/withdraw` |
| Handover: yours + people leaving your team; note and responsibilities; Start handover; They are staying; record a resignation, change its dates or who takes over | everyone (list scoped by the server); writing when `can.writeNote`; moving work when `can.handover` (admin); cancelling and changing when `can.manage`; recording when `canRecord` (HR, admin) | `/staff/departures` (+`/mine`, `/people`, `/:id`, `/:id/work`), `PATCH /:id`, `POST /:id/handover\|cancel` |
| Extra payments received (read only, date filter, screenshots) | Accounts, Marketing, admin | `/staff/extra-received`, `/staff/extra-charges/:id/proof/:fileId` |
| Delivery fees (rates only; switches shown, admin-only) | Procurement, admin | `GET/PUT /staff/delivery-fees` |
| Refunds: cancelled orders (Approve refund / Send back on the line; Send or Retry refund on the cancellation) · returned items (send to the original payment, ask the admin to pay by bank/UPI, record one already paid) | Accounts, admin | `/staff/work?queue=refunds`, `POST /staff/work/orders/:id/lines/:itemId/refund`, `POST …/refunds/:cancellationId/send`, `/staff/returns?queue=refund`, `/staff/returns/:id`, `POST …/refund-preview`, `…/refund` (`expectedAmount`), `…/payout` (`formKey`, `expectedAmount`, `rev`), `…/payout/cancel` (`rev`) |
| Supplier payments: on an order line or a supplier part (procurement), "Pay a supplier" not for an order (every team), accounts' filters + hold / release, use supplier credit on approval | on the order when the server's `canShip`; Payments for all staff; filters and approval for accounts, admin | `/payment-requests/order/:id`, `POST /payment-requests/supplier` (multipart `bill`), `/suppliers?status=active&prefix=`, `POST /payment-requests/:id/{hold,release,credit}` |
| Supplier credit: who owes us, and every entry · credit entries and supplier changes waiting for accounts (in Approvals) | accounts + procurement · accounts, admin | `/suppliers/credit/owing`, `/suppliers/credit/pending`, `POST /suppliers/credit/:id/{approve,decline}` (`rev`), `/staff/work/supplier-changes/pending` |
| One supplier's credit: add a credit entry (waits for accounts), edit, approve / decline / cancel, write off; on a payment: use or remove credit, Supplier must refund, Supplier refunded | accounts, procurement, admin (the entry's `can`; write off: admin) | `/suppliers/:id/credit[/entries\|/write-offs]`, `/suppliers/credit/:id/*`, `/suppliers/credit/claims`, `/order-refunds` |
| Subscriptions and dues · Bills we owe suppliers: list, add, edit, pay | everyone the server allows · accounts, procurement, admin | `/subscription-dues` and `/supplier-bills` (see `src/api/dues.ts`, `src/api/supplierBills.ts`) |
| A payment: edit a request, correct a paid one, change its links; add one already made outside the panel | the payment's `can` · accounts, admin | `PUT /payment-requests/:id[/payment]`, `POST /payment-requests/manual` |
| Pay many in one transfer (tick the bills of one supplier or courier partner, one screenshot, the same amount check) · Reimbursements by month, person and task (+ fuel rate) | admin · accounts, admin (rate: admin) | `/payment-requests/to-pay/suppliers`, `/courier-partners/to-pay`, `POST /payment-requests/pay-batch`, `/payment-requests/reimbursements/*` |
| Imports: where each overseas purchase is; start, move, edit, correct | procurement, accounts, operations, GTM, admin (moving: procurement, admin) | `/import-shipments` |
| Supplier parts on an order line: add, edit, change supplier (reason), remove; accounts approve / reject a change | the line's `supplier_parts` action (procurement, admin); review for accounts | `POST /staff/work/orders/:id/lines/:itemId/parts`, `PATCH …/parts/:partId`, `POST …/parts/:partId/{change,remove,review}` |
| Returns: tabs per team (To review · Pickup · Inspect · To supplier · Supplier claims · Refund due · Mine · Website orders · All) | operations, procurement, accounts, GTM sellers (+ All for the GTM head), the marketing head (website orders) | `/staff/returns?queue=…` |
| Suppliers owe us (a tab in Returns, view only): totals per supplier, search, kind, sort | accounts, procurement, admin | `/staff/returns/suppliers-owe-us` |
| One return: Check 1 (approve / reject, whose fault, where it goes) · pickup (save, dropped at store, received, failed) · the supplier's check · Check 2 (inspection with camera photos, real pickup cost) · supplier claim (open, answer, sent back, promised, received) · link to the refund | only the forms the return's server `can` flags allow (operations: checks and pickups; procurement: supplier side; accounts: supplier money received, refund link) | `/staff/returns/:id`, `POST …/review`, `…/pickup`, `…/dropped-at-store`, `…/pickup-failed`, `…/received`, `…/inspection` + `…/supplier-check` (multipart `photo[]`), `…/claims`, `…/claims/:claimId/{answer,ship-back,settlement,received}` |
| Extra charges (+ approve / send back when `can.decide`) | accounts, GTM sellers | `/staff/extra-charges`, `POST /:id/approve\|reject` |
| B2B / B2C · Pay later: approve a GTM order as B2B or B2C, change the type, let an unpaid order ship before payment (each with a reason; also on the order page), what is owed | accounts, admin; the GTM head reads (server `canCheck`) | `/staff/sales-type-checks`, `/staff/orders/:id/{sales-type-check,sales-type-change,pay-later}`, `/staff/pay-later` |
| Suppliers: Active / Inactive / All, search; Add, Edit, Mark inactive / Reactivate; accounts: Show account number (audit-logged); the city they ship from; Credit: what they owe us, view only | list: procurement + accounts; add/edit: procurement, admin (the row's server `can.edit`); reveal: accounts (`can.revealAccount`) | `/suppliers?status=&q=&after=`, `/suppliers/:id`, `POST /suppliers`, `PUT /suppliers/:id`, `POST /suppliers/:id/active`, `POST /suppliers/:id/account-number` |
| Supplier enquiries: list, one enquiry (items, quotes, best price), Open WhatsApp (marks sent), Type in / change a supplier's quote, item photos (add, remove, share), Close / Reopen | procurement, admin | `/supplier-enquiries`, `/supplier-enquiries/:id`, `POST …/suppliers/:rowId/sent`, `PUT …/suppliers/:rowId/quote`, `POST …/close`, `POST …/reopen` |
| New / edit a supplier enquiry: items (catalogue search or any typed item), needed by, deliver to, remarks, show target price, which suppliers | procurement, admin | `/supplier-enquiries/products?q=`, `/suppliers?status=active&q=` (or `&sort=name`), `POST /supplier-enquiries` (`formKey`), `PUT /supplier-enquiries/:id` (`updatedAt`) |
| Edit a raised return: the problem text, items (quantity down, take one off, the reason before approval), which customer photos stay, a new video link, the pickup cost (operations) — after a yes | whoever the return's server `can.edit` allows (`editReason`, `editRemoveLine`, `editPickupCost`); `editLock` says why not | `PATCH /staff/returns/:id` (`updatedAt`) |
| Sprocket: today's briefing (+ refresh), four quick questions, chat, thumbs up / down, links to the order / task / lead screens this person has. Read only | everyone (staff and admin) | `/staff/sprocket/status`, `/briefing`, `POST /briefing/refresh`, `/conversation`, `POST /feedback`, `POST /chat/stream` |
| My profile (camera photo, name, phone, job title, date of birth, emergency contact, bio) · Change password | everyone (Me tab); Change password only for staff with their own email login — after a change every device, this phone included, signs in again | `GET/PUT /profile`, `POST/DELETE /profile/avatar`, `POST /staff/password` |
| My team: members and invites, search, role filter, sort; heads: add a company login, invite by email, withdraw an invite, change a company login's password, remove from the team (each after a yes) | every team; the buttons only when the server's `canManage` (never on yourself; a head never on another head) | `/staff/team`, `POST /staff/accounts`, `POST/DELETE /staff/invites`, `POST /staff/members/:id/password`, `…/deactivate` |
| Past members: list, their work, handover note, tasks / orders, team notes (add, edit with `rev`, delete) | every team (the server scopes to your team; note buttons from `canWrite` / `can.edit` / `can.delete`) | `/staff/past-members` (+`/:id`, `/tasks`, `/orders`, `/notes`) |
| Lessons: search, sections, read, open files, finished / not finished; owner: mark as checked, who has finished, remove | every team; owner buttons from the lesson's `can` | `/staff/lessons` (+`/meta`, `/:id`, `/done`, `/checked`, `/progress`, `/files/:name`) |
| Training: mine / buddy / team; the plan, start the test, hand in, results; heads: mark written answers, allow another attempt, sign off, cancel, assign a training | every team; head buttons from the assignment's `can` and training meta `teams` | `/staff/training/assignments` (+`/:id`, `/test`, `/test/submit`, `/test/mark`, `/allow-retry`, `/sign-off`, `/cancel`), `/staff/training/paths`, `POST …/paths/:id/assign` |
| Price calculator (an estimate worked out on the phone, same function and tests as RV web) · Shipping fee calculator (the server's estimate) | procurement, admin | `POST /supplier-enquiries/shipping-estimate` |
| Fuel / travel claim (Fuel sends km only — the server works out the amount) | whoever the server's expense options offer it to | `/payment-requests/expense-options`, `POST /payment-requests/expenses` (`reimbursement`, `clientId`) |
| Help (the same questions as RV web; links open the app screen when your menu has it) | everyone (Me tab) | none (static) |
| Website errors (+ mark fixed / open again when the server's `canResolve`) | developer team; the marketing team reads its own scoped list (payments, checkout, careers) | `/client-errors`, `PATCH /client-errors/:id/status` |
| Marketing: every RV web marketing area listed (what opens here, what stays on RV web and why) · Coupons (search, switch on / off) · Promo banners (the server's `state`, switch on / off) · Festival theme (see it, switch on / off — theme and dates sent back untouched) · Consultations (tabs with the server's counts, search, change status). Each switch that changes the live website asks first | the marketing team, admin (server `adminOrMarketing`) | `/coupons?page=&limit=20&search=`, `PUT /coupons/:id { isActive }`, `/promo-banners/admin?before=`, `PATCH /promo-banners/admin/:id/toggle`, `GET/PUT /festival-theme/admin`, `/consultation/admin?page=&limit=15&status=&search=`, `PATCH /consultation/admin/:id/status` |
| Marketing leads: filters, claim, assign, status, bulk steps, one lead's page, log a contact | marketing, admin | `/leads` (+`/stats`, `/reps`, `/:id`, `/:id/activity`, `/bulk/claim`, `/bulk/status`) |
| Marketing orders list: filters, refund mark, export to a file. Opening an order needs the order screen, so only the admin | marketing, admin | `/orders/admin/all`, `/staff/orders/export` |
| Blog: new post, search, edit (a saved text only when its formatting goes back exactly as saved), photos, videos, counts, comments. No deletes | marketing, admin | `/media/admin/articles`, `/media/admin/media-items`, `/media/stats`, `/uploads/signature` |
| Support tickets (reply, team note, status, priority) · Product reviews (approve, reject) · Stock requests (who asked, mark contacted). No deletes | admin (server `admin`) | `/support/admin/tickets`, `/reviews/admin`, `PUT /reviews/:id/approve`, `/reject`, `/stock-notifications/admin` |
| Company overview for one day · Team activity (what each team holds, step times, one order's steps) · Company revenue (summary and months). Read only | admin | `/admin/overview`, `/admin/team-activity/{waiting,performance,orders/:id}`, `/admin/revenue` |
| Staff and teams: every team's people, change team / head / GTM role, remove a login. Never a password | admin | `GET /staff/team`, `PUT /staff/members/:id`, `POST /staff/members/:id/deactivate` |
| Customer reels (watch, approve, reject with a reason, remove) · Press coverage (add, edit, picture) · Carkart trade price, on the product's edit screen | admin | `/admin/reels` (+`/:id/{approve,reject,remove}`), `/media/admin/press`, `/products/:id/trade-price` |
| Marketing, products: list with type, category and facts · add a product · edit name, plain descriptions, prices, models, sale and offer dates, pictures, sizes, years, specifications and more (only the changed fields are sent, after reading the product again) · Diwali offer, SEO work, old link of a switched-off product · Diwali offer or size class for up to 200 products · products of a brand or a vehicle · coupons for chosen vehicles. A description with formatting the box cannot hold is read only; removing a saved model and every delete stay on RV web | the marketing team, admin (server `adminOrMarketing`) | `/products*`, `/brands/:id/products`, `/vehicles/:id/products`, `/coupons/:id` |
| Marketing, campaigns: discount tiers and product tiers, putting reviewed products in a tier, products that match but are in no tier, the invited list (search, share as CSV, add). Clearing a tier is the admin's, on RV web | the marketing team, admin | `PUT /campaigns/:id`, `/campaigns/:id/product-tiers*`, `/campaigns/:id/members` |
| QR coupons: the QR on screen for each place, its link, results and the people who registered. Marketing and the admin also make, change, pause and stop campaigns, each asked first. The picture file for print is on RV web | GTM (view), marketing, admin | `GET /staff/qr-campaigns`, `/:id/summary`, `/:id/registrations`, `POST /staff/qr-campaigns`, `PATCH /staff/qr-campaigns/:id` |
| All payments, view only: what we pay, what customers paid, refunds, one order's money | the Procurement head (server: nobody else) | `/payment-requests?scope=all`, `/customer-money`, `/customer-money/:orderId` |
| Ships from: the city the customer reads, on the order (only while the server's switch is on) | procurement confirms (server `canConfirm`) | `POST /staff/work/orders/:id/ships-from`, `/suppliers/ships-from-cities` |
| Move an expense to a courier partner, on the payment | server `can.moveToCourier` | `POST /payment-requests/:id/courier-partner` |
| Carkart requests: the tab on Quotations, take a request, share a version in the buyer's app (asks first) | GTM sellers; the admin looks | `GET /staff/sales/quotations?status=carkart`, `POST /staff/sales/quotations/:id/claim`, `/:id/share` |
| Product questions: answer and publish, or reject / hide, what customers asked on a product page | GTM, admin (server `questionStaff`) | `GET /product-questions/admin?status=&cursor=`, `PUT /product-questions/:id/answer`, `/:id/reject` |
| Supplier partners: Suppliers (by status; approve as new / link to a supplier the server suggests; ask to fix, reject, disable / enable login) · Products (read, the server's pricing figures; ask to fix, reject) · Stock (read only) · Price reviews (set the website price — the typed price is checked by the server — or keep it; below-floor needs the server's reason rule) · Margin rules (read only). Every decision after a yes | procurement, admin (server `mayReviewPartners`) | `/procurement/partners/{counts,accounts,listings,stock,price-reviews,margin-rules}`, `POST …/accounts/:id/{approve,request-changes,reject,suspend,unsuspend}`, `POST …/listings/:id/{request-changes,reject}`, `POST …/price-reviews/:id/{apply,keep}` |
| Supplier partners: make a login, reset its password (the temporary password is shown once and kept nowhere), open GST papers, full stock history | procurement, admin | `/procurement/partners/*` (`src/api/partners.ts`) |
| Money on an order: Check Razorpay, the customer's bank details, mark a refund as refunded / not refunded, price corrections, change an out-of-stock product, made-to-order supplier deals. Each asks before it records or pays | whoever the server lets (its `can…` flags) | `POST /orders/:id/refunds/check-razorpay`, `/staff/customer-bank/order/:id`, `/payment-requests/deals`; the rest in `orderMoneyPaths` (`src/api/orderMoney.ts`) |
| Cancel an order or some items, and refund it | admin | `PUT /orders/:id/status`, `/orders/:id/cancellations` (no repeat guard: read again before a retry), `POST /orders/:id/refund`, `/refund-all` |
| Team chat | everyone | opens the RV Chats app (`rvchats://`) |
| Me | everyone | `/auth/me` |
| Settings: look, text size, sound, vibration, App lock (off by default: fingerprint, face or phone PIN at start and after a minute away; ten minutes for the camera, a file picker or the share sheet) | everyone | none (kept on the phone) |

The screens only decide what is **shown**. Every request is checked by the
server on its own; if they ever disagree the server wins and the screen shows
its answer. Stays on RV web: splitting a payment into several links, setting bank / GPay-QR pay details and recording a customer's bank transfer, the past-sales spreadsheet upload and linking a past-sale item to a website product, a supplier enquiry's "Share as image" and the in-form price calculator, the admin's
bank/UPI refund payout, the supplier credit report (CSV), return pickups/inspections,
importing products from a file and deleting anything in the catalogue, the standard box of each size class, deleting a post, photo, video or comment, links, bold text and pictures inside a post, the festival theme's choice and dates, approving a supplier partner's product (new website product or link + price — the step that carries the listing's `rev`), margin-rule editing, everyone's Roav Points (accounts); writing or editing a lesson or a training,
showing or setting a staff password and new logins for any team (admin), Zoho bill uploads and checks, a team reel upload, deleting a press story, a claim paid into a bank account;
adding, correcting or voiding an extra payment;
the remote-area PIN list and the delivery-fee on/off switches (admin). HR (leave, attendance, salary) is the
RV Team app.

Phone push notifications are not switched on yet: the bell re-reads the unread
count every 2 minutes while the app is open (`expo-notifications` is already a
dependency, so turning push on later needs no new native build).

Every list: skeleton while loading, pull to refresh, cursor pages ("Show more"),
an empty state, and the server's error (or "No internet") with Try again.

## Attaching files

One helper everywhere (`src/ui/Attachments.tsx`, `src/files/pick.ts`, limits in
`src/lib/attachments.ts`): **Take photo**, **Choose photo**, **Choose file (PDF)**.
Photos are shrunk to a 1280 px JPEG; a PDF goes as it is. The phone refuses a
wrong type or a file over 10 MB (40 MB / 20 files in one save — the server's
numbers) before sending, and still shows the server's message if it refuses.
Tasks, comments and job updates take photos, videos (MP4, MOV, WebM up to
40 MB), PDFs, spreadsheets, Word and text files (`src/lib/taskFiles.ts`).
Problems take the same files; profile photos stay photo-only. A return's evidence
uploads straight to private storage (`src/files/returnUpload.ts`); the video is
streamed from its file, never read into memory. Needs the native build that
includes `expo-image-picker` and `expo-document-picker`.

## Supplier bank details on the phone

Same rule as RV web (`supplierService`): the full account number reaches only
people who edit suppliers (procurement, admin); accounts sees the masked number
and may ask for the full one, which the server writes to the audit log. On the
phone the directory list drops the full number as it arrives (`listRow`), the
edit form reads its one supplier fresh and that read is not kept after the
screen closes, and a revealed number lives in its card until Hide. Nothing is
logged or written to storage.

Still on RV web for these areas: adding or correcting a supplier's credit.
A supplier partner's bank account shows as its last four digits only on the
phone, and that read is not kept after the screen closes.

## Sprocket on the phone

The same endpoints as RV web. The chat turn is a Server-Sent Events POST:
where the runtime can read a response as a stream (the web preview) the answer
appears as it is written; React Native's own `fetch` cannot, so on the phone
the answer appears whole once the server has finished (the "Thinking…" line
shows meanwhile). A question is sent once and never retried on its own — a
retry is a second paid call — and leaving the screen stops it. The conversation
lives in the screen's memory and on the server only: nothing is logged, written
to storage, or kept in the query cache after the screen closes. Product links
in an answer open the website only when its address is configured
(`EXPO_PUBLIC_WEB_URL` or `expo.extra.webUrl`, https); without it they are not drawn.

## Money rules

The phone never computes a price, total, discount or due. The quotation form shows no total at all: it sends product ids, quantities, the offered price per item and the discount percent, the server prices it, and the quotation screen then shows the server's saved figures. It prints the server's
numbers (`src/lib/format.ts rupees`) and every change goes through the same
server endpoint as RV web. Lead and task writes are never optimistic: the screen
changes after the server answered; a 409 (someone else got there first) shows
the server's message and re-reads. Dispatch is the same: the order on screen
is replaced only by the server's answer, and a second press cannot make a
second parcel (the server's compare-and-set refuses it). Delivery fees are the
one place the phone edits money *settings*: it sends the rates as typed, the
server validates them, and the card is re-read just before saving so someone
else's change is never silently overwritten.

## Run

```bash
npm install
npm run web:mock        # demo data in a browser (DEMO DATA ribbon); EXPO_PUBLIC_WS_MOCK_TEAM=accounts|operations|procurement for other views
EXPO_PUBLIC_API_URL=http://<your-mac-ip>:5001/api/v1 npm start   # against a dev backend (test database only)
```

Sign-in is the normal staff login with `X-Client: rv-workspace`: the server
returns the Bearer pair in the body (backend `utils/teamAppClient.js`), kept in
SecureStore. 401 → one refresh → Login. Someone who is not staff (a customer
account) is told this app is for the team.

## Builds (no paid/cloud build without the owner's OK)

This app needs its **own** Expo project — it must not share Autobacs Team's
update channel. Once, on the owner's account: `eas init` (adds
`extra.eas.projectId`, `owner` and the `updates.url` to `app.json`).

| Profile | Use |
|---|---|
| `preview` | Internal test APK (`eas build -p android --profile preview`) |
| `production` | The APK staff install; https API only (enforced in `app.config.js`) |
| `lan` | Test APK against an office-Wi-Fi backend over http (`WS_ALLOW_HTTP=1`), never for staff |

## Code map

| Concern | Where |
|---|---|
| HTTP core (no Expo imports, tested) | `src/api/http.ts`, `tests/client.test.ts` |
| Endpoints | `src/api/{staff,orders,leads,tasks,work}.ts`; demo data `src/api/mock.ts`, `tasksMock.ts`, `workMock.ts` |
| Shared list/dashboard pieces | `src/ui/kit.tsx` (skeletons, PagedList, StatTile, NavRow, ReasonBox) |
| Who sees what | `src/lib/roles.ts`, `tests/roles.test.ts` |
| Lead follow-up rules | `src/lib/leads.ts`, `src/leads/*`, `tests/leads.test.ts` |
| Send once (routes with no repeat guard: support reply, new post, photo, video, lead contact) | `src/lib/sendOnce.ts`, `tests/sendOnce.test.ts` |
| Screens | `app/(tabs)/*`, `app/{inbox,approvals,team}.tsx`, `app/{problems,quotations}/*`, `app/{tasks,jobs,orders,leads,meta-leads}/[id].tsx` |
| Work calls (paths, bodies, stale-version guards) | `src/api/work.ts`, `tests/work.test.ts` |
| Dispatch, GST invoices, handover, extra received, delivery fees | `src/api/desk.ts` (+ `deskMock.ts`), `src/lib/{dispatch,gstInvoice,handover,deliveryFees,richText}.ts`, `src/orders/{DispatchForms,ParcelDispatch,GstInvoiceCard,dispatchParts}.tsx`, `app/{handover/*,extra-received,gst-invoices,delivery-fees}.tsx`, `tests/{dispatch,desk}.test.ts` |
| The order's money actions | `src/api/orderMoney.ts` (+ `orderMoneyMock.ts`), `src/orders/{sendOnce.ts,moneyParts,CustomerBank,RefundParts,PriceCorrections,ExtraActions,ChangeProduct,SupplierDeal,AdminOrder}.tsx`, `tests/{sendOnce,orderMoneyActions}.test.ts` |
| Refunds, return refunds, supplier payments, supplier credit, supplier parts | `src/api/money.ts` (+ `moneyMock.ts`), `src/lib/money.ts`, `src/orders/{RefundParts,SupplierLine}.tsx`, `app/{refunds,supplier-credit}.tsx`, `app/return-refund/[id].tsx`, `app/payments/supplier.tsx`, `tests/money.test.ts` |
