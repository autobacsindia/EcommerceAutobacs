// COPY of Front-end/web/src/lib/workflows/procurement.ts. Change that file, then copy it here; tests/workflows.test.ts fails when they differ.
/** Procurement's guides. Checked on 2026-12-27 against teamWorkflowService, paymentRequestService, returnService and the supplier services. */
import type { Audience, Workflow } from './types';

const ALL: Audience[] = [{ team: 'procurement' }];
const HEAD: Audience[] = [{ team: 'procurement', only: 'head' }];

const ORDERS = 'Orders';
const RETURNS = 'Returns';
const SUPPLIERS = 'Suppliers';
const APP = 'Partner app';
const PRICES = 'Prices and fees';

const P = { href: '/team/procurement', label: 'Orders' };
const PAY = { href: '/team/payments', label: 'Payments' };
const RET = { href: '/team/returns', label: 'Returns' };
const SUP = { href: '/team/suppliers', label: 'Suppliers' };
const RATE = { href: '/team/supplier-ratings', label: 'Supplier ratings' };
const PART = { href: '/team/partners', label: 'Supplier partners' };
const DEL = { href: '/team/deliveries', label: 'Deliveries' };
const ENQ = { href: '/team/supplier-enquiries', label: 'Supplier enquiries' };
const COUR = { href: '/team/couriers', label: 'Courier partners' };
const CALC = { href: '/team/price-calculator', label: 'Price calculator' };
const SHIP = { href: '/team/shipping-calculator', label: 'Shipping calculator' };
const FEES = { href: '/team/delivery-fees', label: 'Delivery fees' };

