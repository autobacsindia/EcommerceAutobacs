/**
 * COPY of RV web's Front-end/web/src/lib/sales/salesPlaybook.ts (#957, 2026-12-09)
 * for the app's Sales playbook screen — same words, so GTM reads the same thing
 * on the phone and the website. Change both together. The storefront constants the
 * web file imports are written in below (lib/deliveryWindow.ts, lib/constants.ts),
 * and the panel's limits are in ./panelRules, also a copy;
 * tests/webParity1209.test.ts checks all of it against the web source.
 */
import { supportHoursText } from './supportHours';
import { PANEL_RULES as R } from './panelRules';

export const GENERAL_DELIVERY_DAYS = '7–10 days';
export const HEAVY_DELIVERY_DAYS = 'up to 15 days';
export const RETURN_WINDOW_DAYS = 4;
export const RETURN_WINDOW_DAYS_OURS = 7;

/**
 * The GTM Sales Playbook (/team/sales-playbook), as data.
 *
 * Everything the page shows lives here, so wording can be changed without
 * touching the layout. Written for a new joiner: short sentences, no jargon,
 * and a few words of explanation wherever a sales term is needed.
 *
 * Two rules for anyone editing this file:
 *
 *  1. Never promise what the business does not do. Delivery days and return
 *     windows are IMPORTED from the same constants the storefront uses, so the
 *     playbook cannot drift from the website. Payment options, opening hours and
 *     the unboxing-video rule follow lib/help/faq.ts and lib/constants.ts — if
 *     those change, change this too. No prices, no discounts, no delivery dates.
 *  2. Every number in `evidence` has its source and year beside it. The research
 *     behind this page is docs/sales-playbook-research.pdf. Do not add a
 *     statistic without a source.
 *
 * Staff only: /team is behind sign-in, noindex (app/team/layout.tsx) and
 * disallowed in robots.ts — never put this in the sitemap or a public page.
 */

/** "7–10 days; up to 15 days for heavy goods" — the storefront's own numbers. */
export const DELIVERY_PROMISE = `usually ${GENERAL_DELIVERY_DAYS}, and ${HEAVY_DELIVERY_DAYS} for heavy goods`;

export interface PlaybookSection {
  /** Anchor on the page. */
  id: string;
  title: string;
}

/** The page's sections, in order — the shortcut chips at the top are built from this. */
export const PLAYBOOK_SECTIONS: PlaybookSection[] = [
  { id: 'journey', title: 'The 6 steps' },
  { id: 'panel', title: 'Your work in the panel' },
  { id: 'points', title: 'Targets and Roav Points' },
  { id: 'questions', title: 'Questions to ask' },
  { id: 'dos', title: 'Do and don\'t' },
  { id: 'objections', title: 'Customer doubts' },
  { id: 'conversations', title: 'Example chats' },
  { id: 'follow-up', title: 'Follow-up' },
  { id: 'buyers', title: 'Car owner vs workshop' },
  { id: 'etiquette', title: 'WhatsApp and calls' },
  { id: 'facts', title: 'Facts you can say' },
  { id: 'words', title: 'Sales words' },
  { id: 'evidence', title: 'Why this works' },
];

export interface GoldenRule {
  title: string;
  text: string;
}

/** The three habits that matter most, shown at the very top. */
export const GOLDEN_RULES: GoldenRule[] = [
  { title: 'Reply in 5 minutes', text: 'The customer may be asking other sellers too. A fast, helpful reply gives us the best chance.' },
  { title: 'Ask about the car first', text: 'Car, model, year and use — before any price. A part that does not fit is a lost customer.' },
  { title: 'Sell the fit, not the price', text: 'Explain why this part is right for their car and what they will feel. Price comes after.' },
];

export interface JourneyStep {
  /** One word, shown big. */
  name: string;
  /** What this step is for, in one line. */
  goal: string;
  /** What to do. */
  actions: string[];
  /** Words you can use as they are. */
  say: string;
}

