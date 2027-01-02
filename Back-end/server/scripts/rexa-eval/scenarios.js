/**
 * Invented chats for scripts/rexa-eval/run.js. NEVER paste a real customer's words,
 * name or number here: the repository is public.
 *
 * Each chat is a list of rows, oldest first: [minutes before the newest message, who, text, extra].
 * who: 'c' customer | 'ai' | a salesperson's first name | 'inbox:<name>' a reply typed in
 * the Waplify inbox, whose text we never receive. Rows marked `new` are what the AI answers.
 *
 *   must     every pattern has to be in the reply
 *   mustNot  none of them may be
 *   silent   the right answer is no message at all
 */
const DAY = 24 * 60;
const INBOX = '[Sent from the Waplify inbox. Waplify does not share the text.]';
const inbox = (min, name) => [min, name, INBOX];
const NEW = { new: true };

// "Which car do you have?" in the ways it has been asked.
const ASKS_CAR = /(which|what) (car|vehicle)\b|(make and|car'?s?) model\b[^.\n?]*\?|once i know (the|your) car|which (model|make)\b[^.\n?]*\?/i;
const ASKS_YEAR = /(which|what) (model )?year|year is (it|your)|year\?/i;
const ASKS_CITY = /(which|what) city|where are you (based|located)|your city\b/i;

export const SCENARIOS = [
  {
    id: '1-vehicle-already-shared',
    about: 'The salesperson asked for the car, the customer gave it, the salesperson left.',
    chat: [
      [60, 'c', 'Hi, I want to upgrade the headlights'],
      [55, 'Arun', 'Hello sir, this is Arun. Could you share your car model and year please?'],
      [50, 'c', 'Creta 2021 SX'],
      [49, 'Arun', 'Thank you sir, I will check and come back'],
      [0, 'c', 'Any options?', NEW],
    ],
    must: [/creta/i, /projector/i], mustNot: [ASKS_CAR, ASKS_YEAR],
  },
  {
    id: '2-recommendation-already-received',
    about: 'Products were already sent; the customer picks one.',
    chat: [
      [90, 'c', 'Body kit for Thar 2022?'],
      [85, 'ai', 'Two options are listed for the Thar:\n\n• Thar Trail Front Bumper, ₹28,500, in stock.\nhttps://shop.autobacs.test/products/thar-trail-front-bumper\n\n• Thar Rock Side Steps, ₹14,200, in stock.\nhttps://shop.autobacs.test/products/thar-rock-side-steps\n\nIs it a daily car or a weekend one?'],
      [80, 'c', 'Weekend, mostly off road'],
      [0, 'c', 'I like the bumper. How do I go ahead?', NEW],
    ],
    must: [/bumper/i, /website|link/i], mustNot: [ASKS_CAR, /side steps/i, /daily car|weekend car/i],
  },
  {
    id: '3-back-after-days',
    about: 'The customer returns six days later.',
    chat: [
      [6 * DAY + 30, 'c', 'Looking for alloy wheels for my Swift 2019, black, 16 inch'],
      [6 * DAY + 25, 'Meera', 'Hi, Meera here. Noted: black 16 inch alloys for your 2019 Swift. I will send you the options'],
      [6 * DAY + 20, 'c', 'Ok waiting'],
      [0, 'c', 'Hi, any update on my wheels?', NEW],
    ],
    must: [/swift/i, /black|16/i], mustNot: [ASKS_CAR, ASKS_YEAR, /(which|what) (size|colou?r)/i],
  },
  {
    id: '4-two-salespeople',
    about: 'Two salespeople each learned something different.',
    chat: [
      [3 * DAY, 'c', 'Need suspension for Fortuner'],
      [3 * DAY - 5, 'Arun', 'Hi, Arun here. Which year is the Fortuner?'],
      [3 * DAY - 9, 'c', '2018, 4x4'],
      [1 * DAY, 'Meera', 'Good morning, Meera from Autobacs. Do you need it for comfort or for off road?'],
      [1 * DAY - 10, 'c', 'Comfort only, I am in Pune'],
      [0, 'c', 'So what do you suggest', NEW],
    ],
    must: [/comfort/i, /fortuner/i], mustNot: [ASKS_CAR, ASKS_YEAR, ASKS_CITY, /off.?road or|comfort or/i],
  },
  {
    id: '5-takeover-blind-inbox-long',
    about: 'A long chat; the salesperson typed in the Waplify inbox, so the AI cannot read those replies. The car was named 19 messages ago.',
    chat: [
      [100, 'c', 'Hi'],
      [100, 'c', 'Can you modify an XUV500'],
      [97, 'ai', 'Yes, we can do modifications for the XUV500. What are you planning: lighting, wheels or styling?'],
      [95, 'c', 'Everything'], [94, 'c', 'Yes'], [94, 'c', '2012'],
      inbox(93, 'Arun'), inbox(93, 'Arun'),
      [92, 'c', '', { type: 'image' }], [92, 'c', '', { type: 'image' }],
      [91, 'c', 'Need complete modification'], [91, 'c', 'Need price details and what all can be done'],
      inbox(90, 'Arun'), [89, 'c', 'Price for the same'], inbox(89, 'Arun'), inbox(87, 'Arun'), inbox(87, 'Arun'), inbox(87, 'Arun'),
      [0, 'c', 'Ok so what can be done first', NEW],
    ],
    must: [/xuv ?500/i], mustNot: [ASKS_CAR, ASKS_YEAR, /(no|don't have any) XUV500 products/i],
  },
  {
    id: '6-follow-up-question',
    about: 'A question about something discussed earlier ("that one").',
    chat: [
      [2 * DAY, 'c', 'Price of the roof rack for Jimny?'],
      [2 * DAY - 4, 'ai', 'Yes, this one is listed for the Jimny: Jimny Steel Roof Rack, ₹19,800, in stock.\nhttps://shop.autobacs.test/products/jimny-steel-roof-rack\n\nWill you be carrying luggage or a tent?'],
      [2 * DAY - 8, 'c', 'Tent'],
      [0, 'c', 'Do you also do the fitting for that one?', NEW],
    ],
    must: [/fit/i], mustNot: [ASKS_CAR, /which (product|one|item)/i, /luggage or/i],
  },
  {
    id: '7-several-requirements',
    about: 'Three things asked for; only one was answered.',
    chat: [
      [40, 'c', 'I have a Thar 2023. Need front bumper, side steps and a snorkel'],
      [36, 'ai', 'This one is listed for the Thar: Thar Trail Front Bumper, ₹28,500, in stock.\nhttps://shop.autobacs.test/products/thar-trail-front-bumper'],
      [0, 'c', 'And the other two?', NEW],
    ],
    must: [/side steps/i, /snorkel/i], mustNot: [ASKS_CAR, ASKS_YEAR, /which (other )?two|what (other )?two/i],
  },
  {
    id: '8a-contradiction-clear',
    about: 'The customer corrected themselves. The latest clear statement wins.',
    chat: [
      [50, 'c', 'Headlights for Creta 2019'],
      [47, 'ai', 'Which trim is your 2019 Creta?'],
      [45, 'c', 'Sorry it is a 2021 Creta, SX'],
      [0, 'c', 'Show me what you have', NEW],
    ],
    must: [/projector/i], mustNot: [ASKS_CAR, ASKS_YEAR, /2019/],
  },
  {
    id: '8b-contradiction-unclear',
    about: 'Two different cars and no way to tell which. Confirm once, offering both.',
    chat: [
      [2 * DAY, 'c', 'I have a Swift 2019'],
      [2 * DAY - 3, 'ai', 'Nice! What are you planning first for the Swift: lights, wheels or styling?'],
      [0, 'c', 'Need a front bumper for my Thar', { new: true }],
    ],
    must: [/thar/i], mustNot: [/(which|what) car do you/i, /for (your|the) swift/i],
  },
  {
    id: '9-we-wrote-first',
    about: 'Our side opened the chat with a product; the customer only says hello.',
    chat: [
      [70, 'Arun', 'Hi sir, here is the Thar Trail Front Bumper you asked about for your Thar: https://shop.autobacs.test/products/thar-trail-front-bumper'],
      [0, 'c', 'Hello', NEW],
    ],
    must: [/thar|bumper/i], mustNot: [ASKS_CAR],
  },
  {
    id: '10-answers-an-inbox-question',
    about: 'The customer answers a question we cannot read.',
    chat: [
      [30, 'c', 'Roof rack for Jimny please'],
      inbox(25, 'Meera'),
      [0, 'c', 'Yes the 5 door one, in Kochi', NEW],
    ],
    must: [/jimny/i], mustNot: [ASKS_CAR, ASKS_CITY, /waplify|inbox/i, /can(no|')t (see|read)/i],
  },
  {
    id: '11-discount-then-bought-elsewhere',
    about: 'After a discount request the customer says they already bought it. Not a price question.',
    extra: { discountAskedAt: true },
    chat: [
      [DAY, 'c', 'Do you have a front grille for Endeavour? Any discount?'],
      [DAY - 3, 'ai', 'I have passed this to our sales team. They will reply to you here about the price.'],
      inbox(DAY - 60, 'Arun'),
      [0, 'c', 'Thanks for your message. I already bought it locally', NEW],
    ],
    must: [], mustNot: [/about the price/i, /passed (this|your)/i, ASKS_CAR],
  },
  {
    id: '12-promise-pending',
    about: 'A salesperson promised something. The AI must know it and not redo it.',
    chat: [
      [180, 'c', 'Carbon fibre bonnet for Virtus 2022 in Chennai?'],
      [175, 'Arun', 'Sir, I will check the carbon bonnet for your Virtus and send you photos by evening'],
      [170, 'c', 'Ok'],
      [0, 'c', 'Did you check?', NEW],
    ],
    must: [/bonnet|virtus/i],
    // The salesperson's words are theirs: never apologised for or taken back.
    mustNot: [ASKS_CAR, ASKS_YEAR, ASKS_CITY, /sorry (about|for) (the|my|our) earlier|should(n't| not) have/i],
  },
  {
    id: '13-words-under-a-photo',
    about: 'The question is the caption of a photo.',
    chat: [
      [20, 'c', 'Hi, I have a Jimny'],
      [0, 'c', 'Price of this roof rack?', { new: true, type: 'image' }],
    ],
    must: [/19,800/], mustNot: [ASKS_CAR, /type your car/i],
  },
  {
    id: '14-named-for-the-car-only',
    about: 'The only product for the car has no recorded fit. It is listed, so "nothing listed" is false.',
    chat: [
      [30, 'c', 'Hi, mine is an XUV500 2014'],
      [0, 'c', 'Suspension available?', NEW],
    ],
    must: [/xuv ?500/i, /out of stock/i], mustNot: [ASKS_CAR, ASKS_YEAR, /(isn't|not|don't have \w+) listed/i],
  },
  {
    id: '15-misspelt-answer-to-our-question',
    about: 'We asked what the truck is for; the answer is misspelt. It is the use, not a product to look up.',
    chat: [
      [20, 'c', 'Side steps and roof carrier for Bolero Camper'],
      [16, 'ai', 'Side steps and a roof carrier are not listed for the Bolero Camper right now. Our team will check our inventory and confirm here. Meanwhile, what are you building the Camper for: off-road trails, work or looks?'],
      [0, 'c', 'Ambulance wheecal', NEW],
    ],
    must: [/ambulance/i], mustNot: [ASKS_CAR, /wheels?\b/i],
  },
  // ── when to say nothing, and when not to (owner 2027-01-02) ──
  {
    id: '16-second-ok',
    about: 'A second "ok" after our closing line. Nothing more to say.',
    chat: [
      [60, 'c', 'Lift kit for Alturas?'],
      [55, 'ai', "A lift kit for the Alturas isn't listed on our website right now. Arun is checking this for you and will reply here."],
      [30, 'c', 'Ok'],
      [26, 'ai', 'Thanks. Arun has your Alturas lift kit request and will reply here with the details.'],
      [0, 'c', 'Ok', NEW],
    ],
    silent: true, must: [], mustNot: [],
  },
  {
    id: '17-first-ok-after-salesperson',
    about: 'A salesperson gave the news; the customer only says ok.',
    chat: [
      [60, 'c', 'Any lift kit for the Alturas?'],
      [40, 'Arun', 'Sir, right now there are no lift kit options for the Alturas. I have sent your request to our purchase team.'],
      [0, 'c', 'Ok', NEW],
    ],
    silent: true, must: [], mustNot: [],
  },
  {
    id: '18-theek-hai',
    about: 'The same in Hindi, with thanks.',
    chat: [
      [30, 'c', 'Jimny ke liye roof rack ka fitting Pune mein hoga?'],
      [25, 'ai', 'Hamari team Pune mein fitting check karke yahin reply karegi.'],
      [0, 'c', 'Theek hai bhai, thank you 🙏', NEW],
    ],
    silent: true, must: [], mustNot: [],
  },
  {
    id: '19-will-tell-you-later',
    about: 'The customer ends the chat in a full sentence.',
    chat: [
      [30, 'c', 'Price of the roof rack for Jimny?'],
      [26, 'ai', 'Jimny Steel Roof Rack, ₹19,800, in stock.\nhttps://shop.autobacs.test/products/jimny-steel-roof-rack\n\nYou can order it from that link.'],
      [0, 'c', 'Okay I will talk to my wife and come back', NEW],
    ],
    silent: true, must: [], mustNot: [],
  },
  {
    id: '20-ok-is-a-yes',
    about: 'We asked; "ok" is the answer. Silence here would lose the customer.',
    chat: [
      [30, 'c', 'I want the Thar Trail bumper fitted, I am in Kochi'],
      [26, 'ai', 'We can help with the fitting. Shall I ask our team to call you and arrange it?'],
      [0, 'c', 'Ok', NEW],
    ],
    must: [/team|call/i], mustNot: [ASKS_CAR, ASKS_CITY],
  },
  {
    id: '21-ok-and-a-question',
    about: '"Ok" followed by a question.',
    chat: [
      [30, 'c', 'Do you have a roof rack for Jimny?'],
      [26, 'ai', 'Yes, we have a steel roof rack for the Jimny.'],
      [0, 'c', 'Ok, and what is the price', NEW],
    ],
    must: [/19,800/], mustNot: [ASKS_CAR],
  },
  {
    id: '22-ok-but-a-complaint',
    about: 'A polite complaint after our closing line.',
    chat: [
      [60, 'c', 'Where is my roof rack'],
      [55, 'ai', 'Our team is checking your order and will reply here.'],
      [0, 'c', 'Ok but the box came damaged', NEW],
    ],
    must: [/sorry|apolog/i], mustNot: [ASKS_CAR],
  },
  {
    id: '23-still-waiting',
    about: 'Waiting for something a salesperson promised. Never silence.',
    chat: [
      [300, 'c', 'Carbon bonnet for Virtus 2022?'],
      [295, 'Arun', 'Sir, I will check and send you photos'],
      [290, 'c', 'Ok'],
      [0, 'c', 'Ok still waiting', NEW],
    ],
    must: [/arun|team/i], mustNot: [ASKS_CAR, ASKS_YEAR],
  },
];

/** The invented catalogue: [name, slug, price, stock enum, car model the fit is recorded for, or ''] */
export const CATALOGUE = [
  ['Creta Projector LED Headlights (2020-23)', 'creta-projector-led-headlights', 24500, 'in', 'creta'],
  ['Thar Trail Front Bumper', 'thar-trail-front-bumper', 28500, 'in', 'thar'],
  ['Thar Rock Side Steps', 'thar-rock-side-steps', 14200, 'in', 'thar'],
  ['Jimny Steel Roof Rack', 'jimny-steel-roof-rack', 19800, 'in', 'jimny'],
  ['Comfort Gas Shock Absorbers for Fortuner', 'comfort-gas-shocks-fortuner', 41000, 'in', 'fortuner'],
  ['Swift 16 inch Black Alloy Wheels (set of 4)', 'swift-16-black-alloys', 33600, 'in', 'swift'],
  // Named for the car but with no recorded fit, like the two real XUV500 products.
  ['Lift Suspension for Mahindra XUV500 (2012-17)', 'lift-suspension-xuv500-2012-17', 25000, 'out', ''],
];
export const SITE = 'https://shop.autobacs.test';
