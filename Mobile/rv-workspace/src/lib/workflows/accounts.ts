// COPY of Front-end/web/src/lib/workflows/accounts.ts. Change that file, then copy it here; tests/workflows.test.ts fails when they differ.
/** Accounts' guides. Checked on 2026-12-27 against the bank transfer, refund, payment request, pay-later and supplier ledger services. */
import type { Audience, Workflow } from './types';

const ALL: Audience[] = [{ team: 'accounts' }];
const IN = 'Money coming in';
const BACK = 'Refunds';
const OUT = 'Money going out';
const PAPERS = 'Records';

const APP = { href: '/team/approvals', label: 'Approvals' };
const BANK = { href: '/team/bank-transfers', label: 'Bank transfers' };
const EXTRA = { href: '/team/extra-charges', label: 'Extra charges' };
const REF = { href: '/team/refunds', label: 'Refunds' };
const PAY = { href: '/team/payments', label: 'Payments' };
const GST = { href: '/team/gst-invoices', label: 'GST invoices' };
const ORD = { href: '/team/orders', label: 'Order processing' };
const LATER = { href: '/team/pay-later', label: 'B2B / B2C · Pay later' };
const RET = { href: '/team/returns', label: 'Returns' };
const SUP = { href: '/team/suppliers', label: 'Suppliers' };