/** Greet → understand → recommend → handle doubts → close → follow up. */
export const JOURNEY: JourneyStep[] = [
  {
    name: 'Greet',
    goal: 'Reply fast and make them feel welcome.',
    actions: [
      'Reply within 5 minutes during working hours.',
      'Use their name. Give your name too.',
      'Repeat what they asked, so they know you read it.',
    ],
    say: 'Hi Arjun, this is Meera from Autobacs India. Thanks for asking about suspension for your Thar — happy to help.',
  },
  {
    name: 'Understand',
    goal: 'Know the car and the need before you suggest anything.',
    actions: [
      'Ask the car, model or variant, and year.',
      'Ask what they want it for: city, highway, off-road, looks or load.',
      'Ask if anything is already changed on the car (bigger tyres, lift kit).',
    ],
    say: 'To get you the right one — which year and variant is your Thar, and is it mostly for city use or off-road trips?',
  },
  {
    name: 'Recommend',
    goal: 'Suggest one product and explain why it fits.',
    actions: [
      'Check the product\'s compatible-vehicle list before you say it fits.',
      'Recommend one main option. Offer a second only if they ask.',
      'Say what they will notice after fitting, in plain words.',
    ],
    say: 'For a 2022 Thar used on weekend trails, I recommend this kit. It is made for your model, so it fits without cutting, and the ride will feel more settled on rough roads.',
  },
  {
    name: 'Handle doubts',
    goal: 'Find the real worry, then answer only that.',
    actions: [
      'Pause. Do not rush to defend the price.',
      'Ask one question to understand the doubt.',
      'Agree it is a fair question, then answer it honestly.',
    ],
    say: 'That is a fair point. Can I ask — is it the price itself, or are you comparing it with another brand?',
  },
  {
    name: 'Close',
    goal: 'Make the next step small and clear.',
    actions: [
      'Repeat the car and the part back to them.',
      'Tell them the true delivery time.',
      'Offer the next step: the quotation and how to pay.',
    ],
    say: `So that is the kit for your Thar 2022. Delivery is ${DELIVERY_PROMISE}. Shall I send the quotation and the payment link now?`,
  },
  {
    name: 'Follow up',
    goal: 'Stay helpful until they decide — and after they buy.',
    actions: [
      'If they go quiet, follow up after 1 hour, the next day, day 3, day 7 and day 15.',
      'Every follow-up must add something useful.',
      'After delivery, check everything is right and the fitting went well.',
    ],
    say: 'Hi Arjun, I checked with our team — the kit is confirmed for your variant. Would you like me to hold the quotation for you?',
  },
];

export interface PanelStep {
  title: string;
  /** What happens and what to do, in order. */
  points: string[];
  links: { href: string; label: string }[];
}