export const PROCUREMENT_WORKFLOWS: Workflow[] = [
  {
    id: 'handle-a-paid-order', title: 'Handle a paid order, start to end', group: ORDERS, icon: 'cart', for: ALL, page: '/team/procurement',
    summary: 'The whole road of an order through your team.',
    keywords: 'new order process overview stock supplier dispatch',
    steps: [
      { title: 'A paid order arrives', icon: 'bell', by: 'The system', do: ['When the customer’s payment is confirmed, the order appears in your list.'], notes: [{ kind: 'rule', text: 'An unpaid order never comes to you, unless Accounts or the admin allowed it to ship before payment.' }] },
      { title: 'Open To do', icon: 'list', link: P, do: ['Open **Orders** and stay on **To do**. Start with the oldest.'], screen: { title: 'Orders', items: ['*To do', 'All in progress'] } },
      { title: 'Check the stock', icon: 'box', link: P, do: ['Press one button for each product.'], choices: [{ when: '**In stock** (the supplier has it)', then: 'Ask for the supplier’s payment, or ship it.' }, { when: '**Our warehouse** (we have it)', then: 'Pack it and send it.' }, { when: '**Out of stock**', then: 'GTM asks the customer: wait or refund.' }], notes: [{ kind: 'time', text: 'Within 2 office hours of the order.' }] },
      { title: 'Ask for the supplier payment', icon: 'wallet', link: P, do: ['Choose the supplier, type the amount and attach the bill.'] },
      { title: 'Payment is approved and sent', icon: 'approve', by: 'Accounts, then admin', do: ['Accounts approves the request. The admin pays the supplier.'], notes: [{ kind: 'time', text: 'If it is slow, ask Accounts in Team chat. The time limit is 4 office hours.' }] },
      { title: 'Ship it', icon: 'truck', link: P, do: ['When the parcel leaves, upload the proof or type the tracking number. The customer is told.'] },
      { title: 'Operations delivers', icon: 'home', by: 'Operations', do: ['They follow the parcel and mark it delivered.'] },
    ],
  },
  {
    id: 'check-stock', title: 'Check stock on a new order', group: ORDERS, icon: 'box', for: ALL, page: '/team/procurement',
    summary: 'The first thing to do for every new order.',
    keywords: 'in stock out of stock warehouse undo new order',
    steps: [
      { title: 'Open the order', icon: 'cart', link: P, do: ['Open **Orders**, **To do**, and press the order.'], notes: [{ kind: 'time', text: 'Do it within 2 office hours.' }] },
      { title: 'Ask the supplier', icon: 'phone', link: P, do: ['Call the supplier, or check our own shelf.'] },
      { title: 'Press the right button', icon: 'decide', link: P, do: ['Press one button for each product.'], screen: { title: 'A product on the order', items: ['*In stock', 'Our warehouse', 'Out of stock'] }, notes: [{ kind: 'tip', text: '**In stock** means the SUPPLIER has it. If the item is with us, press **Our warehouse**.' }] },
      { title: 'Out of stock? GTM calls', icon: 'chat', by: 'GTM or Marketing head', do: ['They ask the customer to wait or take a refund. If the customer waits, the item comes back to you.'], notes: [{ kind: 'stop', text: 'You cannot record the customer’s answer.' }] },
      { title: 'Wrong button?', icon: 'return', link: P, do: ['Press **Undo**. The item goes back to New Order.', 'Found stock later? Just press **In stock**. The question to the customer is withdrawn.'], notes: [{ kind: 'rule', text: '**Undo** stops working after a supplier payment or a refund was asked for.' }] },
    ],
  },
  {
    id: 'pay-a-supplier', title: 'Ask for a supplier payment', group: ORDERS, icon: 'wallet', for: ALL, page: '/team/procurement',
    summary: 'You ask, Accounts approves, the admin pays.',
    keywords: 'supplier payment request bill margin approval pay',
    steps: [
      { title: 'Press Request supplier payment', icon: 'plus', link: P, do: ['Open the order and press **Request supplier payment** on the product.'] },
      { title: 'Fill it', icon: 'edit', link: P, do: ['Pick the supplier, type the amount and attach the bill.', 'Do we have credit with them? Tick **Use supplier credit on this payment**.'], notes: [{ kind: 'rule', text: 'If our margin is below the minimum set by the admin, you must write a reason, and Accounts must accept it.' }, { kind: 'rule', text: 'The supplier must be active and have bank or UPI details.' }] },
      { title: 'Accounts checks', icon: 'approve', by: 'Accounts', do: ['They approve, hold or decline it.'], notes: [{ kind: 'time', text: 'Within 1 office day.' }] },
      { title: 'The admin pays', icon: 'bank', by: 'Admin', do: ['The item then moves to Ordered From Supplier by itself.'], notes: [{ kind: 'stop', text: 'Only the admin can send the money.' }] },
      { title: 'Follow the answer', icon: 'eye', link: PAY, do: ['Open **Payments** to see where it is.'], choices: [{ when: 'Declined', then: 'Read the reason, correct it and send it again.' }, { when: 'On hold', then: 'Answer the question from Accounts.' }, { when: 'Paid', then: 'Ask the supplier to send the item.' }] },
    ],
  },
  {
    id: 'ship-from-supplier', title: 'Ship from the supplier', group: ORDERS, icon: 'truck', for: ALL, page: '/team/procurement',
    summary: 'The supplier sends the parcel straight to the customer.',
    keywords: 'dispatch proof photo courier tracking send parcel',
    steps: [
      { title: 'Get the proof', icon: 'image', link: P, do: ['Ask the supplier for the parcel photo or the courier receipt, with the tracking number.'], notes: [{ kind: 'time', text: 'Within 3 office days after we paid the supplier.' }] },
      { title: 'Tick what left', icon: 'check', link: P, do: ['Open the order. In the box for sending from the supplier, tick only the products that really left.'] },
      { title: 'Add the photo', icon: 'upload', link: P, do: ['Press **Add photo or PDF**.', 'Type the courier’s name and the tracking number.'], notes: [{ kind: 'rule', text: 'A photo or PDF is a must. The courier and tracking can stay empty, but please fill them: without them, Operations cannot follow the parcel.' }] },
      { title: 'Mark it shipped', icon: 'send', link: P, do: ['Press the upload button. The customer is told and Operations takes over.'], notes: [{ kind: 'stop', text: 'It is refused while a supplier payment for that item is still waiting.' }] },
      { title: 'Made a mistake?', icon: 'edit', link: P, do: ['Press **Edit dispatch details** while the parcel is on its way. The customer gets the new details.'], notes: [{ kind: 'rule', text: 'Only Procurement can correct a tracking number. Operations cannot.' }] },
    ],
  },
  {
    id: 'ship-from-our-warehouse', title: 'Ship from our own warehouse', group: ORDERS, icon: 'home', for: ALL, page: '/team/procurement',
    summary: 'The item is with us. Pack it and send it.',
    keywords: 'dispatch pack own stock courier tracking free gift',
    steps: [
      { title: 'Mark it Our warehouse', icon: 'box', link: P, do: ['On the product, press **Our warehouse**.'] },
      { title: 'Pack it', icon: 'gift', link: P, do: ['Check the item and pack it well. If the order has a free gift, it goes in this box.'], notes: [{ kind: 'time', text: 'Send it within 1 office day.' }] },
      { title: 'Book the courier', icon: 'truck', link: P, do: ['Type the courier and the tracking number.'], notes: [{ kind: 'rule', text: 'Both are a must here. The photo is optional. This is the opposite of a supplier parcel.' }] },
      { title: 'Press Dispatch', icon: 'send', link: P, do: ['Press **Dispatch**. The customer is told and Operations takes over.'] },
    ],
  },
  {
    id: 'change-or-split-supplier', title: 'Use two suppliers, or change the supplier', group: ORDERS, icon: 'move', for: ALL, page: '/team/procurement',
    summary: 'When one supplier cannot send everything.',
    keywords: 'split supplier parts swap change reason',
    steps: [
      { title: 'Choose what you need', icon: 'decide', link: P, do: ['Open the order and look at the product.'], choices: [{ when: 'Two suppliers for one item', then: 'Press **Split across suppliers** and add each part.' }, { when: 'Another supplier instead', then: 'Press **Change supplier**, pick the new one and choose the reason.' }] },
      { title: 'Check the old payment', icon: 'wallet', link: PAY, do: ['See what happened to the first request.'], choices: [{ when: 'It was still waiting', then: 'It is cancelled by itself.' }, { when: 'It was approved or on hold', then: 'Ask Accounts to decline it. An approved one they must put on hold first. The change is blocked until then.' }, { when: 'It was paid', then: 'The old supplier owes us. See “Get money back from a supplier”.' }] },
      { title: 'Pay and ship each part', icon: 'truck', link: P, do: ['Each part has its own payment and its own parcel.'], notes: [{ kind: 'rule', text: 'A part can ship only after it is paid. One item can have 6 active parts at most.' }] },
      { title: 'Accounts reviews', icon: 'approve', by: 'Accounts', do: ['They look at the change afterwards and approve or reject it.'], notes: [{ kind: 'rule', text: 'The change works at once. A rejection is a note for you to act on. It does not undo the change.' }] },
    ],
  },
  {
    id: 'made-to-order', title: 'Pay for a made-to-order item in parts', group: ORDERS, icon: 'factory', for: ALL, page: '/team/procurement',
    summary: 'For items the supplier must first make.',
    keywords: 'advance custom deal agreed total completion date',
    steps: [
      { title: 'Agree with the supplier', icon: 'handshake', link: P, do: ['Fix the total price and the date it will be ready.'] },
      { title: 'Save the deal', icon: 'file', link: P, do: ['On the product press **Made to order — pay in parts**, and enter the total and the date.'] },
      { title: 'Ask for the advance', icon: 'wallet', link: P, do: ['Press **Request advance**. Later press **Request next payment**.'], notes: [{ kind: 'approval', text: 'Every part goes to Accounts and then to the admin.' }, { kind: 'rule', text: 'One waiting payment at a time, and never more than the agreed total. After an approved advance, the customer’s order cannot be cancelled.' }] },
      { title: 'Ship when fully paid', icon: 'truck', link: P, do: ['When the supplier is paid in full, ship it like any other item.'], notes: [{ kind: 'stop', text: 'It cannot be shipped before that.' }] },
    ],
  },
  {
    id: 'set-delivery-dates', title: 'Set delivery dates and explain late parcels', group: ORDERS, icon: 'calendar', for: ALL, page: '/team/deliveries',
    summary: 'You and Operations both do this.',
    keywords: 'eta expected delivery overdue reason late',
    steps: [
      { title: 'Open Deliveries', icon: 'truck', link: DEL, do: ['Open **Deliveries** and look for parcels without a date.'] },
      { title: 'Set the date', icon: 'calendar', link: DEL, do: ['Press **Set expected delivery**, pick the day and press **Save date**.'], notes: [{ kind: 'rule', text: 'If you move the date later, the customer gets a “running late” message by itself, about 2 minutes later.' }] },
      { title: 'Explain a late one', icon: 'warn', link: DEL, do: ['On an overdue parcel press **Add reason**, choose one and press **Save reason**.'], notes: [{ kind: 'rule', text: 'The customer never sees your reason.' }] },
      { title: 'Operations delivers', icon: 'home', by: 'Operations', do: ['They update each step and mark it delivered.'], notes: [{ kind: 'stop', text: 'Procurement cannot mark a parcel delivered.' }] },
    ],
  },
  {
    id: 'track-an-import', title: 'Track an import', group: ORDERS, icon: 'globe', for: ALL, page: '/team/payments',
    summary: 'From the foreign supplier to our storage.',
    keywords: 'import customs air sea shipment stage container',
    steps: [
      { title: 'Start tracking', icon: 'plus', link: PAY, do: ['Open **Payments**, open the supplier payment and press **Track as import**.'] },
      { title: 'Add the shipping details', icon: 'edit', link: PAY, do: ['Choose air or sea, and add the carrier and the AWB or BL number.'] },
      { title: 'Move it forward', icon: 'move', link: PAY, do: ['Each time something happens, choose the next stage and mark it.'], notes: [{ kind: 'rule', text: 'Purchased → Export clearance → Departed → In transit → Arrived in India → Customs → At our storage → Dispatched → Delivered. You may skip a stage.' }, { kind: 'approval', text: 'Only the Procurement head or the admin can move it back, with a reason.' }] },
      { title: 'Check it weekly', icon: 'eye', link: PAY, do: ['Open the **Imports** tab once a week.'], notes: [{ kind: 'tip', text: 'Nobody is reminded about a stuck import, so put it in your own tasks.' }] },
    ],
  },

  {
    id: 'return-to-supplier', title: 'Send a return straight to the supplier', group: RETURNS, icon: 'return', for: ALL, page: '/team/returns',
    summary: 'Operations approved it. You arrange the pickup.',
    keywords: 'pickup return supplier check courier failed',
    steps: [
      { title: 'Operations approves', icon: 'approve', by: 'Operations', do: ['They approve the return and choose the supplier as the destination.'] },
      { title: 'Open the list', icon: 'list', link: RET, do: ['Open **Returns** and press **Going to suppliers**.'] },
      { title: 'Book the pickup', icon: 'truck', link: RET, do: ['Type the courier and tracking, say who booked it, and press **Save pickup**.'], choices: [{ when: 'The pickup failed', then: 'Record the failed pickup and why. Then book again.' }, { when: 'It arrived', then: 'Press **The supplier has it**.' }], notes: [{ kind: 'time', text: 'Book within 1 office day.' }, { kind: 'rule', text: 'After two failed pickups the return is cancelled by itself.' }] },
      { title: 'Save what the supplier found', icon: 'search', link: RET, do: ['Choose passed or failed, write what they said, and press **Save the supplier’s check**.'] },
      { title: 'Operations and Accounts finish', icon: 'refund', by: 'Operations, then Accounts', do: ['Operations confirms the check. Accounts sends the customer’s refund.'], notes: [{ kind: 'stop', text: 'Procurement cannot approve a return or refund a customer.' }] },
    ],
  },
  {
    id: 'claim-from-supplier', title: 'Get money back from a supplier', group: RETURNS, icon: 'refund', for: ALL, page: '/team/returns',
    summary: 'For a returned item, or a paid order the supplier could not send.',
    keywords: 'supplier claim credit note refund replacement owes us',
    steps: [
      { title: 'Find the claim', icon: 'search', link: RET, do: ['It works in two ways.'], choices: [{ when: 'A customer returned the item', then: 'Open **Returns** and press **Supplier returns**. The claim opens by itself when the item passes the check. Go on with the next steps.' }, { when: 'A paid item was cancelled, or the supplier changed', then: 'Open the payment, press **Supplier must refund**, then **Send to accounts**. When the money is back, press **Supplier refunded**. You are done; the next steps are only for returns.' }] },
      { title: 'Ask the supplier', icon: 'phone', link: RET, do: ['Send them the photos and ask for the money, a credit note or a new item.'], notes: [{ kind: 'time', text: 'Get an answer within 2 office days.' }] },
      { title: 'Record the answer', icon: 'edit', link: RET, do: ['Press **Supplier accepted** or **Supplier rejected**.', 'If they accepted, record what they promised and the amount.'], notes: [{ kind: 'rule', text: 'A rejection needs a note. The customer’s refund never waits for the supplier.' }] },
      { title: 'Chase until it comes', icon: 'clock', link: RET, do: ['Open **Suppliers owe us** to see the totals.'] },
      { title: 'Accounts confirms', icon: 'approve', by: 'Accounts', do: ['They confirm the money or the credit note.'], notes: [{ kind: 'rule', text: 'You can confirm a free replacement yourself, with a note.' }] },
    ],
  },

  {
    id: 'keep-supplier-list', title: 'Add or change a supplier', group: SUPPLIERS, icon: 'users', for: ALL, page: '/team/suppliers',
    summary: 'Right details mean fast payments.',
    keywords: 'supplier bank upi gst inactive new edit',
    steps: [
      { title: 'Search first', icon: 'search', link: SUP, do: ['Open **Suppliers** and search, so the same supplier is not added twice.'] },
      { title: 'Add the supplier', icon: 'plus', link: SUP, do: ['Press **Add supplier**. Fill the name, contact, GST number and the city they ship from.'] },
      { title: 'Add how we pay them', icon: 'bank', link: SUP, do: ['Choose bank transfer or UPI and type the details. Call the supplier and read the number back to them.'], notes: [{ kind: 'rule', text: 'Without bank or UPI details they cannot be paid. After a change of bank details, payments show a warning for 30 days.' }] },
      { title: 'Stop using one', icon: 'pause', link: SUP, do: ['Press **Mark inactive**. Press **Reactivate** to bring them back.'], notes: [{ kind: 'rule', text: 'A supplier is never deleted.' }] },
    ],
  },
  {
    id: 'rate-a-supplier', title: 'Rate a supplier after an order', group: SUPPLIERS, icon: 'trophy', for: ALL, page: '/team/supplier-ratings',
    summary: 'Judge suppliers on real orders, then buy from the better ones.',
    keywords: 'supplier rating feedback quality damaged wrong product packaging late stars history',
    steps: [
      { title: 'Open the finished orders', icon: 'list', link: RATE, do: ['Open **Supplier ratings**. **Past orders** shows every finished order still waiting for feedback, old ones too.'] },
      { title: 'Rate each supplier', icon: 'edit', link: RATE, do: ['Press **Open**. Give 1 to 5 stars for quality, accuracy, packaging, delivery time and service.', 'Tick what went wrong and write a comment.'], notes: [{ kind: 'tip', text: 'Do not know? Choose **Can’t say**. It does not lower the rating.' }, { kind: 'rule', text: 'One feedback for each supplier on each order. A low score needs a comment.' }] },
      { title: 'Made a mistake?', icon: 'return', link: RATE, do: ['Press **Correct this** and say why. The earlier version stays in the history.'], notes: [{ kind: 'rule', text: 'Only the person who wrote it, or the Procurement head, can correct it.' }] },
      { title: 'Choose a better supplier', icon: 'trophy', link: RATE, do: ['Open **Suppliers** to see the best and the lowest rated.', 'You also see the rating beside each name when you pick a supplier.'], notes: [{ kind: 'rule', text: 'A rating never blocks an order. Suppliers and customers never see it.' }] },
    ],
  },
  {
    id: 'compare-suppliers', title: 'Ask suppliers for their price', group: SUPPLIERS, icon: 'chat', for: ALL, page: '/team/supplier-enquiries',
    summary: 'Ask many, compare, and choose one.',
    keywords: 'supplier enquiry quote compare whatsapp rfq',
    steps: [
      { title: 'Make the enquiry', icon: 'plus', link: ENQ, do: ['Open **Supplier enquiries** and press **New enquiry**.', 'Add the items and the suppliers, then press **Save and send**.'] },
      { title: 'Send it yourself', icon: 'send', link: ENQ, do: ['Press **Open WhatsApp** for each supplier and send the message there.'], notes: [{ kind: 'rule', text: 'The panel sends nothing by itself. It only opens WhatsApp with the text ready.' }] },
      { title: 'Record each answer', icon: 'edit', link: ENQ, do: ['Press **Record reply** and type the price, GST, stock and days.'], notes: [{ kind: 'time', text: 'Chase suppliers who did not answer within 2 office days.' }] },
      { title: 'Compare and choose', icon: 'trophy', link: ENQ, do: ['Compare the quotes. Press **Close**, pick the supplier, then press **Close enquiry**.'], notes: [{ kind: 'rule', text: 'Choosing here does not order or pay anything. Do that on the order.' }] },
    ],
  },
  {
    id: 'supplier-credit', title: 'Record and use supplier credit', group: SUPPLIERS, icon: 'coins', for: ALL, page: '/team/suppliers',
    summary: 'Money a supplier holds for us.',
    keywords: 'credit note balance adjustment refund received',
    steps: [
      { title: 'Open the supplier’s credit', icon: 'coins', link: SUP, do: ['Open **Suppliers** and press **Credit** on the supplier.'] },
      { title: 'Add the entry', icon: 'plus', link: SUP, do: ['Press **Add credit entry**, choose the kind, type the amount and attach the proof.'] },
      { title: 'Accounts approves', icon: 'approve', by: 'Accounts', do: ['It counts only after they approve it.'], notes: [{ kind: 'rule', text: 'Only the admin can write off money a supplier owes us.' }] },
      { title: 'Use it on a payment', icon: 'wallet', link: P, do: ['When you ask for the next payment, tick **Use supplier credit on this payment**.'], notes: [{ kind: 'tip', text: 'If the credit covers the full bill, no money has to be sent.' }] },
    ],
  },
  {
    id: 'bills-we-owe', title: 'Keep the bills we owe', group: SUPPLIERS, icon: 'receipt', for: ALL, page: '/team/payments',
    summary: 'The supplier gave us time to pay. Do not miss the date.',
    keywords: 'due bill credit period overdue supplier owe',
    steps: [
      { title: 'Add the bill', icon: 'plus', link: PAY, do: ['Open **Payments**, press **We owe suppliers**, then **Add a bill**.', 'Fill the supplier, amount and due date.'] },
      { title: 'See what is due', icon: 'calendar', link: PAY, do: ['Look at **Overdue** and **Due this week**.'] },
      { title: 'Ask to pay', icon: 'wallet', link: PAY, do: ['Press **Pay**, type the amount (a part is fine) and send it for approval.'], notes: [{ kind: 'approval', text: 'It goes to Accounts and then to the admin.' }] },
      { title: 'Wrong bill?', icon: 'return', link: PAY, do: ['Press **Cancel bill** and give a reason.'], notes: [{ kind: 'rule', text: 'Only possible if no payment was asked for yet.' }] },
    ],
  },
  {
    id: 'pay-a-courier', title: 'Pay a courier partner', group: SUPPLIERS, icon: 'truck', for: [{ team: 'procurement' }, { team: 'operations' }], page: '/team/payments',
    summary: 'Save the courier once, then record each payment.',
    keywords: 'courier partner payment bill upi qr',
    steps: [
      { title: 'Add the courier', icon: 'plus', link: COUR, do: ['Open **Courier partners** and press **Add courier partner**. Save their UPI, QR or bank details.'] },
      { title: 'Record the payment', icon: 'receipt', link: PAY, do: ['Open **Payments**, then **Courier expenses**, and press **Add courier expense**.', 'Fill what you know: courier, amount, order, date, method, reference.', 'Choose **Already paid** or **Not paid yet**.'], notes: [{ kind: 'tip', text: 'From an order: press **Add expense for this order** and choose **Courier partner**.' }, { kind: 'rule', text: 'No courier or no amount? It waits under **Details missing** until you fill it in.' }] },
      { title: 'Accounts approves', icon: 'approve', by: 'Accounts', do: ['They check it. One marked **Already paid** is then closed as paid.'] },
      { title: 'The admin pays', icon: 'bank', by: 'Admin', do: ['Only the ones marked **Not paid yet**. Many bills of one courier can be paid together.'] },
      { title: 'Follow it', icon: 'eye', link: PAY, do: ['Every one is listed under **Courier expenses**, with search and filters.'], notes: [{ kind: 'rule', text: 'Chose the wrong courier? Cancel it and record it again.' }] },
    ],
  },

  {
    id: 'supplier-app-login', title: 'Give a supplier a Partner app login', group: APP, icon: 'phone', for: ALL, page: '/team/partners',
    summary: 'Make a login, or approve someone who signed up.',
    keywords: 'partner login password sign up approve carkart warehouse',
    steps: [
      { title: 'Choose the way', icon: 'decide', link: PART, do: ['Open **Supplier partners**.'], choices: [{ when: 'You invite them', then: 'Press **Add supplier login**, fill it and press **Make login**.' }, { when: 'They signed up themselves', then: 'Open them under **Waiting**.' }] },
      { title: 'Check the papers', icon: 'shield', link: PART, do: ['For a sign-up, check the GST certificate and the cheque.', 'Press **Approve supplier**, **Ask to fix** or **Reject**.'], notes: [{ kind: 'stop', text: '**Reject** is final. If something is only missing, use **Ask to fix**.' }] },
      { title: 'Choose what they use', icon: 'switch', link: PART, do: ['Tick **Warehouse partner** if they sell to us, **Carkart buyer** if they buy from us, or both.'] },
      { title: 'Send the login', icon: 'send', link: PART, do: ['Press **Copy message** and send it to them yourself.'], notes: [{ kind: 'rule', text: 'The first password shows only once.' }] },
      { title: 'Later', icon: 'lock', link: PART, do: ['Use **Reset password** if they forgot it, or **Disable login** to stop them.'], notes: [{ kind: 'rule', text: 'Disabling the login does not remove their products from the website.' }] },
    ],
  },
  {
    id: 'approve-supplier-products', title: 'Approve a supplier’s product', group: APP, icon: 'approve', for: ALL, page: '/team/partners',
    summary: 'Suppliers send products. You decide what customers see.',
    keywords: 'listing product link new live hide partner',
    steps: [
      { title: 'Open what is waiting', icon: 'inbox', link: PART, do: ['Open **Supplier partners** and press **Supplier products**.'] },
      { title: 'New or already ours?', icon: 'decide', link: PART, do: ['Search our products first.'], choices: [{ when: 'We already sell it', then: 'Link it to our product.' }, { when: 'It is new', then: 'Make it a new product.' }] },
      { title: 'Clean it', icon: 'edit', link: PART, do: ['Fix the name, category, description and photos. Set the selling price.'], notes: [{ kind: 'stop', text: 'You cannot sell below the supplier’s cost. Below our lowest margin you must write a reason.' }] },
      { title: 'Approve', icon: 'check', link: PART, do: ['Press **Approve as new product** or **Approve and link**.', 'Not ready for customers? Tick **Approve but keep hidden from customers**.'], notes: [{ kind: 'rule', text: 'A new product goes live on the website at once. Nobody checks it after you.' }] },
    ],
  },
  {
    id: 'supplier-price-change', title: 'Decide on a supplier’s price change', group: APP, icon: 'tag', for: ALL, page: '/team/partners',
    summary: 'The supplier’s cost changed. Does our price change?',
    keywords: 'price review margin rule cost target',
    steps: [
      { title: 'Open Price reviews', icon: 'inbox', link: PART, do: ['Open **Supplier partners** and press **Price reviews**.'], notes: [{ kind: 'rule', text: 'The website price does not move until you decide.' }] },
      { title: 'Compare', icon: 'calculator', link: PART, do: ['Look at the new cost, our price and the margin that is left.'] },
      { title: 'Decide', icon: 'decide', link: PART, do: ['Set the new website price, or press **Keep the current price**.'], notes: [{ kind: 'stop', text: 'You cannot keep a price that is below the new cost.' }] },
      { title: 'Margin rules', icon: 'settings', link: PART, do: ['In **Margin rules** you can set the target and the lowest margin, for all products or one category.'], notes: [{ kind: 'tip', text: 'These rules change prices for many products. Ask your head before you change one.' }] },
    ],
  },

  {
    id: 'work-out-a-price', title: 'Work out a price', group: PRICES, icon: 'calculator', for: ALL, page: '/team/price-calculator',
    summary: 'What to sell for, or the most we can pay.',
    keywords: 'price calculator margin freight shipping pincode weight cost',
    steps: [
      { title: 'Find the freight', icon: 'truck', link: SHIP, do: ['Open **Shipping calculator**, type the pincode and the weight.'], notes: [{ kind: 'tip', text: 'It is an estimate. The fee a customer pays at checkout comes from **Delivery fees**.' }] },
      { title: 'Choose the question', icon: 'decide', link: CALC, do: ['Open **Price calculator**.'], choices: [{ when: 'You know the cost', then: 'Use **Selling price from cost**.' }, { when: 'You know the market price', then: 'Use **Most we can pay**.' }] },
      { title: 'Use the answer', icon: 'check', link: CALC, do: ['Write the number down or copy it.'], notes: [{ kind: 'rule', text: 'Nothing is saved, and no price on the website changes.' }] },
    ],
  },
  {
    id: 'change-delivery-fees', title: 'Change delivery fees', group: PRICES, icon: 'truck', for: ALL, page: '/team/delivery-fees',
    summary: 'What customers pay for delivery at checkout.',
    keywords: 'rate card shipping charge kg distance packing',
    steps: [
      { title: 'Get a real courier bill', icon: 'receipt', link: FEES, do: ['Take each rate from a real bill, not a guess.'] },
      { title: 'Change the rates', icon: 'edit', link: FEES, do: ['Open **Delivery fees** (under **More** in the menu) and change the rates.'] },
      { title: 'Check, then save', icon: 'check', link: FEES, do: ['Tell your head, then press **Save rates**.'], notes: [{ kind: 'rule', text: 'Customers pay the new rates at once. Nobody approves it after you.' }, { kind: 'stop', text: 'Only the admin can turn delivery fees or GST on them on or off.' }] },
    ],
  },
  {
    id: 'see-all-payments', title: 'See all company payments', group: PRICES, icon: 'eye', for: HEAD, page: '/team/payments',
    summary: 'For the Procurement head: money out, money in, refunds.',
    keywords: 'all payments company received refunds view head',
    steps: [
      { title: 'Open All payments', icon: 'wallet', link: PAY, do: ['Open **Payments** and press **All payments**.'], notes: [{ kind: 'rule', text: 'Only you, Accounts and the admin have this tab. Members of your team do not.' }] },
      { title: 'Choose the kind', icon: 'decide', link: PAY, do: ['Pick **Paid by the company**, **Received from customers** or **Refunds to customers**.'] },
      { title: 'Filter and read', icon: 'search', link: PAY, do: ['Filter by status and open any one to see its files.'], notes: [{ kind: 'stop', text: 'You can only look. You cannot approve, hold or change another team’s payment. Salaries are hidden.' }] },
    ],
  },
];