export const ACCOUNTS_WORKFLOWS: Workflow[] = [
  {
    id: 'clear-approvals', title: 'Clear your approvals each day', group: IN, icon: 'approve', for: ALL, page: '/team/approvals',
    summary: 'One page with every decision that waits for Accounts.',
    keywords: 'approve reject daily list waiting decision',
    steps: [
      { title: 'Open Approvals', icon: 'inbox', link: APP, do: ['Open **Approvals**. Each part shows how many wait and how old the oldest is.'] },
      { title: 'Do the quick ones first', icon: 'clock', link: APP, do: ['Bank transfers and extra charges first. A customer is waiting for both.'], notes: [{ kind: 'time', text: 'Bank transfer and extra charge: 4 office hours. Payments, return refunds and GST invoices: 1 office day.' }] },
      { title: 'Decide', icon: 'decide', link: APP, do: ['Read the bill or proof, then approve or reject.'], notes: [{ kind: 'rule', text: 'Rejecting needs a reason. The person who asked reads it, so write what they must correct.' }] },
      { title: 'Know who decides the rest', icon: 'users', link: APP, do: ['Discounts: GTM head. Return checks: Operations. Paying money out: the admin.'], notes: [{ kind: 'stop', text: 'You cannot approve an extra charge, a price correction or a supplier credit that you raised yourself. A second person must.' }] },
    ],
  },
  {
    id: 'confirm-bank-transfer', title: 'Confirm a customer’s bank transfer', group: IN, icon: 'bank', for: ALL, page: '/team/bank-transfers',
    summary: 'The order starts only when you confirm the money.',
    keywords: 'utr receipt check bank confirm reject neft upi',
    steps: [
      { title: 'GTM records it', icon: 'edit', by: 'GTM', do: ['They add the UTR, the date and the screenshot.'] },
      { title: 'Open To check', icon: 'inbox', link: BANK, do: ['Open **Bank transfers** and stay on **To check**.'], notes: [{ kind: 'time', text: 'Answer within 4 office hours.' }] },
      { title: 'Find it in the bank', icon: 'search', link: BANK, do: ['Press **View full details**.', 'Look in our bank account for the same UTR and the same amount.'], notes: [{ kind: 'stop', text: 'A screenshot is not proof. Confirm only what you see in our bank account.' }] },
      { title: 'Decide', icon: 'decide', link: BANK, do: ['Press the right button.'], choices: [{ when: 'The money is there', then: 'Press **Money is in the bank — confirm**. The order is paid and Procurement starts.' }, { when: 'It is not there', then: 'Press **Not received — reject** and write what GTM should tell the customer.' }, { when: 'Only the UTR or date is typed wrong', then: 'Press **Edit**, correct it and give a reason.' }], notes: [{ kind: 'rule', text: 'If the order total changed or it was already paid, you cannot confirm. Reject it, or send the money back.' }] },
    ],
  },
  {
    id: 'decide-extra-charge', title: 'Decide an extra charge', group: IN, icon: 'coins', for: ALL, page: '/team/extra-charges',
    summary: 'A seller asks for more money on a paid order.',
    keywords: 'extra amount approve reject additional',
    steps: [
      { title: 'GTM asks', icon: 'edit', by: 'GTM', do: ['They write the amount, the reason, and that the customer agreed.'] },
      { title: 'Check it', icon: 'eye', link: EXTRA, do: ['Open **Extra charges** and stay on **Waiting for Accounts**. Read the reason: the customer will see it.'], notes: [{ kind: 'time', text: 'Answer within 4 office hours.' }] },
      { title: 'Approve or reject', icon: 'decide', link: EXTRA, do: ['Approve the amount, or reject it with a note.', 'A small mistake? Press **Edit** and correct it first.'], notes: [{ kind: 'stop', text: 'You cannot approve one you raised yourself.' }] },
      { title: 'GTM collects', icon: 'wallet', by: 'GTM', do: ['A Razorpay payment is confirmed by itself. A bank transfer comes to you in Bank transfers.'] },
    ],
  },
  {
    id: 'record-extra-received', title: 'Record extra money already received', group: IN, icon: 'plus', for: ALL, page: '/team/extra-received',
    summary: 'The customer sent more than the order, for example for packing.',
    keywords: 'extra payment delivery packing price change margin',
    steps: [
      { title: 'Open the order', icon: 'cart', link: ORD, do: ['Find it under **Order processing**, or under **Delivered** if it has arrived.'] },
      { title: 'Record it', icon: 'edit', link: ORD, do: ['Press **Record money already received**.', 'Choose the purpose, then type the amount, UTR and date, and add the screenshot.'], notes: [{ kind: 'rule', text: '“Price change” includes 18% GST and counts in the margin. Delivery, packing and other do not.' }] },
      { title: 'Check the list', icon: 'list', link: { href: '/team/extra-received', label: 'Extra payments received' }, do: ['Open **Extra payments received** to see all of them with totals.'] },
      { title: 'Correct a mistake', icon: 'return', link: ORD, do: ['On the order press **Edit**, or void the entry with a reason.'] },
    ],
  },
  {
    id: 'b2b-and-pay-later', title: 'Check B2B customers and pay later', group: IN, icon: 'handshake', for: ALL, page: '/team/pay-later',
    summary: 'Approve the customer type, and allow shipping before payment.',
    keywords: 'gstin business credit ship before payment due overdue type',
    steps: [
      { title: 'Check the type', icon: 'shield', link: LATER, do: ['Open **B2B / B2C · Pay later**. For a business, check the company name and GSTIN.', 'Under **B2B / B2C to approve**, check what GTM chose, write a note and approve it. Wrong type? Change it with a reason first.'] },
      { title: 'Allow it to ship first?', icon: 'decide', link: LATER, do: ['Only if the customer agreed to pay after the parcel leaves: open **Not paid — ship before payment**, press **Ship before payment…** and write the reason.'], notes: [{ kind: 'stop', text: 'Not possible for a customer who already has an overdue order.' }, { kind: 'tip', text: 'There is no limit on the amount. For a big order, ask the admin first.' }] },
      { title: 'Ask for the money', icon: 'bell', do: ['After shipping, share our bank details or QR with the customer. If they want a Razorpay link, press **Make payment link** on the order and send it yourself.'], notes: [{ kind: 'time', text: 'They have 3 days to pay after the parcel leaves. The system sends the customer nothing.' }] },
      { title: 'Follow it until paid', icon: 'eye', link: LATER, do: ['Watch the unpaid list and ask GTM to call.', 'Paid by bank? Confirm it in Bank transfers.'] },
      { title: 'Change a type later', icon: 'edit', link: { href: '/team/customers', label: 'Customers · B2B / B2C' }, do: ['Open **Customers · B2B / B2C**, press **Change** and give a reason.'], notes: [{ kind: 'rule', text: 'Business customers do not get coupons or offers.' }] },
    ],
  },

  {
    id: 'refund-out-of-stock', title: 'Refund an item we could not get', group: BACK, icon: 'refund', for: ALL, page: '/team/refunds',
    summary: 'The customer chose a refund instead of waiting.',
    keywords: 'cancelled out of stock refund razorpay send back',
    steps: [
      { title: 'The customer decides', icon: 'phone', by: 'GTM or Marketing head', do: ['They call the customer, who asks for a refund.'] },
      { title: 'Open Refunds', icon: 'inbox', link: REF, do: ['Open **Refunds** and stay on **Cancelled orders**.'], notes: [{ kind: 'time', text: 'Answer within 1 office day.' }] },
      { title: 'Check and decide', icon: 'decide', link: REF, do: ['Check the item and the amount.'], choices: [{ when: 'It is right', then: 'Press **Approve refund**. If they paid by Razorpay, the money goes back at once.' }, { when: 'Something is wrong', then: 'Press **Send back** with a reason. It returns to GTM.' }], notes: [{ kind: 'stop', text: 'A Razorpay refund cannot be called back.' }] },
      { title: 'Paid by bank or cash?', icon: 'bank', link: ORD, do: ['Send the money yourself, then open the order and press **Mark as refunded** with the reference.'], notes: [{ kind: 'tip', text: 'Approved refunds that still need a bank payment are not on this list. Pay them the same day.' }] },
    ],
  },
  {
    id: 'refund-a-return', title: 'Refund a returned item', group: BACK, icon: 'return', for: ALL, page: '/team/refunds',
    summary: 'After Operations inspected the item.',
    keywords: 'return refund credit note bank details admin payment',
    steps: [
      { title: 'Operations passes it', icon: 'search', by: 'Operations', do: ['When the item passes the inspection, it comes to you.'] },
      { title: 'Open Returned items', icon: 'inbox', link: REF, do: ['Open **Refunds** and press **Returned items**.'], notes: [{ kind: 'time', text: 'Send it within 1 office day. Do not wait for the supplier’s money.' }] },
      { title: 'Check the amount', icon: 'calculator', link: REF, do: ['The system works out the amount. Read how it got there.', 'Add the GST credit note number if you have it.'] },
      { title: 'Send it', icon: 'send', link: REF, do: ['How did the customer pay?'], choices: [{ when: 'By Razorpay', then: 'Press the button to send the refund and confirm. It cannot be undone.' }, { when: 'By bank or cash', then: 'Type the customer’s bank details twice and send it to the admin for payment.' }] },
      { title: 'The admin pays bank refunds', icon: 'bank', by: 'Admin', do: ['They pay and add the UTR, or send it back to you with a reason.'] },
    ],
  },
  {
    id: 'price-correction', title: 'Send part of the money back', group: BACK, icon: 'tag', for: ALL, page: '/team/approvals',
    summary: 'The customer paid too much, but keeps the item.',
    keywords: 'price correction goodwill wrong price offer partial refund',
    steps: [
      { title: 'Ask for it on the order', icon: 'edit', link: ORD, do: ['Find the order under **Order processing**, or under **Delivered** if it has arrived.', 'Press **Send money back**. Choose the reason, type the amount and write a note.'] },
      { title: 'A second person approves', icon: 'approve', link: APP, by: 'Another Accounts person or admin', do: ['They open Approvals and approve or reject it.'], notes: [{ kind: 'stop', text: 'You cannot approve your own.' }] },
      { title: 'Send the money yourself', icon: 'bank', link: ORD, do: ['Send it by bank, or as a refund in the Razorpay website.'], notes: [{ kind: 'rule', text: 'Approving does not send money. A person must send it.' }] },
      { title: 'Record it', icon: 'check', link: ORD, do: ['On the order press **Record payout** and type the reference and date.'], notes: [{ kind: 'tip', text: 'An approved one that is not yet paid shows only on its order. Finish it the same day.' }] },
    ],
  },
  {
    id: 'move-refund-to-order', title: 'Customer wants the refund used on another order', group: BACK, icon: 'move', for: ALL, page: '/team/refunds',
    summary: 'Only the admin can move it.',
    keywords: 'transfer refund other order adjust',
    steps: [
      { title: 'Check it is possible', icon: 'search', link: ORD, do: ['The same customer must have another order that is not paid yet.'] },
      { title: 'Ask the admin', icon: 'chat', link: { href: '/team/chat', label: 'Team chat' }, do: ['Send both order numbers and the reason. Do not send the refund in the meantime.'] },
      { title: 'The admin moves it', icon: 'move', by: 'Admin', do: ['The other order gets the money.'], notes: [{ kind: 'rule', text: 'It can be undone only while the other order is still unpaid.' }] },
    ],
  },

  {
    id: 'approve-payment-requests', title: 'Check a payment request', group: OUT, icon: 'approve', for: ALL, page: '/team/payments',
    summary: 'Suppliers, couriers, expenses and salaries all pass through here.',
    keywords: 'approve payment supplier expense courier hold decline salary bill',
    steps: [
      { title: 'Someone asks', icon: 'inbox', by: 'Any team', do: ['They send a request with a bill. It gets a number that starts with PR.'] },
      { title: 'Open To approve', icon: 'list', link: PAY, do: ['Open **Payments** and press **To approve**.'], notes: [{ kind: 'time', text: 'Answer within 1 office day.' }] },
      { title: 'Check five things', icon: 'search', link: PAY, do: ['The bill is real and readable.', 'The amount is the same as on the bill.', 'The name and bank details are right.', 'It is for the right order.', 'It was not paid before.'], notes: [{ kind: 'rule', text: 'If the supplier’s bank details changed in the last 30 days, a warning shows. Call the supplier before you approve.' }] },
      { title: 'Decide', icon: 'decide', link: PAY, do: ['Press the right button.'], choices: [{ when: 'All correct', then: 'Press **Approve**. If the margin is low, you must accept that first.' }, { when: 'Something is wrong', then: 'Press **Decline** and write what to correct.' }, { when: 'Approved, but must wait', then: 'Press **Put on hold** with a reason. Later press **Release hold**.' }] },
      { title: 'The admin pays', icon: 'bank', by: 'Admin', do: ['They send the money and add the proof.'], notes: [{ kind: 'stop', text: 'Accounts cannot send money from the panel.' }] },
    ],
  },
  {
    id: 'subscriptions-and-dues', title: 'Check subscriptions and monthly dues', group: OUT, icon: 'repeat', for: ALL, page: '/team/payments',
    summary: 'Software, internet, rent and other repeating bills.',
    keywords: 'subscription recurring monthly due verify renewal',
    steps: [
      { title: 'A team adds it', icon: 'plus', by: 'Any team', do: ['They type the name, the amount and the due date.'] },
      { title: 'Verify it', icon: 'shield', link: PAY, do: ['Open **Payments**, then **Subscriptions & dues**. Press **Verify**, or **Reject** with a reason.'] },
      { title: 'They mark it paid', icon: 'wallet', by: 'The person who added it', do: ['From 3 days before the due date they can mark it paid. This makes an expense.'] },
      { title: 'Approve the expense', icon: 'approve', link: PAY, do: ['Check the invoice and approve it.'], notes: [{ kind: 'stop', text: 'The person who marked it paid cannot approve it. A second person must.' }] },
    ],
  },
  {
    id: 'supplier-balances', title: 'Keep supplier balances right', group: OUT, icon: 'factory', for: ALL, page: '/team/suppliers',
    summary: 'What we owe them, and what they owe us.',
    keywords: 'supplier credit bill due refund claim confirm received csv',
    steps: [
      { title: 'See what we owe', icon: 'receipt', link: PAY, do: ['Open **Payments**, then **We owe suppliers**. Look at **Overdue** and **Due this week**.'] },
      { title: 'Approve credit entries', icon: 'coins', link: PAY, do: ['Open **Supplier credit**. Check the proof and approve or decline.'], notes: [{ kind: 'stop', text: 'You cannot approve one you raised. Only the admin can write money off.' }] },
      { title: 'Confirm money for returns', icon: 'return', link: RET, do: ['Open **Returns**, then **Suppliers owe us**. Press the return number to open the return.', 'There, say if the money is in our bank or taken off a bill, and press **Confirm received**.'] },
      { title: 'Correct a supplier', icon: 'edit', link: SUP, do: ['Open **Suppliers** to correct details or stop using one, with a reason.'], notes: [{ kind: 'stop', text: 'Only Procurement can add a new supplier for its orders.' }] },
    ],
  },

  {
    id: 'upload-gst-invoice', title: 'Make and upload the GST invoice', group: PAPERS, icon: 'receipt', for: ALL, page: '/team/gst-invoices',
    summary: 'For every order after it ships.',
    keywords: 'zoho tax invoice pdf send customer',
    steps: [
      { title: 'The order ships', icon: 'truck', by: 'Procurement', do: ['After that, the order shows in your list.'] },
      { title: 'Open the list', icon: 'list', link: GST, do: ['Open **GST invoices** and stay on **Invoice not uploaded**.'], notes: [{ kind: 'time', text: 'Do it within 1 office day.' }] },
      { title: 'Make it in Zoho', icon: 'file', do: ['Make the invoice in Zoho with the same items and amounts, and download the PDF.'] },
      { title: 'Upload it', icon: 'upload', link: GST, do: ['Open the order, press **Upload invoice**, and add the number, date and PDF.'] },
      { title: 'Send it', icon: 'send', link: GST, do: ['Press **Send to customer**.'], choices: [{ when: 'The email failed', then: 'Press **Try sending again**.' }, { when: 'The customer has no email', then: 'Download it and ask GTM to send it on WhatsApp.' }, { when: 'The invoice was wrong', then: 'Press **Replace / correct** and say why.' }] },
    ],
  },
  {
    id: 'month-end-points', title: 'Take Roav Points to payroll', group: PAPERS, icon: 'trophy', for: ALL, page: '/team/roav-points/all',
    summary: 'The sales team’s points at the end of the month.',
    keywords: 'incentive month csv payroll points',
    steps: [
      { title: 'The admin approves the month', icon: 'approve', by: 'Admin', do: ['Points are final only after that.'] },
      { title: 'Open the month', icon: 'calendar', link: { href: '/team/roav-points/all', label: 'Roav Points' }, do: ['Open **Roav Points**, then **Month & people**, and pick the month.'] },
      { title: 'Download it', icon: 'file', link: { href: '/team/roav-points/all', label: 'Roav Points' }, do: ['Press **Payroll CSV** and give it to HR for that month’s payroll.'], notes: [{ kind: 'tip', text: 'Points do not go to payslips by themselves. HR adds them as a bonus line.' }] },
    ],
  },
  {
    id: 'fix-past-sales', title: 'Correct past sales', group: PAPERS, icon: 'clock', for: ALL, page: '/team/past-sales',
    summary: 'Store and phone sales from before the website.',
    keywords: 'offline sale import csv delete restore',
    steps: [
      { title: 'Open Past sales', icon: 'clock', link: { href: '/team/past-sales', label: 'Past sales' }, do: ['Find the sale by date or customer.'] },
      { title: 'Correct it', icon: 'edit', link: { href: '/team/past-sales', label: 'Past sales' }, do: ['Edit any entry. You can also **Delete** and **Restore**, or undo a full upload.'] },
      { title: 'Check the total', icon: 'chart', link: { href: '/team/past-sales', label: 'Past sales' }, do: ['The sales totals change at once, so check them after you finish.'] },
    ],
  },
];