/** The same sale, as work in the panel: from a new lead to the review. */
export const PANEL_STEPS: PanelStep[] = [
  {
    title: 'A new lead reaches you',
    points: [
      'New website and Meta leads are free for anyone to take. Open the lead and press "Take lead".',
      `Contact the customer within ${R.leadTouchMinutes} office minutes.`,
      'It counts when you save a follow-up, press Call, or send a WhatsApp message from the panel.',
      'Not contacted in time? The GTM head is told.',
    ],
    links: [{ href: '/team/sales-inbox', label: 'Sales inbox' }, { href: '/team/leads', label: 'Website leads' }, { href: '/team/meta-leads', label: 'Meta leads' }],
  },
  {
    title: 'Save every follow-up',
    points: [
      'After each contact, record how it went: Responded, WhatsApp, Converted, No response, Not interested or Others.',
      'If the lead is still open, pick the next date: 1 hour, tomorrow, 3, 7 or 15 days.',
      `A late Meta follow-up needs a reason. The GTM head is told after ${R.overdueHeadHours} hours, the admin and the Marketing head after ${R.overdueAdminHours} hours.`,
      'A website lead counts as won only when the order is paid.',
      'Nobody needs to contact this customer again? Press Resolve and pick why. It moves to the Resolved tab with its full history, and you can open it again.',
    ],
    links: [{ href: '/team/follow-ups', label: 'Follow-ups' }],
  },
  {
    title: 'Answer chats and missed calls',
    points: [
      'Each WhatsApp chat has one owner, the same in the panel and in Waplify. Only the owner, the GTM head or an admin can reply from the panel.',
      'A chat with no owner is free to take. Your reply makes it yours.',
      `More than ${R.whatsappFreeReplyHours} hours since the customer last wrote? You can send only an approved template.`,
      `An Instagram customer? Open the lead and press "Open Instagram chat". You can reply for ${R.whatsappFreeReplyHours} hours after their last message. After that, reply in the Instagram app.`,
      'A missed call stays on the list until someone calls back.',
    ],
    links: [{ href: '/team/whatsapp-chats', label: 'WhatsApp chats' }, { href: '/team/calls', label: 'Calls' }],
  },
  {
    title: 'Send the quotation',
    points: [
      'Take the lead, then press Create quotation on it. The quotation and the lead stay linked.',
      `Prices are held for ${R.quotationValidDays} days. Editing the quotation starts the days again.`,
      `A discount above ${R.approvalAbovePercent}% of the website price needs approval before you can share the quotation. The GTM head or an admin decides. Nobody approves their own.`,
      `A quotation left untouched for ${R.quoteChaseDays} days shows under "Quotes to chase". Call that customer.`,
    ],
    links: [{ href: '/team/sales/new', label: 'New quotation' }, { href: '/team/sales/quotations', label: 'Quotations' }],
  },
  {
    title: 'Take the payment',
    points: [
      `When the customer accepts, send a secure payment link for the full amount or in parts. A link works for ${R.paymentLinkHours} hours.`,
      'Or share our bank details or UPI QR and record the transfer. Accounts confirms it.',
      'Ready to pay without a quotation? Use Payment first.',
      `Tried to pay on the website and could not? Open Follow-ups, Website, "Rescue" and send a fresh link. One customer can get one every ${R.rescueGapDays} days.`,
      `Buying on the website? Make a one-time coupon: up to 5% off, and never more than ₹2,500. The sale is credited to you once it is paid.`,
    ],
    links: [{ href: '/team/sales/pay-first', label: 'Payment first' }, { href: '/team/bank-transfers', label: 'Bank transfers' }, { href: '/team/sales/coupons', label: 'Coupons' }],
  },
  {
    title: 'Follow the order',
    points: [
      'Check your orders and tell the customer when something changes.',
      'If a part is not available, call the customer and record their answer in Customer decisions: wait or refund.',
      'More to pay on a paid order? Add an extra charge. Accounts approves it first.',
      'Raise a return in the panel, so every team can see it.',
    ],
    links: [{ href: '/team/sales', label: 'Orders' }, { href: '/team/decisions', label: 'Customer decisions' }, { href: '/team/extra-charges', label: 'Extra charges' }, { href: '/team/returns', label: 'Returns' }],
  },
  {
    title: 'Keep sales coming',
    points: [
      `No sale closed for ${R.noSaleDays} working days? You get a reminder, and another after every ${R.noSaleDays} more. A paid order starts the count again.`,
      'Sundays, company holidays and your approved leave do not count.',
      `In the last ${R.monthEndDays} days of the month, the dashboard shows the team's monthly target, what the team has sold and what is left.`,
      'The target is for the whole GTM team together. Your own sales are shown beside it.',
      'Your Roav Points level is in the top bar. My Roav Points shows everyone\'s points, level and sales.',
    ],
    links: [{ href: '/team', label: 'Dashboard' }, { href: '/team/roav-points', label: 'My Roav Points' }],
  },
  {
    title: 'Ask for the review',
    points: [
      'On a delivered order, press Send review request. It goes once per order, on WhatsApp.',
      'If they review us on Google, upload the screenshot. The Marketing head or an admin checks it and gives the points.',
    ],
    links: [{ href: '/team/google-reviews', label: 'Google reviews' }],
  },
];

export interface QuestionToAsk {
  ask: string;
  why: string;
}

/** "Understand" in detail: the questions and why each one matters. */
export const QUESTIONS: QuestionToAsk[] = [
  { ask: 'Which car is it?', why: 'Nothing can be recommended without this.' },
  { ask: 'Which model or variant, and which year?', why: 'The same car changes between years. A part for one may not fit another.' },
  { ask: 'What do you mainly use it for?', why: 'City, highway, off-road and load carrying each need a different product.' },
  { ask: 'Is anything already changed on the car?', why: 'Bigger tyres or a lift kit change what will fit.' },
  { ask: 'What made you look for this now?', why: 'You learn the real problem: a noise, a trip coming up, or just the look.' },
  { ask: 'Do you need it by a certain date?', why: 'You can be honest early if our delivery time will not suit them.' },
  { ask: 'Is it for your own car, or for a workshop or customer?', why: 'A workshop needs quantity, lead time and a GST invoice.' },
];

