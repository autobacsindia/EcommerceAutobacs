// COPY of Front-end/web/src/lib/workflows/operations.ts. Change that file, then copy it here; tests/workflows.test.ts fails when they differ.
/** Operations' guides ("Pay a courier partner" is in procurement.ts: both teams do it). Checked on 2026-12-27 against teamWorkflowService, returnService, parcel services. */
import type { Audience, Workflow } from './types';

const ALL: Audience[] = [{ team: 'operations' }];
const DELIVERY = 'Deliveries';
const RETURNS = 'Returns';
const SITE = 'Website and payments';

const DEL = { href: '/team/deliveries', label: 'Deliveries' };
const ORD = { href: '/team/orders', label: 'Order processing' };
const DONE = { href: '/team/orders/delivered', label: 'Delivered' };
const RET = { href: '/team/returns', label: 'Returns' };
const INS = { href: '/team/installers', label: 'Installers' };
const PAY = { href: '/team/payments', label: 'Payments' };

export const OPERATIONS_WORKFLOWS: Workflow[] = [
  {
    id: 'deliver-a-parcel', title: 'Follow a parcel until it is delivered', group: DELIVERY, icon: 'truck', for: ALL, page: '/team/deliveries',
    summary: 'From the day it ships to the customer’s door.',
    keywords: 'tracking courier status delivered update shipment',
    steps: [
      { title: 'Procurement ships it', icon: 'send', by: 'Procurement', do: ['They upload the proof. The parcel appears in your list.'] },
      { title: 'Open Deliveries', icon: 'list', link: DEL, do: ['Open **Deliveries** every morning. Overdue parcels first.'] },
      { title: 'Set the expected date', icon: 'calendar', link: DEL, do: ['Press **Set expected delivery**, pick the day and press **Save date**.'], notes: [{ kind: 'time', text: 'No date 2 days after shipping? The team is reminded every day.' }] },
      { title: 'Update each step', icon: 'edit', link: DEL, do: ['Check the courier’s website with the tracking number.', 'Choose the new step and press **Save update**.'], notes: [{ kind: 'rule', text: 'Nothing updates by itself. The customer sees only what you save here.' }, { kind: 'rule', text: 'The customer gets a message for “out for delivery” and “delivery failed”.' }] },
      { title: 'Mark it delivered', icon: 'check', link: DEL, do: ['When the courier shows it as delivered, press **Mark delivered**. The customer gets an email.'] },
      { title: 'Pressed by mistake?', icon: 'return', link: DONE, do: ['Open **Delivered**, open the order and press **Undo delivered**.'], notes: [{ kind: 'stop', text: 'Not possible if a return has started on it.' }] },
    ],
  },
  {
    id: 'handle-a-late-parcel', title: 'Handle a late parcel', group: DELIVERY, icon: 'warn', for: ALL, page: '/team/deliveries',
    summary: 'The date passed and it has not arrived.',
    keywords: 'overdue delay reason courier customer unreachable',
    steps: [
      { title: 'Find it', icon: 'flame', link: DEL, do: ['Open **Deliveries** and look for overdue parcels.'] },
      { title: 'Call the courier', icon: 'phone', link: DEL, do: ['Ask where it is and when it will really arrive.'] },
      { title: 'Save the reason', icon: 'edit', link: DEL, do: ['Press **Add reason**, choose one and press **Save reason**.'], screen: { title: 'Why is it late?', items: ['Supplier delay', '*Courier delay', 'Customer unreachable', 'Address issue', 'Other'] }, notes: [{ kind: 'rule', text: 'The customer never sees this reason.' }] },
      { title: 'Give the new date', icon: 'calendar', link: DEL, do: ['Press **Change date** and pick the new day.'], notes: [{ kind: 'rule', text: 'The customer gets a “running late” message by itself, about 2 minutes later. Correct a wrong date quickly.' }] },
      { title: 'Wrong tracking number?', icon: 'chat', link: { href: '/team/chat', label: 'Team chat' }, do: ['Ask Procurement in Team chat to correct it.'], notes: [{ kind: 'stop', text: 'Operations cannot change the courier or the tracking number.' }] },
    ],
  },
  {
    id: 'watch-orders', title: 'See where every order is', group: DELIVERY, icon: 'eye', for: ALL, page: '/team/orders',
    summary: 'All paid orders, with the step each one is at.',
    keywords: 'order processing list download export split parcels',
    steps: [
      { title: 'Open Order processing', icon: 'list', link: ORD, do: ['You see every paid order, who sold it and its step.', 'An order marked **Pay later · not paid** was allowed to ship first. Accounts follows the money.'] },
      { title: 'Open one', icon: 'cart', link: ORD, do: ['An order can have several parcels. Each one has its own date and steps.'] },
      { title: 'Ask the right team', icon: 'chat', link: { href: '/team/chat', label: 'Team chat' }, do: ['Stock or supplier: Procurement. Payment: Accounts. The customer’s wish: GTM.'], notes: [{ kind: 'stop', text: 'You can only look at stock and supplier details here.' }] },
      { title: 'See finished orders', icon: 'check', link: DONE, do: ['Open **Delivered** for orders where every parcel arrived.'] },
    ],
  },
  {
    id: 'open-a-return', title: 'Raise a return for a customer', group: RETURNS, icon: 'plus', for: ALL, page: '/team/orders',
    summary: 'The customer called about a delivered item.',
    keywords: 'return damaged wrong item video photo new',
    steps: [
      { title: 'Ask for the proof', icon: 'video', link: DONE, do: ['Ask for the unboxing video and at least one photo.'], notes: [{ kind: 'time', text: 'Our fault: within 7 days of delivery. The customer’s own reason: within 4 days, unused and in its box.' }] },
      { title: 'Open the order', icon: 'cart', link: DONE, do: ['Find it in **Delivered** and press **Raise return**.'] },
      { title: 'Fill it', icon: 'edit', link: DONE, do: ['Tick the products, choose why it is coming back, describe the problem and add the files.'] },
      { title: 'It waits for the check', icon: 'inbox', link: RET, do: ['It goes to **To check**, and the customer gets an email. Next: “Check, pick up and inspect a return”.'] },
    ],
  },
  {
    id: 'process-a-return', title: 'Check, pick up and inspect a return', group: RETURNS, icon: 'return', for: ALL, page: '/team/returns',
    summary: 'The full return, from the request to the refund.',
    keywords: 'approve reject return pickup inspection refund warehouse',
    steps: [
      { title: 'Open To check', icon: 'inbox', link: RET, do: ['Open **Returns** and press **To check**.'], notes: [{ kind: 'time', text: 'Answer within 1 office day.' }] },
      { title: 'Look at the proof', icon: 'video', link: RET, do: ['Watch the video and look at the photos.', 'For each item choose **Our fault** or **Customer’s reason**.'], notes: [{ kind: 'approval', text: 'Damage by our own installer can be approved only by the admin.' }] },
      { title: 'Approve or reject', icon: 'decide', link: RET, do: ['Choose where the item goes, then approve. Or reject it with a reason, which the customer sees.'], choices: [{ when: 'It comes to our warehouse', then: 'You arrange the pickup. Go on to the next step.' }, { when: 'It goes straight to the supplier', then: 'Procurement arranges the pickup and the supplier’s check. You confirm at the end.' }] },
      { title: 'Arrange the pickup', icon: 'truck', link: RET, do: ['Press **Pickups**, type the courier and tracking, and press **Save pickup**.', 'When it is here, press **Received at our warehouse**.'], notes: [{ kind: 'time', text: 'Book within 1 office day.' }, { kind: 'rule', text: 'After two failed pickups the return is cancelled by itself.' }] },
      { title: 'Inspect it', icon: 'search', link: RET, do: ['Press **To inspect**. Choose passed or failed, write what you found, and add a photo.', 'Press **Save inspection**.'], choices: [{ when: 'Passed', then: 'Say what happens to the item: resell, open-box, back to the supplier, or scrap. The refund goes to Accounts.' }, { when: 'Failed', then: 'The return is rejected and the customer is told. The item goes back at their cost, or is held for 30 days.' }], notes: [{ kind: 'tip', text: 'For an item held 30 days, make yourself a task. Nobody is reminded.' }] },
      { title: 'Accounts refunds', icon: 'refund', by: 'Accounts', do: ['They send the money to the customer.'], notes: [{ kind: 'stop', text: 'Operations cannot send a refund.' }] },
    ],
  },
  {
    id: 'add-an-installer', title: 'Add an installer to the website', group: SITE, icon: 'map', for: ALL, page: '/team/installers',
    summary: 'Workshops that customers see on our map.',
    keywords: 'installer map pin workshop google maps hide',
    steps: [
      { title: 'Press Add installer', icon: 'plus', link: INS, do: ['Open **Installers** and press **Add installer**.'] },
      { title: 'Find the place', icon: 'map', link: INS, do: ['Paste the Google Maps link or the address and press **Find**. Check that the pin is on the right building.'], notes: [{ kind: 'rule', text: 'You cannot save without a pin.' }] },
      { title: 'Fill the details', icon: 'edit', link: INS, do: ['Type the business name. Add the phone, hours and photos too.'] },
      { title: 'Save', icon: 'globe', link: INS, do: ['It shows on the website and in the app at once.', 'To hide one later, untick **Show on website and app**.'], notes: [{ kind: 'stop', text: 'Only the admin can delete an installer.' }] },
    ],
  },
  {
    id: 'custom-payment', title: 'Ask for a custom payment', group: SITE, icon: 'wallet', for: ALL, page: '/team/payments',
    summary: 'Pay a person or shop that is not a supplier or a courier.',
    keywords: 'custom payment fuel food travel local worker',
    steps: [
      { title: 'Open Payments', icon: 'wallet', link: PAY, do: ['Open **Payments** and press **Custom payment**.'] },
      { title: 'Say who and why', icon: 'edit', link: PAY, do: ['Fill who gets the money, how much, and for what. Attach the bill.'] },
      { title: 'Accounts approves', icon: 'approve', by: 'Accounts', do: ['They approve, hold or decline it.'] },
      { title: 'The admin pays', icon: 'bank', by: 'Admin', do: ['You see the proof on the same request.'] },
    ],
  },
];
