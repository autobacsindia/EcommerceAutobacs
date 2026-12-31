// COPY of Front-end/web/src/lib/workflows/admin.ts. Change that file, then copy it here; tests/workflows.test.ts fails when they differ.
/** The admin's guides. The admin oversees: the teams do the work, the admin decides and pays. Checked on 2026-12-27. */
import type { Audience, Workflow } from './types';

const ADMIN: Audience[] = [{ team: 'admin' }];
const DAILY = 'Every day';
const MONEY = 'Money';
const ORDERS = 'Orders and customers';
const PEOPLE = 'People';
const SITE = 'Website';

const a = (path: string, label: string) => ({ href: `/admin/${path}`, label });
const APP = a('approvals', 'Approvals');
const PAY = a('payments', 'Payments');
const ORD = a('orders', 'Orders');
const REF = a('refunds', 'Refunds');
const RET = a('returns', 'Returns');
const STAFF = a('staff', 'Staff & teams');
const SOUP = a('hot-soup', 'Hot soup');
const INC = a('incentives', 'Roav Points');
const LATER = a('pay-later', 'Pay later · B2B / B2C');
const PROD = a('products', 'Products');
const AFF = a('affiliates', 'Affiliates');
const HAND = a('handover', 'Handover');

export const ADMIN_WORKFLOWS: Workflow[] = [
  {
    id: 'admin-day', title: 'Start your day', group: DAILY, icon: 'home', for: ADMIN, page: '/admin/overview',
    summary: 'Five looks that show if the company runs well.',
    keywords: 'overview morning daily routine dashboard',
    steps: [
      { title: 'See the whole company', icon: 'chart', link: a('overview', 'Company overview'), do: ['Open **Company overview**. Look at the money that waits and what is overdue now. Press a number to see the list.'] },
      { title: 'Clear the approvals', icon: 'approve', link: APP, do: ['Open **Approvals** and decide the ones only you can decide.'] },
      { title: 'Pay what is approved', icon: 'wallet', link: PAY, do: ['Open **Payments** and look at what is ready to pay.'], notes: [{ kind: 'time', text: 'Pay within 1 office day after Accounts approved it.' }] },
      { title: 'Look at Hot soup', icon: 'flame', link: SOUP, do: ['See who holds late work. Ask that person or their head.'], notes: [{ kind: 'rule', text: 'You never hold Hot soup yourself, and you get no alerts for late work. So look here every day.' }] },
      { title: 'Answer customers', icon: 'chat', link: a('support', 'Customer messages'), do: ['Open **Customer messages** and look at the unanswered ones.'] },
    ],
  },
  {
    id: 'admin-approvals', title: 'Clear the approvals', group: DAILY, icon: 'approve', for: ADMIN, page: '/admin/approvals',
    summary: 'You can decide everything, but some things wait only for you.',
    keywords: 'approve reject only admin leave clash reels refunds',
    steps: [
      { title: 'Open Approvals', icon: 'inbox', link: APP, do: ['Open **Approvals**. Every kind shows how many wait and how old the oldest is.'] },
      { title: 'First, what only you can do', icon: 'user', link: APP, do: ['Bank refunds for returned items.', 'Leave on a day when a teammate is also away.', 'Reels and new affiliates.', 'A discount the GTM head asked for.'] },
      { title: 'Then help where it is stuck', icon: 'users', link: APP, do: ['The others belong to a team.'], choices: [{ when: 'Payments, bank transfers, refunds', then: 'Accounts decides.' }, { when: 'Discounts above 10%', then: 'The GTM head decides.' }, { when: 'Returns to check', then: 'Operations decides.' }, { when: 'Leave, task dates', then: 'The team head decides. HR gives the last yes for leave.' }] },
      { title: 'Give a reason', icon: 'edit', link: APP, do: ['When you reject, write why. The person reads it.'] },
    ],
  },
  {
    id: 'admin-watch-work', title: 'Watch late work and performance', group: DAILY, icon: 'chart', for: ADMIN, page: '/admin/hot-soup',
    summary: 'Find what is stuck, and why it is stuck again and again.',
    keywords: 'hot soup delays scorecard problems report assign',
    steps: [
      { title: 'Hot soup', icon: 'flame', link: SOUP, do: ['Open **Hot soup** to see who holds what, and how hot it is.', 'Work with no owner? Give it to a person here.'] },
      { title: 'Delays by person', icon: 'clock', link: a('delays', 'Delays by person'), do: ['See the late work and the reasons people gave.'] },
      { title: 'Weekly scorecard', icon: 'chart', link: a('scorecard', 'Weekly scorecard'), do: ['Compare the teams, week by week.'] },
      { title: 'Problems', icon: 'bug', link: a('problems', 'Problems'), do: ['Read what staff got stuck on. The same problem twice means that something must change.'] },
    ],
  },

  {
    id: 'admin-pay-request', title: 'Pay an approved request', group: MONEY, icon: 'wallet', for: ADMIN, page: '/admin/payments',
    summary: 'Suppliers, couriers, expenses, refunds and salaries.',
    keywords: 'pay supplier record payment utr mark paid hold',
    steps: [
      { title: 'A team asks', icon: 'edit', by: 'Any team', do: ['They attach the bill and send it.'] },
      { title: 'Accounts approves', icon: 'approve', by: 'Accounts', do: ['They check the bill, the amount and the bank details.'], notes: [{ kind: 'tip', text: 'You can pay before Accounts approved, and that also approves it. Better let them check first.' }] },
      { title: 'Open To pay', icon: 'list', link: PAY, do: ['Open **Payments** and press **To pay**.'] },
      { title: 'Send the money', icon: 'bank', do: ['Pay from the bank. The panel does not send money.'], notes: [{ kind: 'rule', text: 'A warning about changed bank details? Call the supplier on the number you already know.' }] },
      { title: 'Record it', icon: 'check', link: PAY, do: ['Press **Record payment**. Type the reference and the date, add the screenshot, and press **Mark as paid**.'], notes: [{ kind: 'stop', text: 'Only you can do this step. The order or the claim waits until you do.' }] },
    ],
  },
  {
    id: 'admin-refunds', title: 'Cancel an order or send a refund', group: MONEY, icon: 'refund', for: ADMIN, page: '/admin/orders',
    summary: 'Before it ships, after it ships, or to another order.',
    keywords: 'cancel refund razorpay offline transfer another order retry',
    steps: [
      { title: 'Did it ship?', icon: 'decide', link: ORD, do: ['Open the order in **Orders**.'], choices: [{ when: 'Not yet', then: 'Press **Cancel items**. This does not send money yet.' }, { when: 'Already on its way', then: 'It cannot be cancelled. Use a return.' }] },
      { title: 'Choose where the money goes', icon: 'move', link: ORD, do: ['Ask what the customer wants.'], choices: [{ when: 'Money back, paid by Razorpay', then: 'Press the refund button. It takes 5 to 9 business days.' }, { when: 'Money back, paid by bank', then: 'Send it from the bank, then mark it as refunded with the reference.' }, { when: 'Use it on another order', then: 'Press **Transfer to another order**. Same customer, and that order must still be unpaid.' }] },
      { title: 'Check the ones that failed', icon: 'repeat', link: REF, do: ['Open **Refunds** and press **Retry** on a failed one.'], notes: [{ kind: 'stop', text: 'A Razorpay refund that went out cannot be called back.' }] },
    ],
  },
  {
    id: 'admin-pay-return-refund', title: 'Follow a return and pay a bank refund', group: MONEY, icon: 'return', for: ADMIN, page: '/admin/returns',
    summary: 'The teams do the return. You pay when it is a bank refund.',
    keywords: 'return refund bank pay utr operations',
    steps: [
      { title: 'Operations handles it', icon: 'search', by: 'Operations', do: ['They check the proof, pick the item up and inspect it.'], notes: [{ kind: 'approval', text: 'Damage by our own installer waits for your yes.' }] },
      { title: 'Accounts prepares it', icon: 'calculator', by: 'Accounts', do: ['A Razorpay refund they send themselves. For a bank refund they type the customer’s bank details and send it to you.'] },
      { title: 'You pay', icon: 'bank', link: RET, do: ['Open the return, pay from the bank, and record the UTR.', 'Something wrong? Press **Send back to Accounts** with a reason.'], notes: [{ kind: 'time', text: 'Within 1 office day.' }] },
      { title: 'See where returns are', icon: 'eye', link: a('returns-workflow', 'Return steps by team'), do: ['Open **Return steps by team** to see which team holds each one.'] },
    ],
  },
  {
    id: 'admin-pay-later', title: 'Let an order ship before payment', group: MONEY, icon: 'handshake', for: ADMIN, page: '/admin/pay-later',
    summary: 'You or Accounts can allow it.',
    keywords: 'credit b2b due ship before payment overdue',
    steps: [
      { title: 'Approve the type', icon: 'shield', link: LATER, do: ['Open **Pay later · B2B / B2C** and approve it as B2B or B2C.'] },
      { title: 'Allow it', icon: 'decide', link: LATER, do: ['Press **Ship before payment…** and write the reason.'], notes: [{ kind: 'tip', text: 'The system has no limit on the amount. The limit is your decision.' }] },
      { title: 'It ships, then they pay', icon: 'clock', do: ['After shipping, GTM or Accounts asks the customer for the money. No link or reminder is sent by itself.'], notes: [{ kind: 'time', text: 'They have 3 days. With an overdue order they cannot get this again.' }] },
      { title: 'Watch the unpaid ones', icon: 'eye', link: LATER, do: ['Look at the list each week, and ask GTM to call.'] },
    ],
  },
  {
    id: 'admin-revenue', title: 'Check revenue and margins', group: MONEY, icon: 'chart', for: ADMIN, page: '/admin/revenue',
    summary: 'Only you can see these pages.',
    keywords: 'zoho bills revenue margin minimum profit',
    steps: [
      { title: 'Upload the Zoho bills', icon: 'upload', link: a('revenue', 'Company revenue'), do: ['Open **Company revenue** and upload the file from Zoho Books.'] },
      { title: 'Answer the doubts', icon: 'decide', link: a('revenue', 'Company revenue'), do: ['For a bill that looks like an order in the panel, say if it is the **Same sale** or a separate one. So no sale counts twice.'] },
      { title: 'Look at the margins', icon: 'tag', link: a('margins', 'Margins'), do: ['Open **Margins** and look at the products below the minimum.'] },
      { title: 'Set the minimum', icon: 'settings', link: a('margins', 'Margins'), do: ['Change **Minimum margin (%)** and save.'], notes: [{ kind: 'rule', text: 'It works for new supplier payments. Below it, Procurement must give a reason and Accounts must accept.' }] },
    ],
  },
  {
    id: 'admin-targets-points', title: 'Set sales targets and approve Roav Points', group: MONEY, icon: 'trophy', for: ADMIN, page: '/admin/incentives',
    summary: 'The daily target, the rules and the month’s approval.',
    keywords: 'target incentive points month lock approve csv rules',
    steps: [
      { title: 'Set the daily target', icon: 'target', link: a('sales-report', 'Sales team report'), do: ['Open **Sales team report** and set the follow-ups and new leads for each day.'], notes: [{ kind: 'rule', text: 'The team sees the new number at once, also in its guide.' }] },
      { title: 'Check the rules', icon: 'settings', link: INC, do: ['Open **Roav Points** and look at **Rules**. Only you can change them.'] },
      { title: 'The month locks', icon: 'lock', by: 'The system', do: ['On the 1st, the last month locks by itself.'] },
      { title: 'Check and approve', icon: 'approve', link: INC, do: ['Read each person’s statement, then press **Approve**.', 'Something changed after the lock? Press **Recompute** first.'] },
      { title: 'Give it to payroll', icon: 'file', link: INC, do: ['Press **Payroll CSV** and send it to HR.'], notes: [{ kind: 'rule', text: 'Points do not go to payslips by themselves.' }] },
    ],
  },
  {
    id: 'admin-affiliates', title: 'Approve and pay affiliates', group: MONEY, icon: 'users', for: ADMIN, page: '/admin/affiliates',
    summary: 'People who bring us customers with their own code.',
    keywords: 'affiliate commission code payout batch tds',
    steps: [
      { title: 'Check the person', icon: 'user', link: AFF, do: ['Open **Affiliates** and read the application.'] },
      { title: 'Give the code', icon: 'approve', link: AFF, do: ['Press **Approve and issue code**.'] },
      { title: 'See who is due', icon: 'list', link: a('affiliates/payout-queue', 'Affiliates · due to pay'), do: ['Open the list of those due to pay.'] },
      { title: 'Pay and record', icon: 'bank', link: a('affiliates/payout-queue', 'Affiliates · due to pay'), do: ['Pay from the bank, then record each one with its UTR.'], notes: [{ kind: 'rule', text: 'The panel does not send money.' }] },
    ],
  },

  {
    id: 'admin-order-journey', title: 'See or help an order on its way', group: ORDERS, icon: 'truck', for: ADMIN, page: '/admin/orders',
    summary: 'The teams move it. You step in only when needed.',
    keywords: 'order status packed dispatch deliver address undo journey',
    steps: [
      { title: 'Open the order', icon: 'search', link: ORD, do: ['Open **Orders** and search. The team journey shows who has it now.'], notes: [{ kind: 'tip', text: 'Do you have only a payment or ticket number? Use **Find by ID**.' }] },
      { title: 'Procurement: stock and supplier', icon: 'box', by: 'Procurement', do: ['They check the stock, ask for the supplier’s payment and send the parcel.'] },
      { title: 'Accounts and you: money', icon: 'wallet', by: 'Accounts, then you', do: ['Accounts approves the supplier’s payment. You pay it.'] },
      { title: 'Operations: delivery', icon: 'home', by: 'Operations', do: ['They follow the parcel and mark it delivered.'] },
      { title: 'Step in if you must', icon: 'hand', link: ORD, do: ['You can correct the address, make a parcel, or mark it delivered yourself.'], notes: [{ kind: 'rule', text: 'Changing the status never makes an order paid. Only real money does.' }] },
    ],
  },
  {
    id: 'admin-offline-order', title: 'Make an offline order', group: ORDERS, icon: 'plus', for: ADMIN, page: '/admin/leads',
    summary: 'For a customer who orders with you directly.',
    keywords: 'offline manual order payment link lead',
    steps: [
      { title: 'Start it', icon: 'plus', link: a('leads', 'Leads'), do: ['Open the leads page and press **New offline order**, or close a deal from a lead.'] },
      { title: 'Add customer and products', icon: 'edit', link: a('leads', 'Leads'), do: ['Fill the address and the items.'] },
      { title: 'Choose the payment', icon: 'wallet', link: a('leads', 'Leads'), do: ['Send a payment link, or record that it is already paid.'], notes: [{ kind: 'rule', text: 'A bank transfer still waits for Accounts to confirm it.' }] },
      { title: 'The teams take over', icon: 'truck', by: 'Procurement', do: ['Once paid, it moves like every other order.'] },
    ],
  },
  {
    id: 'admin-customer-messages', title: 'Answer customer messages', group: ORDERS, icon: 'chat', for: ADMIN, page: '/admin/support',
    summary: 'Tickets from the website. Only the admin has this page.',
    keywords: 'support ticket reply priority internal note resolved',
    steps: [
      { title: 'Open the unanswered ones', icon: 'inbox', link: a('support', 'Customer messages'), do: ['Open **Customer messages**. The late ones come first.'] },
      { title: 'Set the priority', icon: 'flag', link: a('support', 'Customer messages'), do: ['The priority sets the time for the first answer.'], choices: [{ when: 'Urgent', then: '2 office hours.' }, { when: 'High', then: '4 office hours.' }, { when: 'Normal', then: '1 office day.' }, { when: 'Low', then: '3 office days.' }] },
      { title: 'Reply', icon: 'send', link: a('support', 'Customer messages'), do: ['Write to the customer. For your own notes use **Internal note**, which the customer never sees.'] },
      { title: 'Close it', icon: 'check', link: a('support', 'Customer messages'), do: ['When the customer is happy, set it to resolved.'] },
    ],
  },

  {
    id: 'admin-staff', title: 'Add, move or remove a staff member', group: PEOPLE, icon: 'users', for: ADMIN, page: '/admin/staff',
    summary: 'Logins, teams and heads.',
    keywords: 'staff login invite team head password delete access',
    steps: [
      { title: 'Add the person', icon: 'plus', link: STAFF, do: ['Open **Staff & teams**. Type the name, pick the team, and say if they are the head.'], choices: [{ when: 'They have no email', then: 'Press **Create login** and give them the username and password.' }, { when: 'They have an email', then: 'Press **Send invite**. The link works for 48 hours.' }] },
      { title: 'HR adds the employee', icon: 'user', by: 'HR', do: ['HR joins the login to the employee profile, for attendance and pay.'] },
      { title: 'Change the role', icon: 'edit', link: STAFF, do: ['Press **Edit** to move them to another team or make them head. Their menu and their Workflows change too.'], notes: [{ kind: 'stop', text: 'Heads can add and remove their own members. Only you can add or remove a head.' }] },
      { title: 'Remove access', icon: 'lock', link: STAFF, do: ['Remove the login. They are signed out everywhere at once.'] },
    ],
  },
  {
    id: 'admin-someone-leaves', title: 'When someone leaves', group: PEOPLE, icon: 'handshake', for: ADMIN, page: '/admin/handover',
    summary: 'So that no work and no access is left behind.',
    keywords: 'resignation handover last day exit past members',
    steps: [
      { title: 'Record it', icon: 'edit', link: HAND, do: ['You or HR press **Record a resignation** and type the last day.'] },
      { title: 'Choose who takes over', icon: 'move', link: HAND, do: ['Ask the team head who it should be. Name the person and press **Start handover**. Tasks, leads and quotations move together.'] },
      { title: 'Check that nothing is left', icon: 'list', link: HAND, do: ['Open the person’s handover again and look for work that is still open.'] },
      { title: 'Access ends by itself', icon: 'lock', link: STAFF, do: ['Their login switches off the day after the last day. To end it sooner, remove it here.'] },
      { title: 'Look back later', icon: 'clock', link: a('past-members', 'Past members'), do: ['Their history stays under **Past members**.'] },
    ],
  },
  {
    id: 'admin-payroll', title: 'Approve the payroll', group: PEOPLE, icon: 'money', for: ADMIN, page: '/hr/payroll',
    summary: 'HR prepares it. You approve and pay.',
    keywords: 'salary payslip hr approve month raise missing payments',
    steps: [
      { title: 'HR locks the month', icon: 'lock', by: 'HR', do: ['They prepare, check and lock it. You get a message.'] },
      { title: 'Open Payroll', icon: 'calculator', link: { href: '/hr/payroll', label: 'Payroll' }, do: ['Compare the total with last month. Look at people with a new salary or a big bonus.'], notes: [{ kind: 'rule', text: 'No second person checks a salary change before this step. You are the check.' }] },
      { title: 'Approve', icon: 'approve', link: { href: '/hr/payroll', label: 'Payroll' }, do: ['Press **Approve** and confirm. The payslips go to the phone app.'], notes: [{ kind: 'stop', text: 'After this it can hardly be reopened. Corrections go into the next month.' }] },
      { title: 'Pay the salaries', icon: 'bank', link: PAY, do: ['Each salary is one request in **Payments**. Pay it and record it.'] },
    ],
  },
  {
    id: 'admin-train-staff', title: 'Give lessons and training', group: PEOPLE, icon: 'book', for: ADMIN, page: '/admin/training',
    summary: 'For all teams or one job.',
    keywords: 'lesson training path test assign sign off',
    steps: [
      { title: 'Post a lesson', icon: 'upload', link: a('lessons', 'Lessons'), do: ['Open **Lessons**, press **Post a lesson**, and choose who can see it.'] },
      { title: 'Make a training', icon: 'list', link: a('training', 'Training'), do: ['Press **Set up training**, put the lessons in order and add a test.'] },
      { title: 'Give it to people', icon: 'user', link: a('training', 'Training'), do: ['Press **Assign to someone**.'] },
      { title: 'The head signs off', icon: 'approve', by: 'Team head', do: ['After the test, the head says if the person can do the job.'] },
    ],
  },

  {
    id: 'admin-catalogue', title: 'Manage products', group: SITE, icon: 'box', for: ADMIN, page: '/admin/products',
    summary: 'Marketing does the daily work. Some things only you can do.',
    keywords: 'product import csv delete trade price stock',
    steps: [
      { title: 'Marketing keeps it up to date', icon: 'edit', by: 'Marketing', do: ['They add products, prices, photos and stock labels. No price change waits for a yes.'] },
      { title: 'Import many at once', icon: 'upload', link: PROD, do: ['Open **Products** and use the CSV import. Download the template first.'] },
      { title: 'Hide or delete', icon: 'decide', link: PROD, do: ['Think before you delete.'], choices: [{ when: 'It may come back', then: 'Turn it off. The page and photos stay.' }, { when: 'It is a mistake', then: 'Delete it.' }], notes: [{ kind: 'stop', text: 'Deleting removes the product’s pictures for good.' }] },
      { title: 'Stock is a label', icon: 'tag', link: PROD, do: ['In stock, low, or out: a person sets it. Orders do not count it down.'] },
    ],
  },
  {
    id: 'admin-offers', title: 'Run offers and customer points', group: SITE, icon: 'coupon', for: ADMIN, page: '/admin/coupons',
    summary: 'Marketing runs the offers. You keep the limits.',
    keywords: 'coupon campaign karma loyalty qr spin banner',
    steps: [
      { title: 'See what is running', icon: 'eye', link: a('coupons', 'Coupons'), do: ['Look at the active coupons, campaigns and QR coupons once a week.'], notes: [{ kind: 'rule', text: 'Marketing can make a coupon of any size without asking. Agree on a limit with the Marketing head.' }] },
      { title: 'Stop a bad one', icon: 'pause', link: a('coupons', 'Coupons'), do: ['Turn off **Active**. It stops at once.'] },
      { title: 'Set the Karma Points', icon: 'star', link: a('loyalty', 'Karma Points (customers)'), do: ['Set how customers earn and use points.'], notes: [{ kind: 'tip', text: 'Karma Points are for customers. Roav Points are for our sales team.' }] },
    ],
  },
  {
    id: 'admin-reviews-reels', title: 'Check product reviews and reels', group: SITE, icon: 'video', for: ADMIN, page: '/admin/reels',
    summary: 'What customers send in, before others see it.',
    keywords: 'review reel video approve reject moderation',
    steps: [
      { title: 'Product reviews', icon: 'star', link: a('reviews', 'Product reviews'), do: ['Read each one and approve or reject it. A bad but honest review should stay.'] },
      { title: 'Reels', icon: 'video', link: a('reels', 'Reels'), do: ['Watch to the end, with sound. Approve it, or reject it with a reason.'] },
      { title: 'Post our own', icon: 'upload', link: a('reels', 'Reels'), do: ['Press **Upload team reel**. It goes live when you publish it.'], notes: [{ kind: 'rule', text: 'At most 60 seconds.' }] },
    ],
  },
];