export interface DoDont {
  do: string;
  dont: string;
}

export const DOS_AND_DONTS: DoDont[] = [
  { do: 'Reply within 5 minutes in working hours.', dont: 'Leave an enquiry for "later today".' },
  { do: 'Ask the car, model and year first.', dont: 'Send a price before you know the car.' },
  { do: 'Check the compatible-vehicle list before saying "it fits".', dont: 'Guess the fitment to save time.' },
  { do: 'Recommend one product and say why.', dont: 'Send five links and let them choose.' },
  { do: 'Give the true delivery time.', dont: 'Promise a faster date to win the order.' },
  { do: 'Say "let me check and come back in 10 minutes" when unsure.', dont: 'Make up an answer.' },
  { do: 'Write short, clear messages. One question at a time.', dont: 'Send long paragraphs or many voice notes.' },
  { do: 'Follow up with something new and useful.', dont: 'Send "any update?" again and again.' },
  { do: 'Explain why the product is paid in advance, kindly.', dont: 'Offer cash on delivery for the product — we do not do it.' },
  { do: 'Stop when the customer says stop.', dont: 'Keep messaging someone who has said no.' },
];

export interface Objection {
  /** What the customer says. */
  says: string;
  /** What it usually really means. */
  means: string;
  /** The question to ask before answering ("" when you can answer straight away). */
  askFirst: string;
  /** A ready-to-say answer. */
  answer: string;
}

export const OBJECTIONS: Objection[] = [
  {
    says: 'It is too costly.',
    means: 'They are not yet sure it is worth the money.',
    askFirst: 'Compared with what — another brand, or a budget you had in mind?',
    answer: 'I understand. You are paying for a genuine part that is made for your car, with the maker\'s warranty and our support if anything is wrong. If budget matters most, I can show you another option that also fits. You can also pay by EMI at checkout.',
  },
  {
    says: 'I will think about it.',
    means: 'There is a doubt they have not said yet.',
    askFirst: 'Of course. What is the one thing you are still unsure about?',
    answer: 'Thanks for telling me. Let me answer that properly. I will also send the quotation so you have everything in one place, and I will check with you tomorrow. Is that okay?',
  },
  {
    says: 'It is cheaper on Amazon.',
    means: 'They want to know if ours is really the same thing.',
    askFirst: 'Is it the same brand and the same part for your exact model and year?',
    answer: `Please compare the brand and the part carefully. With us, I confirm the fit for your car before you pay, the part is genuine with an invoice, and if our website said it fits and it does not, you can return it within ${RETURN_WINDOW_DAYS_OURS} days for a full refund.`,
  },
  {
    says: 'Is it original?',
    means: 'They are afraid of getting a fake.',
    askFirst: '',
    answer: 'Yes. Everything we sell is genuine, sourced from the brand or its authorised distributor. It comes with the manufacturer\'s warranty.',
  },
  {
    says: 'Will it fit my car?',
    means: 'They are afraid of ordering the wrong part.',
    askFirst: 'Which model, variant and year is it?',
    answer: 'I have checked the compatible-vehicle list and it is made for your car. (If you are not sure: "Let me confirm with our team and message you in 10 minutes.")',
  },
  {
    says: 'How long is delivery?',
    means: 'They are planning — or they need it soon.',
    askFirst: 'Do you need it by a certain date?',
    answer: `Delivery is ${DELIVERY_PROMISE}. When it is dispatched you get the courier name and tracking number, and you can follow it on our Track Order page.`,
  },
  {
    says: 'Do you have COD?',
    means: 'They want to feel safe before paying.',
    askFirst: '',
    answer: `The product is paid in advance — by card, UPI, net banking or EMI on our secure checkout, or by payment link, bank transfer or UPI QR through me. You are protected: if the fault is ours, you can return it within ${RETURN_WINDOW_DAYS_OURS} days for a full refund. If a delivery charge applies, you see it before you pay and it is paid with the order — nothing is collected at the door.`,
  },
  {
    says: 'Can you give a discount?',
    means: 'They are ready to buy and want to feel they got a good deal.',
    askFirst: 'If I can get the price right, are you ready to order today?',
    answer: 'Let me check what is possible and come back to you. (Never promise a discount yourself — put the Discount % and the reason in the quotation. Above ' + R.approvalAbovePercent + '% of the website price it needs approval first.)',
  },
];

