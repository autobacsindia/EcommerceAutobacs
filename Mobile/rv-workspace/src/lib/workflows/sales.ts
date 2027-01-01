// COPY of Front-end/web/src/lib/workflows/sales.ts. Change that file, then copy it here; tests/workflows.test.ts fails when they differ.
/**
 * GTM's guides. Rules checked against the code on 2026-12-27; the service that holds each
 * one is named beside it. Writing rules: types.ts.
 */
import { PANEL_RULES as R } from '../panelRules';
import type { Audience, Workflow } from './types';

const GTM: Audience[] = [{ team: 'sales' }];
const SELLERS: Audience[] = [{ team: 'sales', only: 'seller' }];
const HEAD: Audience[] = [{ team: 'sales', only: 'head' }];

const LEADS = 'Leads';
const SELLING = 'Selling';
const AFTER = 'After the sale';
const REWARDS = 'Rewards';
const RUN = 'Running the team';

const INBOX = { href: '/team/sales-inbox', label: 'Sales inbox' };
const FOLLOW_UPS = { href: '/team/follow-ups', label: 'Follow-ups' };
const WEB_LEADS = { href: '/team/leads', label: 'Website leads' };
const META = { href: '/team/meta-leads', label: 'Meta leads' };
const NEW_QUOTE = { href: '/team/sales/new', label: 'New quotation' };
const QUOTES = { href: '/team/sales/quotations', label: 'Quotations' };
const ORDERS = { href: '/team/sales', label: 'My orders' };
const TRANSFERS = { href: '/team/bank-transfers', label: 'Bank transfers' };

// services/salesActivityService.js
const NO_RESPONSE = '“No response” counts in your daily target only if you pressed Call, or sent a message to that customer from the panel, on the same day.';