export interface ChatLine {
  from: 'customer' | 'us';
  text: string;
}

export interface Conversation {
  id: string;
  title: string;
  /** Where it happens and who the customer is. */
  setting: string;
  lines: ChatLine[];
  /** What to learn from it. */
  lesson: string;
}

export const CONVERSATIONS: Conversation[] = [
  {
    id: 'thar-suspension',
    title: 'A Thar owner asks the price of suspension',
    setting: 'WhatsApp · car owner',
    lines: [
      { from: 'customer', text: 'Hi, price of suspension for Thar?' },
      { from: 'us', text: 'Hi! This is Meera from Autobacs India. Happy to help with your Thar. Which year and variant is it?' },
      { from: 'customer', text: '2022 diesel 4x4.' },
      { from: 'us', text: 'Nice. Is it mostly for city driving, or do you take it off-road? And are the tyres still the stock size?' },
      { from: 'customer', text: 'Weekend trails. Stock tyres for now, the ride is too bouncy.' },
      { from: 'us', text: 'Understood — you want it more settled on rough roads. I recommend this kit. It is made for the 2022 Thar, so it fits without any cutting. I am sending the quotation now so you can see the price and the details.' },
      { from: 'customer', text: 'That is a bit costly.' },
      { from: 'us', text: 'Fair point. Is it the price itself, or are you comparing with another brand?' },
      { from: 'customer', text: 'A local shop quoted less.' },
      { from: 'us', text: 'Please check it is the same brand and made for your variant. Ours is genuine with the maker\'s warranty, and I have confirmed the fit for your car. If budget is tight, EMI is available at checkout.' },
      { from: 'customer', text: 'Okay. How long for delivery?' },
      { from: 'us', text: `Delivery is ${DELIVERY_PROMISE}. You get the tracking number when it ships. Shall I send the payment link?` },
    ],
    lesson: 'She asked about the car before giving a price, and asked one question before answering "too costly".',
  },
  {
    id: 'wheel-spacers',
    title: 'A customer wants wheel spacers "for any SUV"',
    setting: 'Phone call · car owner',
    lines: [
      { from: 'customer', text: 'I need wheel spacers. Do you have them?' },
      { from: 'us', text: 'Yes, we do. Spacers must match the car exactly, so let me ask — which car, model and year?' },
      { from: 'customer', text: 'Fortuner, 2021.' },
      { from: 'us', text: 'Thank you. Are the wheels and tyres the original ones, or changed?' },
      { from: 'customer', text: 'Changed to bigger alloys last year.' },
      { from: 'us', text: 'Good that you told me — that can change which spacer is right. I do not want to guess. Let me confirm the correct size with our team and WhatsApp you within 10 minutes. Is this number on WhatsApp?' },
      { from: 'customer', text: 'Yes, same number.' },
      { from: 'us', text: 'Perfect. I will send the right option and the quotation there.' },
    ],
    lesson: 'When unsure about fit, say so and check. A wrong part costs more than a 10-minute wait.',
  },
  {
    id: 'workshop-bulk',
    title: 'A workshop asks for a bulk price',
    setting: 'WhatsApp · workshop (B2B)',
    lines: [
      { from: 'customer', text: 'We are a 4x4 workshop. What is your best price for 10 sets of spacers?' },
      { from: 'us', text: 'Thanks for reaching out. To quote correctly — which vehicles are they for, and is it 10 sets of one size or a mix?' },
      { from: 'customer', text: 'Mostly Thar and Jimny. Mix of both.' },
      { from: 'us', text: 'Got it. Do you need a GST invoice in the workshop\'s name? And is there a date you need them by?' },
      { from: 'customer', text: 'Yes, GST invoice. Within two weeks if possible.' },
      { from: 'us', text: `Noted. Delivery is ${DELIVERY_PROMISE}, so I will confirm the exact timing for this quantity before you pay. I will check the quantity price with my team head and send a quotation today.` },
      { from: 'customer', text: 'Okay. We order every month if the price is right.' },
      { from: 'us', text: 'That is good to know — I will mention it. You will have the quotation today, and I will be your contact for every order.' },
    ],
    lesson: 'A workshop wants exact answers: quantity, timing, invoice. Do not promise a discount — check, then quote.',
  },
  {
    id: 'delivery-time',
    title: 'A customer asks why delivery takes 7–10 days',
    setting: 'WhatsApp · car owner',
    lines: [
      { from: 'customer', text: `Why ${GENERAL_DELIVERY_DAYS}? Other sites deliver in 2 days.` },
      { from: 'us', text: 'I understand, waiting is not fun. Can I ask — do you need it by a certain date?' },
      { from: 'customer', text: 'I have a trip on the 28th.' },
      { from: 'us', text: 'Thanks. I would rather give you the true time than a fast promise. We get the exact genuine part for your car from the brand or its authorised distributor, and then it goes by courier. That is why it takes this long.' },
      { from: 'customer', text: 'So will it come before the 28th?' },
      { from: 'us', text: 'Let me check the timing for this exact part before you pay, and I will tell you honestly if it will not make it. You will get the tracking number as soon as it ships.' },
    ],
    lesson: 'Never promise a date you have not confirmed. Honest timing builds more trust than a fast promise.',
  },
  {
    id: 'think-about-it',
    title: 'Following up after "I will think about it"',
    setting: 'WhatsApp · next day',
    lines: [
      { from: 'us', text: 'Hi Rahul, Meera from Autobacs India. Yesterday you asked if the kit suits highway driving. I checked — it is made for your variant and works well for highway use too.' },
      { from: 'customer', text: 'Okay, thanks. Still deciding.' },
      { from: 'us', text: 'No problem at all. Is there anything else I can clear up — fitment, payment or delivery?' },
      { from: 'customer', text: 'What if it does not fit?' },
      { from: 'us', text: `Good question. If our website said it fits and it does not, you can return it within ${RETURN_WINDOW_DAYS_OURS} days of delivery and we refund everything. Please record one unboxing video when you open the parcel — we need it for any return.` },
      { from: 'customer', text: 'That is fine. Send me the link.' },
    ],
    lesson: 'The follow-up brought new information, not "any update?". The real doubt came out on the second question.',
  },
  {
    id: 'after-delivery',
    title: 'After the parcel is delivered',
    setting: 'WhatsApp · after delivery',
    lines: [
      { from: 'us', text: 'Hi Arjun, your order shows as delivered. Did everything arrive in good condition?' },
      { from: 'customer', text: 'Yes, got it today.' },
      { from: 'us', text: 'Great. One small tip: keep the unboxing video until it is fitted. When is the fitting planned?' },
      { from: 'customer', text: 'This Saturday.' },
      { from: 'us', text: 'Lovely. I will check with you next week to hear how it drives. If you need anything else for the Thar, message me directly.' },
    ],
    lesson: 'A check after delivery shows care, catches problems early and opens the door to the next order.',
  },
];

export interface FollowUpStep {
  when: string;
  what: string;
  example: string;
}

/** The panel's own follow-up steps (components/staff/leads/nextFollowUp.ts; owner, 2026-12-18). Our rule, not a statistic. */
export const FOLLOW_UP: FollowUpStep[] = [
  { when: 'In 1 hour', what: 'Send the quotation and answer anything left open.', example: 'Here is the quotation for your Thar 2022. I have added the fitment details.' },
  { when: 'Next day', what: 'Answer the doubt they raised.', example: 'I checked your question about highway use — yes, it suits it.' },
  { when: 'Day 3', what: 'Share one helpful thing: a photo, a detail, the return rule.', example: 'Sharing a photo of the kit fitted on the same model.' },
  { when: 'Day 7', what: 'Ask if anything has changed: the car, the budget or the date.', example: 'Is the trip still planned? I can check the timing for you again.' },
  { when: 'Day 15', what: 'One last polite check, only if they are happy to hear from us. Then record Converted or Not interested. Not interested moves the lead to Resolved.', example: 'I will not disturb you further. Message me any time and I will pick it up from here.' },
];

/** After they buy. */
export const AFTER_SALE: FollowUpStep[] = [
  { when: 'When it ships', what: 'Share the courier name and tracking number.', example: 'Your order is on the way. Here is the tracking number.' },
  { when: 'When delivered', what: 'Check it arrived well. Remind them to keep the unboxing video.', example: 'Did everything arrive in good condition?' },
  { when: 'After fitting', what: 'Ask how it drives. Ask for a review if they are happy.', example: 'How does the Thar feel now? If you are happy, a Google review would mean a lot.' },
  { when: 'Later', what: 'Suggest the next useful product — only if it suits their car.', example: 'Many Thar owners add this next. Want me to check it for your variant?' },
];