export const SALES_WORKFLOWS: Workflow[] = [
  {
    id: 'follow-up-a-lead', title: 'Follow up a lead', group: LEADS, icon: 'inbox', for: GTM, page: '/team/sales-inbox',
    summary: 'From opening your inbox to finishing the follow-up.',
    keywords: 'sales inbox customer contact call status next date enquiry',
    steps: [
      {
        title: 'Open the Sales inbox', icon: 'inbox', link: INBOX,
        do: ['Open **Sales inbox**. It holds every customer: WhatsApp, Meta ads, Website and Calls.', 'Choose **My leads** to see yours, or **Everyone** to see the whole team’s.'],
        screen: { title: 'Sales inbox', items: ['*My leads', 'Everyone', 'All', 'WhatsApp', 'Meta ads', 'Calls', 'Website'] },
        notes: [{ kind: 'tip', text: 'Start with the ones marked **Late** or **Needs reply**.' }],
      },
      {
        title: 'Select a lead', icon: 'hand', link: INBOX,
        do: ['Press a customer in the list. Their details open.', 'Pick one marked **New** if you want a fresh lead.'],
      },
      {
        title: 'Review the details', icon: 'eye', link: INBOX,
        do: ['Read what they asked for, their car, and earlier notes.', 'Check if someone already follows them. If yes, leave it to that person.'],
        notes: [{ kind: 'rule', text: 'The phone number shows only to the person who took the lead, the GTM head and the admin.' }],
      },
      {
        title: 'Take ownership', icon: 'user', link: INBOX,
        do: ['Press **Take lead**. The lead is now yours and the phone number shows.'],
        screen: { title: 'A new lead', items: ['Name and car', '*Take lead'] },
        notes: [
          { kind: 'rule', text: 'Leads are not given to you automatically. You pick your own. The first person to press gets it.' },
          { kind: 'tip', text: 'Each lead you take adds 1 to your new leads for the day.' },
          { kind: 'tip', text: 'You find this button on Website and Meta ads leads. For WhatsApp, answer in the chat.' },
        ],
      },
      {
        title: 'Contact the customer', icon: 'phone', link: INBOX,
        do: ['Press the phone number to call, or send a WhatsApp message from the panel.', 'Ask what they need, and for which car, model and year.'],
        notes: [
          { kind: 'rule', text: NO_RESPONSE },
          { kind: 'tip', text: 'Always call from the panel. A call from your own phone book is not recorded, so it may not count.' },
        ],
      },
      {
        title: 'Update the follow-up', icon: 'edit', link: INBOX,
        do: ['Press **Update follow-up**.', 'Under **How did the follow-up go?** pick one result.', 'Add a short note, so anyone can understand the story later.'],
        screen: { title: 'How did the follow-up go?', items: ['*Responded', 'WhatsApp', 'Converted', 'No response', 'Not interested', 'Others'] },
        choices: [
          { when: 'They want to buy', then: 'Pick **Converted**, then make a quotation. On a website lead the sale counts as won only when the order is paid.' },
          { when: 'They are still thinking', then: 'Pick **Responded** and set the next date.' },
          { when: 'They did not answer', then: 'Pick **No response** and set the next date.' },
          { when: 'They do not want it', then: 'Pick **Not interested** and write why. The lead closes and moves to **Resolved**.' },
        ],
        notes: [{ kind: 'rule', text: '**Others** needs a note.' }],
      },
      {
        title: 'Set the next follow-up', icon: 'calendar', link: INBOX,
        do: ['Under **Next follow-up by** pick a quick choice or your own date and time.', 'Choose the time the customer asked for, if they gave one.'],
        screen: { title: 'Next follow-up by', items: ['In 1 hour', '*Tomorrow 11 am', 'In 3 days', 'In 7 days', 'In 15 days'] },
        notes: [{ kind: 'time', text: 'At most 60 days ahead. A time outside office hours moves into office hours.' }],
      },
      {
        title: 'Finish and save', icon: 'check', link: FOLLOW_UPS,
        do: ['Press **Save follow-up**.', 'Open **Follow-ups** and look at your ring. It should go up by 1.', 'On the date you picked, the customer comes back to your list. Start again from step 5.'],
        notes: [{ kind: 'rule', text: 'One customer counts once a day for you, even if you contact them three times.' }],
      },
    ],
  },
  {
    id: 'take-a-new-lead', title: 'Take a new lead', group: LEADS, icon: 'hand', for: GTM, page: '/team/leads',
    summary: 'Find a free lead and make it yours.',
    keywords: 'claim pick free unclaimed new enquiry own',
    steps: [
      {
        title: 'Look for free leads', icon: 'search', link: WEB_LEADS,
        do: ['Open **Website leads** and press the **Free** tab.', 'For leads from Facebook and Instagram ads, open **Meta leads** and press **Unclaimed**.'],
        screen: { title: 'Website leads', items: ['All', '*Free', 'Mine'] },
        notes: [{ kind: 'time', text: 'A new website lead should be taken within 2 office hours. After that it turns hot in Hot soup.' }],
      },
      { title: 'Read it first', icon: 'eye', link: WEB_LEADS, do: ['Read what the customer asked for and when.', 'The newest lead is the most likely to buy.'] },
      {
        title: 'Press Take lead', icon: 'user', link: WEB_LEADS,
        do: ['Press **Take lead**. The phone number shows and everyone sees that it is yours.'],
        choices: [
          { when: 'Someone pressed first', then: 'Their name shows on the lead. Pick another one.' },
          { when: 'It is yours', then: 'Contact the customer now.' },
        ],
        notes: [{ kind: 'rule', text: 'Only leads you take yourself count as new leads. A lead the head moves to you does not count.' }],
      },
      {
        title: 'Contact them quickly', icon: 'phone', link: WEB_LEADS,
        do: ['Call or message from the panel, then save the result with **Update follow-up**.'],
        notes: [{ kind: 'time', text: 'For a Meta lead, your first follow-up is due within 60 office minutes of taking it.' }],
      },
      {
        title: 'Cannot handle it?', icon: 'move', link: WEB_LEADS,
        do: ['Press **Stop following up**. The lead becomes free, so someone else can take it.'],
        notes: [
          { kind: 'approval', text: 'Only the GTM head or the admin can move a lead straight to another person.' },
          { kind: 'rule', text: 'Customer support can take a lead but cannot make a quotation. When the customer wants to buy, ask the GTM head to move the lead to a seller.' },
        ],
      },
    ],
  },
  {
    id: 'resolve-a-lead', title: 'Close a lead for good', group: LEADS, icon: 'check', for: GTM, page: '/team/leads',
    summary: 'When nobody needs to contact this customer again, resolve it.',
    keywords: 'resolve resolved close finish done wrong number duplicate spam reopen open again lost',
    steps: [
      {
        title: 'Check that you are done', icon: 'eye', link: WEB_LEADS,
        do: ['Open the lead or the chat and read its history.'],
        choices: [
          { when: 'They may still buy later', then: 'Do not resolve it. Set the next follow-up instead.' },
          { when: 'Wrong number, duplicate, bought elsewhere or not interested', then: 'Resolve it.' },
        ],
      },
      {
        title: 'Press Resolve', icon: 'check', link: WEB_LEADS,
        do: ['Press **Resolve** and pick the reason. Add a note if it helps.', 'Press **Resolve lead**. On a WhatsApp or Instagram chat it says **Resolve chat**.'],
        screen: { title: 'Why are you resolving this lead?', items: ['*Not interested', 'Wrong number', 'Bought elsewhere', 'Duplicate', 'Other'] },
        notes: [
          { kind: 'rule', text: '**Other** needs a note. Only the person following up, the GTM head or the admin can resolve.' },
          { kind: 'tip', text: 'Only this one closes. Another lead, a chat or a quotation of the same customer stays open.' },
        ],
      },
      {
        title: 'Find it again', icon: 'inbox', link: WEB_LEADS,
        do: ['Press the **Resolved** tab. You see who closed it, when and why, with its full history.', 'Press **Open again** if the customer comes back.'],
        notes: [{ kind: 'rule', text: 'Nothing is deleted from a lead. A resolved chat opens again by itself when the customer writes.' }],
      },
    ],
  },
  {
    id: 'reach-daily-target', title: 'Reach your daily target', group: LEADS, icon: 'target', for: GTM, page: '/team/follow-ups',
    summary: 'What counts, what does not, and how to fill both rings.',
    keywords: 'sales target ring streak badge count follow-ups new leads why not counted',
    steps: [
      {
        title: 'See today’s target', icon: 'target', link: FOLLOW_UPS, live: 'targets',
        do: ['Open **Follow-ups**. The card at the top has two rings: **Follow-ups** and **New leads**.', 'Press **What counts?** to read the rule at any time.'],
        notes: [{ kind: 'rule', text: 'The admin sets the target. The numbers here are the live ones.' }],
      },
      {
        title: 'Fill the New leads ring', icon: 'hand', link: WEB_LEADS,
        do: ['Press **Take lead** on a website lead or a Meta lead. Each one adds 1.'],
        notes: [{ kind: 'rule', text: 'These do not count as new leads: a lead the head gave you, and a WhatsApp chat.' }],
      },
      {
        title: 'Fill the Follow-ups ring', icon: 'edit', link: FOLLOW_UPS,
        do: ['Contact a customer and save a result. It adds 1.', 'A WhatsApp message sent from the panel adds 1 by itself.'],
        choices: [
          { when: 'Responded, WhatsApp, Converted, Not interested or Others', then: 'Counts as soon as you save it.' },
          { when: 'No response', then: 'Counts only if you pressed Call, or sent that customer a message from the panel, earlier the same day.' },
        ],
      },
      {
        title: 'Know what does not count', icon: 'warn', link: FOLLOW_UPS,
        do: ['Opening a lead without contacting anyone.', 'Only changing the date.', 'Making a quotation.', 'Resolving a lead or a chat.', 'A reply typed in the Waplify app instead of this panel.', 'The same customer again on the same day.'],
        notes: [{ kind: 'tip', text: 'Example: you call Ravi at 11, 2 and 5. That is 1 follow-up. Call three different customers and it is 3.' }],
      },
      {
        title: 'Keep your streak', icon: 'flame', link: FOLLOW_UPS,
        do: ['Reach the target every workday and your streak grows.', 'Sundays and holidays are skipped, so they do not break it.'],
        notes: [{ kind: 'rule', text: 'Badges are for recognition only. They do not give Roav Points.' }],
      },
    ],
  },
  {
    id: 'work-a-meta-lead', title: 'Work a Meta lead on time', group: LEADS, icon: 'megaphone', for: GTM, page: '/team/meta-leads',
    summary: 'Leads from Facebook and Instagram ads have stricter times.',
    keywords: 'facebook instagram ads sheet late reason move follow-up explanation',
    steps: [
      { title: 'Take it', icon: 'hand', link: META, do: ['Open **Meta leads**, press **Unclaimed**, then **Take lead**.'], notes: [{ kind: 'time', text: 'The first follow-up is due in 60 office minutes.' }] },
      { title: 'Contact and save', icon: 'phone', link: META, do: ['Call or message the customer.', 'Press **Update follow-up** and pick a result.'], notes: [{ kind: 'rule', text: 'Every result needs a next date, except **Converted** and **Not interested**. **Not interested** also moves the lead to **Resolved**.' }] },
      {
        title: 'Need another time?', icon: 'calendar', link: META,
        do: ['Press **Move follow-up**, pick the new time and write why.'],
        notes: [{ kind: 'rule', text: 'Every move is counted and shown. Moving a date is not a follow-up, so it does not count in your target.' }],
      },
      {
        title: 'If you are late', icon: 'warn', link: META,
        do: ['Contact the customer now and save the result.', 'The panel asks **Why is it late?** Write the real reason. You cannot save without it.'],
        notes: [{ kind: 'time', text: `You are reminded 10 minutes before. ${R.overdueHeadHours} hours late, the GTM head is told. ${R.overdueAdminHours} hours late, the Marketing head is told.` }],
      },
      { title: 'Answer an explanation', icon: 'chat', link: META, do: ['The head may ask why a lead was late. It shows on the lead.', 'Write a short, honest answer. Only you can answer it.'] },
    ],
  },
  {
    id: 'convert-a-lead', title: 'Turn a lead into a paid order', group: LEADS, icon: 'rocket', for: SELLERS, page: '/team/sales-inbox',
    summary: 'The whole road, from interest to a paid order.',
    keywords: 'conversion convert won sale close lead',
    steps: [
      { title: 'Know what they need', icon: 'chat', link: INBOX, do: ['Ask the car, model, year and city.', 'Agree on the product and tell them when it can arrive.'] },
      { title: 'Make a quote', icon: 'file', link: INBOX, do: ['On the lead, press **Make a quote**. The customer’s details are filled in for you.', 'Add the products and press **Create quotation**.'], notes: [{ kind: 'rule', text: 'Only the person who took the lead, or the GTM head, can quote it.' }] },
      { title: 'Share it and follow up', icon: 'send', link: QUOTES, do: ['Send the quotation on WhatsApp.', 'Set the next follow-up on the lead.'], notes: [{ kind: 'time', text: `A quotation is valid for ${R.quotationValidDays} days.` }] },
      { title: 'The customer says yes', icon: 'check', link: QUOTES, do: ['Open the quotation and press **Client accepted — create order**.'], notes: [{ kind: 'rule', text: 'The sale is credited to the person who made the quotation.' }] },
      { title: 'Take the payment', icon: 'wallet', link: ORDERS, do: ['Send a Razorpay link, or share our bank details or QR.'] },
      { title: 'Payment is confirmed', icon: 'shield', by: 'Razorpay or Accounts', do: ['A Razorpay payment is confirmed by itself.', 'A bank transfer is confirmed by Accounts, after they find the money in the bank.'], notes: [{ kind: 'stop', text: 'Nobody in GTM can mark an order as paid.' }] },
      {
        title: 'The lead is won', icon: 'trophy', link: ORDERS,
        do: ['The website lead turns to Won by itself when the order is paid.', 'The order goes to Procurement. You do not need to send it.'],
        notes: [{ kind: 'rule', text: 'A Meta lead is different: it closes as soon as you pick **Converted**, before any payment.' }],
      },
    ],
  },
  {
    id: 'whatsapp-chats', title: 'Answer a WhatsApp chat', group: LEADS, icon: 'chat', for: GTM, page: '/team/whatsapp-chats',
    summary: 'Take over from the AI assistant, reply, and give the chat back.',
    keywords: 'rexa ai assistant bot message reply template customer communication translate',
    steps: [
      { title: 'Find who is waiting', icon: 'inbox', link: { href: '/team/whatsapp-chats', label: 'WhatsApp chats' }, do: ['Open **WhatsApp chats** and press **Waiting for a reply**.'], screen: { title: 'WhatsApp chats', items: ['All chats', 'My chats', '*Waiting for a reply'] } },
      {
        title: 'Read before you reply', icon: 'eye', link: { href: '/team/whatsapp-chats', label: 'WhatsApp chats' },
        do: ['Read what the customer and the AI already said, so you do not ask again.', 'See who owns the chat.'],
        choices: [{ when: 'Nobody owns it', then: 'Your reply makes it yours.' }, { when: 'Another person owns it', then: 'Leave it to them. Only they, the head or the admin can reply.' }],
      },
      { title: 'Pause the AI', icon: 'pause', link: { href: '/team/whatsapp-chats', label: 'WhatsApp chats' }, do: ['Press **I’ll handle this (pause AI)**, so you and the AI do not both answer.'] },
      {
        title: 'Send your reply', icon: 'send', link: { href: '/team/whatsapp-chats', label: 'WhatsApp chats' },
        do: ['Type your message and press **Send on WhatsApp**.', 'You can also send a photo or use **Translate**.'],
        notes: [
          { kind: 'time', text: `If the customer’s last message is more than ${R.whatsappFreeReplyHours} hours old, you can only send a ready template. This is WhatsApp’s rule.` },
          { kind: 'rule', text: 'If a customer sent STOP, no message can go until they send START.' },
          { kind: 'tip', text: 'A message sent here counts as a follow-up. The same message sent from the Waplify app does not.' },
        ],
      },
      { title: 'Give the chat back', icon: 'repeat', link: { href: '/team/whatsapp-chats', label: 'WhatsApp chats' }, do: ['When you are finished, give the chat back to the AI, so the customer still gets an answer when you are away.'] },
    ],
  },
  {
    id: 'instagram-chats', title: 'Answer an Instagram customer', group: LEADS, icon: 'chat', for: GTM, page: '/team/sales-inbox',
    summary: 'Reply from the panel while Instagram still allows it.',
    keywords: 'instagram dm direct message comment reply lead 24 hours',
    steps: [
      { title: 'Open their chat', icon: 'inbox', link: WEB_LEADS, do: ['Open the lead and press **Open Instagram chat**.', 'Or open **Sales inbox** and choose Instagram.'], notes: [{ kind: 'tip', text: 'You also get an alert when an Instagram customer is waiting for a person.' }] },
      { title: 'Check the time left', icon: 'clock', link: WEB_LEADS, do: ['The lead shows how long you can still reply.'], notes: [{ kind: 'time', text: `You can reply for ${R.whatsappFreeReplyHours} hours after the customer’s last message. This is Instagram’s rule.` }] },
      { title: 'Send the reply', icon: 'send', link: INBOX, do: ['Type your message and press **Send on Instagram**.'], notes: [{ kind: 'rule', text: 'Nobody owns the chat? Your reply makes it yours. If another person owns it, leave it to them.' }] },
      { title: 'Too late to reply here?', icon: 'warn', link: INBOX, do: ['Press the link with the customer’s name to open their Instagram page, and reply in the Instagram app.', 'When they write again, you can reply from the panel again.'] },
    ],
  },
  {
    id: 'call-back', title: 'Call back a missed call', group: LEADS, icon: 'phone', for: GTM, page: '/team/calls',
    summary: 'Every missed call is a customer who wanted us.',
    keywords: 'calls phone missed exotel recording',
    steps: [
      { title: 'Open the list', icon: 'list', link: { href: '/team/calls', label: 'Calls' }, do: ['Open **Calls** and stay on **To call back**.'], notes: [{ kind: 'rule', text: 'You see your own missed calls and those that belong to nobody. The head sees all.' }] },
      { title: 'Call the customer', icon: 'phone', link: { href: '/team/calls', label: 'Calls' }, do: ['Say sorry for missing the call and ask how you can help.'] },
      { title: 'Save the result', icon: 'edit', link: { href: '/team/calls', label: 'Calls' }, do: ['Press **Open lead** and save how it went. Do this before the next step.'], notes: [{ kind: 'rule', text: 'Your target goes up only when you save a result on the lead.' }] },
      { title: 'Mark it done', icon: 'check', link: { href: '/team/calls', label: 'Calls' }, do: ['Go back to **Calls** and press **Called back**. It leaves the list, so nobody calls twice.'] },
    ],
  },
  {
    id: 'rescue-website-payment', title: 'Rescue a failed website payment', group: LEADS, icon: 'refund', for: SELLERS, page: '/team/follow-ups',
    summary: 'The customer tried to buy on the website but did not pay.',
    keywords: 'abandoned cart checkout failed unpaid link razorpay',
    steps: [
      { title: 'Open Rescue', icon: 'search', link: FOLLOW_UPS, do: ['Open **Follow-ups**, press **Website**, then **Rescue: didn’t pay**.', 'The biggest unpaid orders of the last 30 days are first.'] },
      { title: 'Call them first', icon: 'phone', link: FOLLOW_UPS, do: ['Ask what went wrong. Often the bank app failed or the payment page closed.'] },
      { title: 'Send a fresh link', icon: 'send', link: FOLLOW_UPS, do: ['Press **Send WhatsApp link**, check today’s price, then send it.'], notes: [{ kind: 'rule', text: 'It is a new order at today’s price. No delivery fee is added, and an old coupon is not kept.' }, { kind: 'time', text: `One customer can get one link every ${R.rescueGapDays} days.` }] },
      { title: 'The customer pays', icon: 'wallet', by: 'The customer', do: ['When they pay, the order goes to Procurement and the sale is credited to you.'] },
    ],
  },
  {
    id: 'sales-calendar', title: 'Plan your day on the Sales calendar', group: LEADS, icon: 'calendar', for: GTM, page: '/team/calendar',
    summary: 'See follow-ups, meetings and dues by date, and add your own.',
    keywords: 'schedule meeting event reminder plan',
    steps: [
      { title: 'Look at today', icon: 'calendar', link: { href: '/team/calendar', label: 'Sales calendar' }, do: ['Open **Sales calendar**. Follow-ups, payment dues, meetings and tasks show on their dates.'] },
      { title: 'Add an event', icon: 'plus', link: { href: '/team/calendar', label: 'Sales calendar' }, do: ['Press a day and add a follow-up, meeting or note.', 'Pick a reminder. The usual one is 10 minutes before.'], notes: [{ kind: 'rule', text: 'You add events for yourself. The GTM head can add them for anyone, or for the whole sales team.' }] },
      { title: 'Do it, then record it', icon: 'edit', link: { href: '/team/calendar', label: 'Sales calendar' }, do: ['For a lead follow-up, press **How did it go?** and save the result.', 'For anything else, mark it done.'] },
    ],
  },
  {
    id: 'answer-product-questions', title: 'Answer a product question', group: LEADS, icon: 'chat', for: GTM, page: '/team/questions',
    summary: 'Questions customers ask on a product page.',
    keywords: 'q&a website question publish',
    steps: [
      { title: 'Open Waiting', icon: 'inbox', link: { href: '/team/questions', label: 'Product questions' }, do: ['Open **Product questions**. New ones are under **Waiting**.'] },
      { title: 'Check the facts', icon: 'search', link: { href: '/team/questions', label: 'Product questions' }, do: ['Open the product and check the fitment and details.', 'Not sure? Ask Procurement in Team chat first.'] },
      { title: 'Publish the answer', icon: 'globe', link: { href: '/team/questions', label: 'Product questions' }, do: ['Type a short answer and press **Publish answer**.', 'If the question is rude or spam, reject it. It never shows.'], notes: [{ kind: 'rule', text: 'The answer shows on the website at once, to every customer. Nobody checks it before.' }] },
    ],
  },
  {
    id: 'qr-coupon-people', title: 'Follow up people who took a coupon', group: LEADS, icon: 'qr', for: GTM, page: '/team/sales/qr-coupons',
    summary: 'Call people who took a coupon and did not buy, and find out why.',
    keywords: 'qr coupon scan gift code',
    steps: [
      { title: 'See who did not buy', icon: 'users', link: { href: '/team/sales/qr-coupons', label: 'QR coupons' }, do: ['Open **QR coupons**. It starts on the people who did not buy and have nobody following up.', 'You made the coupon yourself? The same button is in **Gift coupons**.'], notes: [{ kind: 'stop', text: 'Marketing and the admin create, pause and stop QR coupons.' }] },
      { title: 'Pick a customer', icon: 'hand', link: { href: '/team/sales/qr-coupons', label: 'QR coupons' }, do: ['Press **Follow up**. The customer is now yours, in **Website leads** under **Mine**.', 'If someone else has them already, you see the name.'] },
      { title: 'Help them buy', icon: 'phone', link: WEB_LEADS, do: ['Call them. Ask what stopped them and help them choose.', 'Tell them to sign in on the website with the same email they gave, and use the code at checkout.'], notes: [{ kind: 'stop', text: 'Never tell a customer the coupon percentages. Say that the gift shows at checkout.' }, { kind: 'rule', text: 'The coupon works on orders of ₹25,000 or more, once per person.' }] },
      { title: 'Write what happened', icon: 'edit', link: WEB_LEADS, do: ['Press **Update follow-up**. Pick how it went, why they did not buy, and when to try again.', 'When they pay, the follow-up closes by itself.'] },
    ],
  },

  {
    id: 'make-a-quotation', title: 'Make a quotation', group: SELLING, icon: 'file', for: SELLERS, page: '/team/sales/new',
    summary: 'From the customer’s need to a quotation on their WhatsApp.',
    keywords: 'quote estimate price pdf b2b b2c discount',
    steps: [
      { title: 'Start', icon: 'plus', link: NEW_QUOTE, do: ['Open **New quotation**. If you have a lead, press **Make a quote** on it instead, so the lead and the quotation stay together.'] },
      { title: 'Choose the customer type', icon: 'user', link: NEW_QUOTE, do: ['Pick **B2C** for a person, or **B2B** for a business.'], notes: [{ kind: 'rule', text: 'B2B needs the company name and GSTIN. Accounts checks the type later.' }] },
      { title: 'Fill the customer details', icon: 'edit', link: NEW_QUOTE, do: ['Name, mobile number and address are needed.', 'Email and a second number are optional.'] },
      { title: 'Add the products', icon: 'cart', link: NEW_QUOTE, do: ['Search and add each product, and set the quantity.', 'Not on the website? Add it as a custom item.'], notes: [{ kind: 'stop', text: 'You cannot quote a product that is out of stock, or go above the website price.' }] },
      {
        title: 'Set the price', icon: 'tag', link: NEW_QUOTE,
        do: ['Leave the website price, or type a lower offer price.', 'For B2C you can also give a % off the total, with a reason.'],
        choices: [{ when: `${R.approvalAbovePercent}% off or less`, then: 'You can share it straight away.' }, { when: `More than ${R.approvalAbovePercent}% off, on one item or on the total`, then: 'It needs approval first. See “Get a big discount approved”.' }],
        notes: [{ kind: 'tip', text: 'A bigger discount also means fewer Roav Points for you.' }],
      },
      { title: 'Create it', icon: 'check', link: NEW_QUOTE, do: ['Check everything and press **Create quotation**.'], notes: [{ kind: 'time', text: `It is valid for ${R.quotationValidDays} days.` }] },
      { title: 'Share it', icon: 'send', link: QUOTES, do: ['Press **Share on WhatsApp**, or download the **Quotation PDF**.', 'Then set your next follow-up.'] },
    ],
  },
  {
    id: 'get-discount-approved', title: 'Get a big discount approved', group: SELLING, icon: 'approve', for: SELLERS, page: '/team/sales/quotations',
    summary: `Any discount above ${R.approvalAbovePercent}% needs a yes before the customer sees it.`,
    keywords: 'approval discount percent request head',
    steps: [
      { title: 'Open the quotation', icon: 'file', link: QUOTES, do: ['It says **Needs approval**. The PDF and WhatsApp buttons are hidden until it is approved.'], notes: [{ kind: 'rule', text: `More than ${R.approvalAbovePercent}% on any one item, or on the total. Exactly ${R.approvalAbovePercent}% is fine.` }] },
      { title: 'Ask with a reason', icon: 'edit', link: QUOTES, do: ['Write why this customer needs it. Example: “Buying 4 sets, another shop offers the same price.”', 'Press **Request approval**.'] },
      { title: 'The head decides', icon: 'decide', by: 'GTM head or admin', do: ['They get an alert and approve or reject it.'], notes: [{ kind: 'time', text: 'They should answer within 2 office hours.' }, { kind: 'approval', text: 'The GTM head cannot approve their own quotation. The admin does that.' }] },
      {
        title: 'Act on the answer', icon: 'check', link: QUOTES, do: ['Open the quotation again.'],
        choices: [{ when: 'Approved', then: 'Share it with the customer.' }, { when: 'Rejected', then: 'Read the reason, lower the discount, or ask again with a better reason.' }],
        notes: [{ kind: 'rule', text: 'If you change a price or quantity after approval, you must ask again.' }],
      },
    ],
  },
  {
    id: 'follow-a-quotation', title: 'Chase, change or close a quotation', group: SELLING, icon: 'repeat', for: SELLERS, page: '/team/sales/quotations',
    summary: 'What to do after you sent the quotation.',
    keywords: 'quote hold edit cancel accept expired chase version create order',
    steps: [
      { title: 'See who to chase', icon: 'list', link: QUOTES, do: ['Open **Quotations**. **Quotes to chase** lists the ones where nothing happened.'], notes: [{ kind: 'time', text: `A quotation shows there after ${R.quoteChaseDays} days with no action.` }] },
      {
        title: 'Ask the customer', icon: 'phone', link: QUOTES, do: ['Call or message, then do what fits their answer.'],
        choices: [
          { when: 'Yes, I will buy', then: 'Press **Client accepted — create order**.' },
          { when: 'I need time', then: 'Press **Put on hold** and pick a date. It comes back to you on that day.' },
          { when: 'Please change something', then: 'Press **Edit** and save a new version. The days start again.' },
          { when: 'No', then: 'Press **Cancel quotation**.' },
        ],
      },
      { title: 'If it expired', icon: 'clock', link: QUOTES, do: ['Press **Edit** and save it again. Prices are checked again.'], notes: [{ kind: 'stop', text: 'An expired quotation cannot be accepted.' }] },
      { title: 'Changed after accepting?', icon: 'edit', link: QUOTES, do: ['Press **Edit quotation**. The unpaid order and its payment links are cancelled.', 'Share the new version and accept it again.'], notes: [{ kind: 'stop', text: 'Not possible once any money is received, or while a bank transfer waits for Accounts.' }] },
    ],
  },
  {
    id: 'carkart-requests', title: 'Answer a Carkart request', group: SELLING, icon: 'handshake', for: SELLERS, page: '/team/sales/quotations',
    summary: 'Bulk buyers ask for a price in the Partner app.',
    keywords: 'bulk b2b partner app wholesale quote',
    steps: [
      { title: 'Open the request', icon: 'inbox', link: QUOTES, do: ['Open **Quotations** and press **Carkart requests**. Every seller sees the free ones.'] },
      { title: 'Take it', icon: 'hand', link: QUOTES, do: ['Take the request. It is then yours to answer.'] },
      { title: 'Set the prices', icon: 'tag', link: QUOTES, do: ['Press **Edit** and give your price for each item. Then press **Share in their app**.', 'Changed something later? Share it again.'], notes: [{ kind: 'approval', text: `More than ${R.approvalAbovePercent}% off needs the GTM head or the admin, as always.` }] },
      { title: 'The buyer answers', icon: 'user', by: 'The buyer', do: ['They can accept in the app, or tell you and you accept it for them.'] },
      { title: 'Take the payment', icon: 'wallet', link: ORDERS, do: ['The order opens in your orders. Send a link or our bank details.'] },
    ],
  },
  {
    id: 'payment-first', title: 'Customer wants to pay right now', group: SELLING, icon: 'money', for: SELLERS, page: '/team/sales/pay-first',
    summary: 'Skip the quotation and go straight to the payment.',
    keywords: 'payment first advance quick order',
    steps: [
      { title: 'Open Payment first', icon: 'money', link: { href: '/team/sales/pay-first', label: 'Payment first' }, do: ['Fill in the customer and the products, the same as a quotation.'] },
      { title: 'Create the order', icon: 'check', link: { href: '/team/sales/pay-first', label: 'Payment first' }, do: ['Press **Create order & add payment details**. The order page opens.'], notes: [{ kind: 'approval', text: `More than ${R.approvalAbovePercent}% off is saved as a quotation instead, and waits for approval.` }] },
      { title: 'Share how to pay', icon: 'send', link: ORDERS, do: ['Send our bank details, the QR, or a Razorpay link.'] },
      { title: 'Record the payment', icon: 'receipt', link: ORDERS, do: ['For a bank transfer, attach the receipt on the order. A Razorpay payment is recorded by itself.'] },
    ],
  },
  {
    id: 'take-a-payment', title: 'Take a payment', group: SELLING, icon: 'wallet', for: SELLERS, page: '/team/sales',
    summary: 'Three ways to be paid, and what happens after each.',
    keywords: 'razorpay link bank upi gpay qr part payment order',
    steps: [
      { title: 'Open the order', icon: 'cart', link: ORDERS, do: ['Open the unpaid order from your list.'] },
      {
        title: 'Ask how they will pay', icon: 'decide', link: ORDERS, do: ['Under **How will the customer pay?** pick one.'],
        choices: [
          { when: 'By card, UPI or netbanking online', then: 'Pick **Razorpay payment link** and send it. It can be split into parts.' },
          { when: 'By bank transfer or our QR', then: 'Save our bank details and share the card on WhatsApp.' },
          { when: 'They already paid', then: 'Attach their receipt. See “Record a bank transfer”.' },
        ],
        notes: [{ kind: 'time', text: `A payment link works for ${R.paymentLinkHours} hours. Send a new one after that.` }],
      },
      { title: 'Payment is confirmed', icon: 'shield', by: 'Razorpay or Accounts', do: ['Razorpay confirms its own payments.', 'Accounts confirms bank transfers.'], notes: [{ kind: 'stop', text: 'A screenshot from the customer does not make an order paid.' }] },
      { title: 'Tell the customer', icon: 'chat', link: ORDERS, do: ['When the order shows as paid, thank the customer. Procurement starts on it.'], notes: [{ kind: 'stop', text: 'GTM does not send refunds. If a customer has paid a part and wants to stop, ask the admin.' }] },
    ],
  },
  {
    id: 'record-a-bank-transfer', title: 'Record a bank transfer', group: SELLING, icon: 'bank', for: SELLERS, page: '/team/bank-transfers',
    summary: 'The customer paid by bank, GPay or UPI and sent you the proof.',
    keywords: 'utr receipt neft upi gpay screenshot attach accounts confirm',
    steps: [
      { title: 'Open the order', icon: 'cart', link: ORDERS, do: ['Find the unpaid order and choose **Customer already paid — attach receipt**.'] },
      { title: 'Enter the payment', icon: 'edit', link: ORDERS, do: ['Type the UTR or UPI reference and the date.', 'Attach the receipt, as a photo or PDF.', 'Paid in more than one transfer? Add each one.'], notes: [{ kind: 'rule', text: 'The amounts must add up exactly to the order total. One UTR can be used only once.' }] },
      { title: 'Send it', icon: 'send', link: ORDERS, do: ['Press **Send to accounts**.'], notes: [{ kind: 'rule', text: 'Any payment link you sent earlier is cancelled, so the customer cannot pay twice.' }] },
      { title: 'Accounts checks the bank', icon: 'shield', by: 'Accounts', do: ['They look for the money in our bank and confirm or reject it.'], notes: [{ kind: 'time', text: 'They should answer within 4 office hours.' }] },
      {
        title: 'See the answer', icon: 'eye', link: TRANSFERS, do: ['Open **Bank transfers** to follow it.'],
        choices: [{ when: 'Confirmed', then: 'The order is paid and goes to Procurement.' }, { when: 'Rejected', then: 'Read the reason, ask the customer, and record it again.' }],
        notes: [{ kind: 'rule', text: 'You can correct or withdraw it only while it is waiting.' }],
      },
    ],
  },
  {
    id: 'gift-coupon', title: 'Make a gift coupon for one customer', group: SELLING, icon: 'coupon', for: SELLERS, page: '/team/sales/coupons',
    summary: 'For a customer who wants to buy on the website by themselves.',
    keywords: 'coupon code one time website credit',
    steps: [
      { title: 'Open Coupons', icon: 'coupon', link: { href: '/team/sales/coupons', label: 'Coupons' }, do: ['Type a coupon name and the customer’s mobile number.'], notes: [{ kind: 'rule', text: 'It works once, and only for that phone number.' }] },
      { title: 'Set the gift', icon: 'tag', link: { href: '/team/sales/coupons', label: 'Coupons' }, do: ['Pick the discount, the minimum order and how long it is valid.'], notes: [{ kind: 'rule', text: 'At most 5% off, and never more than ₹2,500. The lowest minimum order is ₹10,000. Up to 10 coupons a day.' }, { kind: 'time', text: 'From 15 minutes to 24 hours. The usual is 30 minutes.' }] },
      { title: 'Send it', icon: 'send', link: { href: '/team/sales/coupons', label: 'Coupons' }, do: ['Press **Make gift coupon**, then send the gift card to the customer.'] },
      { title: 'They order on the website', icon: 'cart', by: 'The customer', do: ['They use the code at checkout, with the same phone number.'] },
      { title: 'You get the credit', icon: 'trophy', link: { href: '/team/sales/coupons', label: 'Coupons' }, do: ['When the order is paid, it is credited to you.'] },
    ],
  },

  {
    id: 'follow-your-orders', title: 'Follow your orders', group: AFTER, icon: 'box', for: SELLERS, page: '/team/sales',
    summary: 'Know where each order is, so you can answer the customer.',
    keywords: 'order status my orders tracking delivery update',
    steps: [
      { title: 'Open your orders', icon: 'list', link: ORDERS, do: ['Open **My orders**. The head sees the whole team’s under **Team orders**.'] },
      { title: 'Read the order journey', icon: 'eye', link: ORDERS, do: ['Open an order. The journey at the top shows each step, who did it and when.'] },
      { title: 'Others move it forward', icon: 'truck', by: 'Procurement and Operations', do: ['Procurement checks stock, pays the supplier and sends the parcel.', 'Operations follows the parcel until it is delivered.'], notes: [{ kind: 'stop', text: 'GTM cannot change stock, parcels or delivery dates. Ask in Team chat if something is stuck.' }] },
      { title: 'Tell the customer', icon: 'chat', link: ORDERS, do: ['Call or message when something changes, above all when it is late.', 'After delivery, ask for a Google review and a rating.'] },
    ],
  },
  {
    id: 'out-of-stock-decision', title: 'Item out of stock: ask the customer', group: AFTER, icon: 'warn', for: SELLERS, page: '/team/decisions',
    summary: 'Procurement could not get an item. The customer chooses what happens.',
    keywords: 'customer decisions wait refund stock',
    steps: [
      { title: 'Procurement marks it', icon: 'box', by: 'Procurement', do: ['They mark an item out of stock. It comes to your list.'] },
      { title: 'Open Customer decisions', icon: 'inbox', link: { href: '/team/decisions', label: 'Customer decisions' }, do: ['Open **Customer decisions** and read which item is missing.'], notes: [{ kind: 'time', text: 'Call within 4 office hours.' }] },
      {
        title: 'Call and record the answer', icon: 'phone', link: { href: '/team/decisions', label: 'Customer decisions' }, do: ['Say sorry, explain, and ask what they want.'],
        screen: { title: 'Customer decisions', items: ['*Customer will wait', 'Customer wants refund'] },
        choices: [{ when: 'They will wait', then: 'Procurement checks the stock again.' }, { when: 'They want a refund', then: 'It goes to Accounts.' }],
      },
      { title: 'Accounts handles the refund', icon: 'refund', by: 'Accounts', do: ['They approve it and the money goes back, or they send it back to you with a note.'] },
      { title: 'Pressed the wrong one?', icon: 'return', link: ORDERS, do: ['Open the order in your orders and press **Undo decision**.'], notes: [{ kind: 'rule', text: 'This works only until Accounts or Procurement acts on it.' }] },
    ],
  },
  {
    id: 'extra-charge', title: 'Add an extra charge to a paid order', group: AFTER, icon: 'coins', for: SELLERS, page: '/team/extra-charges',
    summary: 'The customer agreed to pay more, for example for fitting or a better model.',
    keywords: 'additional amount extra money approval',
    steps: [
      { title: 'Get the customer’s yes', icon: 'phone', link: ORDERS, do: ['Explain the amount and the reason, and get a clear yes.'] },
      { title: 'Add it on the order', icon: 'plus', link: ORDERS, do: ['Open the paid order and add the extra charge.', 'Type the amount with GST and the reason, and tick that the customer agreed.', 'Press **Send to Accounts**.'], notes: [{ kind: 'rule', text: 'The customer will see the reason you write.' }] },
      { title: 'Accounts approves', icon: 'approve', by: 'Accounts', do: ['They approve or reject it, with a note.'], notes: [{ kind: 'time', text: 'Within 4 office hours.' }] },
      { title: 'Take the money', icon: 'wallet', link: { href: '/team/extra-charges', label: 'Extra charges' }, do: ['Press **Send Razorpay link**, or **Customer paid by bank** if they transferred it.'], notes: [{ kind: 'time', text: 'Get it paid within 2 office days.' }] },
      { title: 'Done', icon: 'receipt', link: { href: '/team/extra-charges', label: 'Extra charges' }, do: ['It gets its own receipt. The first order and its receipt do not change.'] },
    ],
  },
  {
    id: 'raise-a-return', title: 'Raise a return for a customer', group: AFTER, icon: 'return', for: SELLERS, page: '/team/returns',
    summary: 'From the complaint to the refund.',
    keywords: 'return refund damaged wrong product exchange unboxing video',
    steps: [
      { title: 'Collect the proof', icon: 'video', link: ORDERS, do: ['Ask for photos and the unboxing video.', 'Ask what is wrong, and if it was fitted or used.'], notes: [{ kind: 'time', text: 'Our fault (damaged, wrong item): within 7 days of delivery. Customer’s choice (changed mind, ordered wrong): within 4 days.' }] },
      { title: 'Raise it on the order', icon: 'plus', link: ORDERS, do: ['Open the delivered order and press **Raise return**.', 'Choose the item and the reason, add the proof, and send it.'], notes: [{ kind: 'rule', text: 'At least one photo and the unboxing video are needed. Some items, like custom ones, cannot come back when the customer only changed their mind. When it is our fault, they always can.' }] },
      { title: 'Operations checks', icon: 'shield', by: 'Operations', do: ['They read the proof and approve or reject it.', 'If approved, they book the pickup and inspect the item when it is back.'] },
      { title: 'The refund is sent', icon: 'refund', by: 'Accounts', do: ['After the item passes the inspection, the customer gets the refund.'], notes: [{ kind: 'stop', text: 'GTM cannot approve a return or send a refund, so do not promise an amount.' }] },
      { title: 'Keep the customer informed', icon: 'chat', link: { href: '/team/returns', label: 'Returns' }, do: ['Open **Returns** and look under **Mine**. Tell the customer at each step.'], notes: [{ kind: 'rule', text: 'A refunded return takes back the Roav Points of that sale.' }] },
    ],
  },
  {
    id: 'past-sale', title: 'Add a past sale', group: AFTER, icon: 'clock', for: SELLERS, page: '/team/past-sales',
    summary: 'Sales made in the store or by phone, before the website.',
    keywords: 'offline store csv import history old',
    steps: [
      { title: 'Open Past sales', icon: 'clock', link: { href: '/team/past-sales', label: 'Past sales' }, do: ['It is under **More** in the menu.'] },
      { title: 'Add the sale', icon: 'plus', link: { href: '/team/past-sales', label: 'Past sales' }, do: ['Press **Add a sale** and fill in the date, customer, items and amount.', 'Many sales? Press **Upload a sheet**.'], notes: [{ kind: 'rule', text: 'It counts in the sales totals at once. No message goes to the customer, and it earns no Roav Points.' }] },
      { title: 'Fix a mistake', icon: 'edit', link: { href: '/team/past-sales', label: 'Past sales' }, do: ['Edit your own entry. To delete one, ask Accounts.'] },
    ],
  },

  {
    id: 'earn-roav-points', title: 'Earn Roav Points', group: REWARDS, icon: 'trophy', for: GTM, page: '/team/roav-points',
    summary: 'How a sale becomes points, and points become money.',
    keywords: 'incentive rewards slab points bonus money',
    steps: [
      { title: 'A sale is credited to you', icon: 'cart', link: { href: '/team/roav-points', label: 'My Roav Points' }, do: ['Your quotation, your payment-first order, or a website order made with your gift coupon.'] },
      { title: 'The payment is verified', icon: 'shield', by: 'Razorpay or Accounts', do: ['Points come only after the money is confirmed. Until then the order shows as waiting.'] },
      { title: 'Points are added', icon: 'plus', live: 'points', link: { href: '/team/roav-points', label: 'My Roav Points' }, do: ['Points come from the order value without GST, after the discount.', 'The rules here are the live ones. The admin can change them.'] },
      { title: 'Protect your points', icon: 'warn', link: { href: '/team/roav-points', label: 'My Roav Points' }, do: ['A cancelled or refunded order takes its points back.', 'Give smaller discounts: a bigger discount leaves fewer points.', 'Good customer ratings raise the month’s total. Poor ones lower it.'] },
      { title: 'The month closes', icon: 'calendar', by: 'Admin', do: ['Points lock when the month ends. The admin checks and approves them, and then they go to payroll.'], notes: [{ kind: 'rule', text: 'A change after that goes into the next month.' }] },
    ],
  },
  {
    id: 'know-your-level', title: 'See your level and the team’s sales', group: REWARDS, icon: 'trophy', for: GTM, page: '/team/roav-points',
    summary: 'Your level, your teammates’ points, and what everyone has sold.',
    keywords: 'level badge crank ignition torque turbo nitro apex rank teammates points sales',
    steps: [
      { title: 'Look at the top bar', icon: 'star', link: { href: '/team/roav-points', label: 'My Roav Points' }, do: ['Your level this month is at the top of every page. Before the first level, it shows how many points are left.'], notes: [{ kind: 'rule', text: 'Levels start again on the 1st of every month.' }] },
      { title: 'See the levels', icon: 'chart', link: { href: '/team/roav-points', label: 'My Roav Points' }, do: ['Press the badge. **My Roav Points** opens, with your points and the next level.'] },
      { title: 'Plan the next sale', icon: 'target', link: { href: '/team/roav-points/calculator', label: 'Points calculator' }, do: ['Type a sales amount in **Points calculator**. It shows the points, the working and what is left to each level.'], notes: [{ kind: 'rule', text: 'It is an estimate. Nothing you type there changes your points.' }] },
      { title: 'See your teammates', icon: 'users', link: { href: '/team/roav-points', label: 'My Roav Points' }, do: ['The team list shows each person’s points, level, number of sales and sales total. The **Dashboard** has the same list.'], notes: [{ kind: 'rule', text: 'A sale is a paid order, on the day the payment was confirmed. Customer details and payouts are never shown here.' }] },
    ],
  },
  {
    id: 'reach-the-month-target', title: 'Close sales and reach the month’s target', group: REWARDS, icon: 'target', for: GTM, page: '/team',
    summary: 'The two reminders, and what to do when you get one.',
    keywords: 'monthly target month end days left reminder no sale closed conversion lakh countdown',
    steps: [
      { title: `No sale for ${R.noSaleDays} working days`, icon: 'warn', link: { href: '/team', label: 'Dashboard' }, do: [`You get a reminder on your phone and computer, and a note on the **Dashboard**. It comes again after every ${R.noSaleDays} more working days.`], notes: [{ kind: 'rule', text: 'Only a paid order counts as a sale. Sundays, company holidays and your approved leave are left out.' }, { kind: 'tip', text: 'Example: your last sale was paid on Monday. With no sale on Tuesday, Wednesday and Thursday, the reminder comes on Friday morning.' }] },
      { title: 'Close one today', icon: 'rocket', link: WEB_LEADS, do: ['Start with the customer closest to buying: one who has a quotation or asked about payment.', 'Call them, answer their last doubt, and offer the payment link.'] },
      { title: 'Month end is near', icon: 'calendar', link: { href: '/team', label: 'Dashboard' }, do: [`In the last ${R.monthEndDays} days, the **Dashboard** shows the days left, the team target, what the team has sold and what is left.`, 'You also get an alert at 10, 5 and 2 days left. If that is a day off, it comes the working day before.'], notes: [{ kind: 'rule', text: 'The target is for the whole GTM team together. The admin sets it.' }] },
      { title: 'The team reaches it', icon: 'trophy', link: { href: '/team', label: 'Dashboard' }, do: ['Everyone gets one message, and the month-end alerts stop.'] },
    ],
  },
  {
    id: 'claim-website-order', title: 'Claim a website order you handled', group: REWARDS, icon: 'phone', for: SELLERS, page: '/team/order-claims',
    summary: 'The customer called you, then paid on the website.',
    keywords: 'claim website order points called phone credit sold by',
    steps: [
      { title: 'Write what you know', icon: 'edit', link: { href: '/team/order-claims', label: 'Claim a website order' }, do: ['Open **Claim a website order**. Add the customer, the order ID or a note. Nothing is a must.', 'Press **Find the order** to pick the right one. An order ID gets it approved faster.'] },
      { title: 'It is checked', icon: 'approve', by: 'Marketing head or admin', do: ['They approve it for one order, or reject it with a reason.'], notes: [{ kind: 'rule', text: 'One order is credited to one person only. An unpaid, cancelled or refunded order cannot be approved.' }] },
      { title: 'Points arrive', icon: 'trophy', link: { href: '/team/roav-points', label: 'My Roav Points' }, do: ['The order gives the same points as any other sale. A later refund takes them back.'] },
    ],
  },
  {
    id: 'google-review', title: 'Get a Google review and claim points', group: REWARDS, icon: 'star', for: GTM, page: '/team/google-reviews',
    summary: 'Ask a happy customer, then send the proof.',
    keywords: 'review stars screenshot rating points',
    steps: [
      { title: 'Find who to ask', icon: 'inbox', link: INBOX, do: ['Open **Sales inbox** and press **Reviews**. It lists delivered customers who can be asked.'] },
      { title: 'Ask politely', icon: 'send', link: INBOX, do: ['Press **Send review request**, or call them.'], notes: [{ kind: 'rule', text: 'A customer can be asked twice at most. Never offer money or a gift for a review.' }] },
      { title: 'Send the screenshot', icon: 'image', link: { href: '/team/google-reviews', label: 'Google reviews' }, do: ['Open **Google reviews**, attach the screenshot, and add the customer, the order and the stars.', 'Press **Send for checking**.'], notes: [{ kind: 'rule', text: 'The same review or the same customer cannot be sent twice.' }] },
      { title: 'It is checked', icon: 'approve', by: 'Marketing head or admin', do: ['They approve it with points, or reject it with a reason.'], notes: [{ kind: 'approval', text: 'The GTM head cannot approve reviews.' }] },
      { title: 'Points arrive', icon: 'trophy', link: { href: '/team/roav-points', label: 'My Roav Points' }, do: ['The points show in **My Roav Points**.'] },
    ],
  },
  {
    id: 'ask-for-rating', title: 'Ask the customer to rate our service', group: REWARDS, icon: 'star', for: SELLERS, page: '/team/sales',
    summary: 'Stars for our own service, not the Google review.',
    keywords: 'service rating link stars feedback',
    steps: [
      { title: 'Open a delivered order', icon: 'cart', link: ORDERS, do: ['It must be an order made in this panel. Website customers get their link by email.'] },
      { title: 'Send the link', icon: 'send', link: ORDERS, do: ['Press **Get rating link**, copy the message and send it.'] },
      { title: 'The customer rates us', icon: 'star', by: 'The customer', do: ['They give 1 to 5 stars. They can change it for 7 days.'], notes: [{ kind: 'stop', text: 'Never open the link and rate yourself. The system flags it and it does not count.' }] },
      { title: 'It changes your points', icon: 'trophy', link: { href: '/team/roav-points', label: 'My Roav Points' }, do: ['Your average for the month raises or lowers your Roav Points.'] },
    ],
  },

  {
    id: 'approve-discounts', title: 'Approve a discount', group: RUN, icon: 'approve', for: HEAD, page: '/team/sales/quotations',
    summary: `Decide on every discount above ${R.approvalAbovePercent}%.`,
    keywords: 'approval head discount reject',
    steps: [
      { title: 'Open what is waiting', icon: 'inbox', link: QUOTES, do: ['Open **Quotations** and press **Needs approval**.'], notes: [{ kind: 'time', text: 'Answer within 2 office hours. The customer is waiting.' }] },
      { title: 'Check it', icon: 'eye', link: QUOTES, do: ['Read the reason and look at each price.'] },
      { title: 'Decide', icon: 'decide', link: QUOTES, do: ['Press **Approve**, or write a short note and press **Reject**.'], notes: [{ kind: 'stop', text: 'You cannot approve your own quotation or your own request. The admin does that.' }] },
      { title: 'The seller continues', icon: 'user', by: 'The seller', do: ['They can now share it, or they change the price.'] },
    ],
  },
  {
    id: 'watch-the-team', title: 'Watch the team’s numbers', group: RUN, icon: 'chart', for: HEAD, page: '/team/sales-report',
    summary: 'Who is on target, who is late, and who needs help.',
    keywords: 'sales team report performance target reply time closing rate ratings',
    steps: [
      { title: 'Open the report', icon: 'chart', link: { href: '/team/sales-report', label: 'Sales team report' }, do: ['Open **Sales team report** and pick the dates.', 'You see follow-ups, new leads, messages, calls and days at target for each person.'], notes: [{ kind: 'stop', text: 'You can see the daily target, but only the admin can change it.' }] },
      { title: 'Check reply time', icon: 'clock', link: { href: '/team/sales-report', label: 'Sales team report' }, do: ['Look at how fast each person replies, and how many customers they close.'], notes: [{ kind: 'rule', text: 'Only replies from the panel count. AI replies and replies from the Waplify app do not.' }] },
      { title: 'Find late leads', icon: 'warn', link: META, do: ['Open **Meta leads** and look at the late ones.', 'Ask the owner for an explanation, or move the lead.'] },
      { title: 'Read the ratings', icon: 'star', link: { href: '/team/sales-ratings', label: 'Service ratings' }, do: ['Open **Service ratings** to see what customers say about each person.'] },
      { title: 'Help, then follow up', icon: 'chat', link: { href: '/team/tasks', label: 'Tasks' }, do: ['Talk to the person and give one clear task with a date.'] },
    ],
  },
  {
    id: 'move-a-lead', title: 'Move a lead or a chat to someone else', group: RUN, icon: 'move', for: HEAD, page: '/team/leads',
    summary: 'When a person is away, overloaded, or cannot sell.',
    keywords: 'reassign transfer lead chat owner leave',
    steps: [
      { title: 'Open the lead', icon: 'inbox', link: WEB_LEADS, do: ['Find it in **Website leads** or **Meta leads**.'] },
      { title: 'Choose the person', icon: 'users', link: WEB_LEADS, do: ['Pick their name and press **Move**.'], notes: [{ kind: 'rule', text: 'If the customer is ready to buy, pick a seller. Customer support cannot make a quotation.' }] },
      { title: 'Move the chat too', icon: 'chat', link: { href: '/team/whatsapp-chats', label: 'WhatsApp chats' }, do: ['Open the customer’s chat in **WhatsApp chats** and move it to the same person.'] },
      { title: 'Tell them', icon: 'send', link: { href: '/team/chat', label: 'Team chat' }, do: ['Send a short message with the story so far.'], notes: [{ kind: 'rule', text: 'A moved lead does not count in the new person’s new leads for the day.' }] },
    ],
  },
  {
    id: 'watch-pay-later', title: 'Follow orders shipped before payment', group: RUN, icon: 'clock', for: HEAD, page: '/team/pay-later',
    summary: 'Customers who pay after the parcel leaves.',
    keywords: 'pay later credit due b2b outstanding',
    steps: [
      { title: 'Accounts allows it', icon: 'approve', by: 'Accounts or admin', do: ['A seller asks them. They turn on shipping before payment, with a reason.'], notes: [{ kind: 'stop', text: 'GTM cannot turn this on, and a customer with an overdue order cannot get it again.' }] },
      { title: 'See what is due', icon: 'eye', link: { href: '/team/pay-later', label: 'B2B / B2C · Pay later' }, do: ['Open the page to see each customer and due date.'], notes: [{ kind: 'time', text: 'Payment is due 3 days after the parcel leaves.' }] },
      { title: 'Chase the late ones', icon: 'phone', link: { href: '/team/pay-later', label: 'B2B / B2C · Pay later' }, do: ['Call the customer, or ask the seller to call.', 'The system does not remind the customer, so please call.'] },
      { title: 'Record the payment', icon: 'bank', link: ORDERS, do: ['If they paid by bank, record it on the order. Accounts confirms it.'] },
    ],
  },
];