export interface BuyerType {
  name: string;
  /** A few words on who they are. */
  who: string;
  cares: string[];
  how: string[];
}

export const BUYERS: BuyerType[] = [
  {
    name: 'Car owner',
    who: 'Buying for their own car. Often a first-time buyer of this part.',
    cares: ['Will it fit my car?', 'Is it genuine?', 'When will it come?', 'What if something is wrong?'],
    how: ['Explain simply. No technical words unless they use them.', 'Recommend one clear option.', 'Reassure them: warranty, returns, tracking.', 'Be patient — they may need a day to decide.'],
  },
  {
    name: 'Workshop (B2B)',
    who: 'A garage or reseller buying to fit on customers\' cars. B2B means "business to business".',
    cares: ['Exact part and fitment', 'True delivery time', 'GST invoice', 'A price that works for regular orders'],
    how: ['Be quick and exact. They know the product.', 'Ask quantity, vehicles and the date needed.', 'Send a proper quotation, not a price in chat.', 'Think of the next ten orders, not only this one.'],
  },
];

export interface EtiquetteGroup {
  title: string;
  points: string[];
}

export const ETIQUETTE: EtiquetteGroup[] = [
  {
    title: 'WhatsApp',
    points: [
      'Message only people who contacted us or agreed to hear from us.',
      'Write short messages. One question at a time.',
      'Type important details (price, timing) instead of sending a voice note.',
      'Send the quotation PDF from the panel — not a price typed in chat.',
      'If they say "stop" or "not interested", thank them, stop and resolve the lead.',
      'Check spelling of the name and the car before you send.',
    ],
  },
  {
    title: 'Phone calls',
    get points() { return [
      'Say your name and "Autobacs India" first. Ask "is this a good time?".',
      `Call during our working hours: ${supportHoursText()}.`,
      'Listen more than you talk. Let them finish.',
      'Do not call people who never asked us anything.',
      'If there is no answer, send one WhatsApp message. Do not call again and again.',
      'After the call, send a short message with what was agreed.',
    ]; },
  },
  {
    title: 'Tone',
    points: [
      'Be warm and respectful. "Sir" or "Ma\'am" is fine if they prefer it.',
      'Use the language the customer is comfortable in.',
      'Never argue. Never speak badly about another seller.',
      'Say sorry quickly when we are wrong, and fix it.',
    ],
  },
];

export interface Fact {
  topic: string;
  say: string;
}

/** What we really do — safe to tell a customer. Mirrors the public FAQ. */
export const FACTS: Fact[] = [
  { topic: 'Delivery time', say: `Delivery is ${DELIVERY_PROMISE}. We deliver within India only.` },
  { topic: 'Tracking', say: 'On dispatch the customer gets the courier name and tracking number, and can follow it on the Track Order page.' },
  { topic: 'Payment', say: 'Card, UPI, net banking or EMI on the website checkout. For orders we create: a secure payment link, bank transfer or UPI QR. The product is paid in advance.' },
  { topic: 'Genuine products', say: 'Everything is genuine, from the brand or its authorised distributor, with the manufacturer\'s warranty.' },
  { topic: 'Return — our fault', say: `Wrong, damaged, defective, a missing part, or the website said it fits and it does not: return within ${RETURN_WINDOW_DAYS_OURS} days of delivery for a full refund.` },
  { topic: 'Return — their own reason', say: `Within ${RETURN_WINDOW_DAYS} days, unused, not installed and in its box. The pickup cost is deducted.` },
  { topic: 'Unboxing video', say: 'Every return or replacement needs one continuous unboxing video, starting with the sealed parcel and label in view.' },
  { topic: 'Cancelling', say: 'An order can be cancelled any time before it ships. A few custom-made, made-to-order or installation products cannot be cancelled once paid. After dispatch it cannot be cancelled; the return policy applies.' },
  { topic: 'Working hours', get say() { return `${supportHoursText()}.`; } },
];

/** Things nobody on the team should say. */
export const NEVER_SAY: string[] = [
  'A delivery date you have not confirmed.',
  'A price or discount that is not in the quotation.',
  '"It will fit" without checking the compatible-vehicle list.',
  'Cash on delivery for the product.',
  '"Only today" or other false hurry.',
  'Anything bad about another seller or brand.',
];

export interface Term {
  word: string;
  meaning: string;
}

export const GLOSSARY: Term[] = [
  { word: 'Lead', meaning: 'A person who has asked about a product but has not bought yet.' },
  { word: 'Enquiry', meaning: 'The first message or call from a customer.' },
  { word: 'Objection', meaning: 'A doubt or reason the customer gives for not buying yet.' },
  { word: 'Close', meaning: 'The moment the customer agrees to buy.' },
  { word: 'Follow-up', meaning: 'Contacting the customer again after the first chat.' },
  { word: 'Fitment', meaning: 'Whether the part fits that exact car, model and year.' },
  { word: 'Quotation', meaning: 'A document with the products and the price, made in the panel.' },
  { word: 'B2B / B2C', meaning: 'B2B is selling to a business (a workshop). B2C is selling to a car owner.' },
  { word: 'Upsell', meaning: 'Suggesting another product that truly suits their car.' },
  { word: 'Opt-in', meaning: 'The customer has agreed to receive messages from us.' },
];

export interface Evidence {
  /** The finding, in plain words. */
  finding: string;
  /** Who found it, and when. */
  source: string;
}

/** The research behind the page. Each line names its source and year. */
export const EVIDENCE: Evidence[] = [
  { finding: 'Most companies reply too slowly to online enquiries. In one audit of 2,241 companies, the average reply took 42 hours and 23% never replied.', source: 'Harvard Business Review, 2011 (figures as quoted by Digital Applied, 2026)' },
  { finding: 'The best sellers pause after a doubt and answer with a question 54.3% of the time. Average sellers do so 31.0% of the time.', source: 'Gong Labs, study of 67,149 recorded sales meetings, 2019' },
  { finding: 'Buyers of car parts online want confidence in fitment, delivery timing and invoices. Returns are hard because the part must match the car exactly, and fake parts hold the market back.', source: 'Mordor Intelligence, India auto-parts e-commerce report, 2026' },
  { finding: 'Fake parts are "one of the sector\'s most persistent challenges" in India. That is why customers ask "is it original?".', source: 'CII aftermarket report, as covered by The Policy Edge, July 2026' },
  { finding: 'Orders paid in advance reach the customer far more often: 3.61% of prepaid parcels failed against 24.15% of cash-on-delivery ones.', source: 'Meesho figures for April–September 2025, as cited by ClickPost, 2026' },
  { finding: 'On WhatsApp a business may message only people who agreed, may reply freely only within 24 hours of the customer\'s last message, and must respect "stop".', source: 'WhatsApp Business Messaging Policy, updated September 2026' },
  { finding: 'In India, promotional follow-up on a customer\'s enquiry is allowed for seven days only.', source: 'TRAI rules, 2026, as covered by The Policy Edge, September 2026' },
];

/** Shown under the evidence, so nobody reads the follow-up rhythm as a statistic. */
export const EVIDENCE_NOTE = 'The follow-up days (1 hour, next day, day 3, day 7, day 15) are our own working rule. No reliable study gives an exact number of follow-ups.';
