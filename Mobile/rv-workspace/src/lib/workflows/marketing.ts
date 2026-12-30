// COPY of Front-end/web/src/lib/workflows/marketing.ts. Change that file, then copy it here; tests/workflows.test.ts fails when they differ.
/** Marketing's guides. Checked on 2026-12-27 against the catalogue, coupon, campaign, spin, QR, festival and review services. */
import type { Audience, Workflow } from './types';

const ALL: Audience[] = [{ team: 'marketing' }];
const HEAD: Audience[] = [{ team: 'marketing', only: 'head' }];
const DAILY = 'Check every day';
const CATALOGUE = 'Products on the website';
const OFFERS = 'Offers';
const CONTENT = 'Content';
const HEAD_WORK = 'For the Marketing head';

const at = (slug: string, label: string) => ({ href: `/team/marketing/${slug}`, label });
const PROD = at('products', 'Products');
const ORD = at('orders', 'Orders');
const LEADS = at('leads', 'Leads');
const COUP = at('coupons', 'Coupons');
const QR = at('qr-campaigns', 'QR coupons');
const CAMP = at('campaigns', 'Campaigns');
const SPIN = at('spin', 'Spin to win');
const BAN = at('promo-banners', 'Promo banners');
const FEST = at('festival-theme', 'Festival theme');
const BLOG = at('blog', 'Blog & media');
const SEO = at('seo', 'Page SEO');
const DM = at('instagram-autodm', 'Instagram auto-DM');
const DEC = { href: '/team/decisions', label: 'Customer decisions' };
const META = { href: '/team/meta-leads', label: 'Meta leads' };
const CLAIMS = { href: '/team/order-claims', label: 'Claimed website orders' };
const REV = { href: '/team/google-reviews', label: 'Google reviews' };
const CHAT = { href: '/team/chat', label: 'Team chat' };

const LIVE_AT_ONCE = 'Customers see it as soon as you save. Nobody approves it after you, so check it twice.';

export const MARKETING_WORKFLOWS: Workflow[] = [
  {
    id: 'daily-website-check', title: 'Do the daily website check', group: DAILY, icon: 'eye', for: ALL, page: '/team/marketing/customer-messages',
    summary: 'Three short looks that find problems before customers call.',
    keywords: 'errors messages failed email whatsapp morning',
    steps: [
      { title: 'Did messages go out?', icon: 'mail', link: at('customer-messages', 'Messages sent to customers'), do: ['Open **Messages sent to customers** and press **Failed today**.'], notes: [{ kind: 'rule', text: 'You can only read here. If many messages failed today, tell the admin at once.' }] },
      { title: 'Any website errors?', icon: 'bug', link: at('site-errors', 'Website errors'), do: ['Open **Website errors** and look at **Open**. You see payment, checkout and careers problems.', 'If one stops customers from buying, tell the Developer team in chat.'], notes: [{ kind: 'stop', text: 'Only the Developer team and the admin can mark an error as solved.' }] },
      { title: 'Look at the website', icon: 'globe', link: BAN, do: ['Open the home page on your phone. Check that the banners and prices are right.'] },
    ],
  },
  {
    id: 'work-website-leads', title: 'Handle a website lead', group: DAILY, icon: 'inbox', for: ALL, page: '/team/marketing/leads',
    summary: 'People who asked something on the website.',
    keywords: 'lead assign contact won lost release sales',
    steps: [
      { title: 'Open Leads', icon: 'inbox', link: LEADS, do: ['Open **Leads** and find the new ones.'], notes: [{ kind: 'time', text: 'A new lead should be taken within 2 office hours.' }] },
      { title: 'Give it to a seller', icon: 'user', link: LEADS, do: ['Assign it to a person in GTM, or tell them in Team chat that it is free. They normally pick their own.'] },
      { title: 'Spoke to them yourself?', icon: 'phone', link: LEADS, do: ['Press **Log a contact**, choose call, email or note, and save it.'] },
      { title: 'Close it', icon: 'check', link: LEADS, do: ['If they will not buy, mark it lost. It turns to won by itself when their order is paid.', 'If you cannot continue, press **Release**.'] },
    ],
  },
  {
    id: 'consultation-requests', title: 'Answer a consultation request', group: DAILY, icon: 'phone', for: ALL, page: '/team/marketing/consultation',
    summary: 'A customer asked us to call and advise.',
    keywords: 'consultation call back advice',
    steps: [
      { title: 'Open Consultations', icon: 'inbox', link: at('consultation', 'Consultations'), do: ['Look for the ones marked New.'], notes: [{ kind: 'tip', text: 'There is no time limit in the system, so nobody reminds you. Check every morning.' }] },
      { title: 'Call the customer', icon: 'phone', link: at('consultation', 'Consultations'), do: ['Ask for the car and what they want. Then set it to Contacted.'] },
      { title: 'Finish it', icon: 'check', link: at('consultation', 'Consultations'), do: ['Set it to Completed. If they want to buy, tell GTM.'] },
    ],
  },
  {
    id: 'instagram-auto-dm', title: 'Set up an Instagram auto-DM', group: DAILY, icon: 'send', for: ALL, page: '/team/marketing/instagram-autodm',
    summary: 'Someone comments a word, and gets a message by itself.',
    keywords: 'instagram comment keyword dm rule reel',
    steps: [
      { title: 'Make a rule', icon: 'plus', link: DM, do: ['Open **Instagram auto-DM** and press **New rule**.', 'Type the keyword, for example PRICE, and choose all posts or only some.'] },
      { title: 'Write the message', icon: 'edit', link: DM, do: ['Keep it short and polite. Add a link to the product.', 'Press **Create rule**.'] },
      { title: 'Test it', icon: 'phone', link: DM, do: ['Comment the word from another account and check that the message arrives.'], notes: [{ kind: 'rule', text: 'One message for each comment. The person also becomes a free lead for GTM.' }] },
      { title: 'Watch and stop', icon: 'pause', link: DM, do: ['Look at **DMs sent**. When the offer ends, switch the rule off.'], notes: [{ kind: 'stop', text: 'A rule cannot be deleted, only switched off.' }] },
    ],
  },
  {
    id: 'read-and-export-orders', title: 'Look up or export orders', group: DAILY, icon: 'cart', for: ALL, page: '/team/marketing/orders',
    summary: 'To answer a question or make a report.',
    keywords: 'order export excel csv report',
    steps: [
      { title: 'Find the order', icon: 'search', link: ORD, do: ['Open **Orders** and search by number or name.'] },
      { title: 'Read it', icon: 'eye', link: ORD, do: ['Open it to see the items and where it is.'], notes: [{ kind: 'stop', text: 'You cannot change, cancel or refund an order.' }] },
      { title: 'Export a list', icon: 'file', link: ORD, do: ['Press **Export** and pick the dates.'], notes: [{ kind: 'rule', text: 'One file can cover 366 days at most. It holds customer details, so do not share it outside.' }] },
    ],
  },

  {
    id: 'add-or-edit-product', title: 'Add or change a product', group: CATALOGUE, icon: 'box', for: ALL, page: '/team/marketing/products',
    summary: 'From an empty form to a page customers can buy from.',
    keywords: 'product price image stock variant description listing',
    steps: [
      { title: 'Search first', icon: 'search', link: PROD, do: ['Open **Products** and check that we do not have it already.'] },
      { title: 'Open the form', icon: 'plus', link: PROD, do: ['Press **Add Product**, or open one to edit it.'] },
      { title: 'Fill it well', icon: 'edit', link: PROD, do: ['Name, description, brand, category and the vehicles it fits.', 'Add clear photos. The first one is the main one.'] },
      { title: 'Set price and stock', icon: 'tag', link: PROD, do: ['Type the price. Choose the stock label.'], screen: { title: 'Stock Status', items: ['*In Stock', 'Low Stock', 'Out of Stock', 'On Backorder'] }, notes: [{ kind: 'rule', text: 'Stock is a label you choose. Orders do not count it down, so ask Procurement when you are not sure.' }] },
      { title: 'Save and look', icon: 'globe', link: PROD, do: ['Save it, then open the product page on your phone and check it.'], notes: [{ kind: 'rule', text: LIVE_AT_ONCE }, { kind: 'stop', text: 'Only the admin can delete a product. To hide one, turn off **Active**.' }] },
    ],
  },
  {
    id: 'brands-categories-vehicles', title: 'Add a brand, category or vehicle', group: CATALOGUE, icon: 'car', for: ALL, page: '/team/marketing/brands',
    summary: 'The groups customers use to find products.',
    keywords: 'brand category hub subcategory vehicle model fitment',
    steps: [
      { title: 'Choose what is missing', icon: 'decide', link: at('categories', 'Categories'), do: ['Search first, also among the inactive ones.'], choices: [{ when: 'A maker, like a tyre company', then: 'Open **Brands** and press **Add Brand**.' }, { when: 'A kind of product', then: 'Open **Categories** and press **Add Category**.' }, { when: 'A car model', then: 'Open **Vehicles** and press **Add Vehicle**.' }] },
      { title: 'Fill and save', icon: 'edit', link: at('brands', 'Brands'), do: ['Add the name, picture and short text.'], notes: [{ kind: 'rule', text: 'Categories have two levels only: a main one and one below it.' }] },
      { title: 'Join the products', icon: 'box', link: at('vehicles', 'Vehicles'), do: ['For a vehicle, press the box icon in its row and tick what fits.'] },
      { title: 'Hide an old one', icon: 'pause', link: at('brands', 'Brands'), do: ['Switch it off. Customers no longer see it.'], notes: [{ kind: 'stop', text: 'Only the admin can delete.' }] },
    ],
  },

  {
    id: 'create-a-coupon', title: 'Create a coupon', group: OFFERS, icon: 'coupon', for: ALL, page: '/team/marketing/coupons',
    summary: 'A code customers type at checkout.',
    keywords: 'coupon discount code percent expiry limit',
    steps: [
      { title: 'Plan it', icon: 'list', link: COUP, do: ['Write down: who is it for, how much, until when, and how many times.'], notes: [{ kind: 'tip', text: 'The system does not stop a coupon that is too big. Ask your head before you go above 10%.' }] },
      { title: 'Make it', icon: 'plus', link: COUP, do: ['Open **Coupons** and press **New Coupon**. Type the code and the discount.'] },
      { title: 'Set the limits', icon: 'shield', link: COUP, do: ['Always fill the largest discount in rupees, the smallest order, the end date and the total uses.'] },
      { title: 'Test it', icon: 'cart', link: COUP, do: ['Put a product in the cart on the website and try the code. Do not pay.'], notes: [{ kind: 'rule', text: 'Business (B2B) customers cannot use coupons.' }] },
      { title: 'Stop it', icon: 'pause', link: COUP, do: ['Turn off **Active** when the offer is over.'] },
    ],
  },
  {
    id: 'run-qr-coupons', title: 'Run the QR coupons', group: OFFERS, icon: 'qr', for: ALL, page: '/team/marketing/qr-campaigns',
    summary: 'People scan our QR and get their own gift coupon.',
    keywords: 'qr code scan coupon gift poster',
    steps: [
      { title: 'Create a draft', icon: 'plus', link: QR, do: ['Open **QR coupons** and press **New campaign**.', 'Fill the name, the last day, how many coupons, and the headline.'], notes: [{ kind: 'stop', text: 'Never tell customers the percentages, on a poster or in a chat.' }] },
      { title: 'Go live', icon: 'rocket', link: QR, do: ['Press **Go live**. People can now get coupons.'] },
      { title: 'Share the QR', icon: 'image', link: QR, do: ['Download the QR for print, or press **Copy link** for each place, like Instagram.', 'Scan the printed QR yourself before you hang it up.'] },
      { title: 'Watch it', icon: 'chart', link: QR, do: ['Look at **Results** and **People**. Each person is also a free lead for GTM.'], notes: [{ kind: 'rule', text: 'One coupon for each person, ever. It works on orders of ₹25,000 or more, and only when they are signed in with the same email.' }] },
      { title: 'Pause or stop', icon: 'pause', link: QR, do: ['Choose carefully.'], choices: [{ when: '**Pause**', then: 'No new coupons. The ones people have still work.' }, { when: '**Stop all coupons**', then: 'The ones people already have stop too.' }] },
    ],
  },
  {
    id: 'run-a-campaign', title: 'Run a discount campaign', group: OFFERS, icon: 'megaphone', for: ALL, page: '/team/marketing/campaigns',
    summary: 'Bigger cart, bigger discount. For everyone or invited people.',
    keywords: 'campaign tier invited customers audience calculator',
    steps: [
      { title: 'Open the campaign', icon: 'megaphone', link: CAMP, do: ['Open **Campaigns** and choose one.'] },
      { title: 'Set the discount', icon: 'tag', link: CAMP, do: ['Add discount tiers by cart size, or tiers by product. Not both.'] },
      { title: 'Set the limits', icon: 'shield', link: CAMP, do: ['Fill the most one order can save, how many times it works, and the dates.', 'Choose everyone or **Invited customers only**.'], notes: [{ kind: 'rule', text: 'A campaign for everyone must have a limit.' }] },
      { title: 'Try the Calculator', icon: 'calculator', link: CAMP, do: ['Press **Calculator** and test a small, a middle and a big cart.'] },
      { title: 'Go live, then turn off', icon: 'rocket', link: CAMP, do: ['Go back to the **Campaigns** list and press **Go live**. When it is over, press **Turn off** there.'], notes: [{ kind: 'rule', text: 'If something is missing, the system refuses and tells you what.' }] },
    ],
  },
  {
    id: 'festival-offer', title: 'Start a festival offer', group: OFFERS, icon: 'gift', for: ALL, page: '/team/marketing/festival-theme',
    summary: 'The look of the website and the prices are two different switches.',
    keywords: 'diwali christmas black friday theme banner discount price',
    steps: [
      { title: 'Agree with your head', icon: 'users', link: CHAT, do: ['Fix the dates, the banner and if prices change.'] },
      { title: 'Turn on the look', icon: 'star', link: FEST, do: ['Open **Festival theme**, switch it on, choose the festival and dates, and save.'], notes: [{ kind: 'rule', text: 'This changes only colours and pictures. No price changes.' }] },
      { title: 'Turn on the prices', icon: 'tag', link: FEST, do: ['On the same page, go to **Diwali discount (prices)**. Set the dates and press **Save discount**.'], notes: [{ kind: 'stop', text: 'This changes real prices on the whole website. Nobody approves it after you. Do it only after your head said yes.' }] },
      { title: 'Add a banner', icon: 'image', link: BAN, do: ['Open **Promo banners** and create a banner with the picture, the link and the dates.'], notes: [{ kind: 'rule', text: 'It starts and ends by itself on the dates you set.' }] },
      { title: 'Check when it ends', icon: 'check', link: FEST, do: ['On the last day, look at the website: the theme, the prices and the banner should be back to normal.'] },
    ],
  },
  {
    id: 'spin-to-win', title: 'Run Spin to win', group: OFFERS, icon: 'trophy', for: ALL, page: '/team/marketing/spin',
    summary: 'Customers spin a wheel and win a gift with the order.',
    keywords: 'wheel prize game gift win rate',
    steps: [
      { title: 'Create a draft', icon: 'plus', link: SPIN, do: ['Open **Spin to win** and make a new campaign. Set the chance to win, the smallest order and the spins for each customer.'] },
      { title: 'Add the prizes', icon: 'gift', link: SPIN, do: ['First the guaranteed prize, which never runs out. Then the real prizes with the true number we have.'], notes: [{ kind: 'rule', text: 'A prize goes in the box with the order, so check with Procurement that we really have it.' }] },
      { title: 'Preview it', icon: 'eye', link: SPIN, do: ['Press **Preview wheel** and look at it on your phone.'] },
      { title: 'Publish', icon: 'rocket', link: SPIN, do: ['Publish it. The system checks everything and lists what is missing.'] },
      { title: 'Switch it off', icon: 'pause', link: SPIN, do: ['Switch it off when it is over. For the next time use **Clone for next window**.'] },
    ],
  },

  {
    id: 'publish-a-blog-post', title: 'Publish a blog post', group: CONTENT, icon: 'edit', for: ALL, page: '/team/marketing/blog',
    summary: 'Write, check, publish.',
    keywords: 'blog article image video comment media',
    steps: [
      { title: 'Write a draft', icon: 'edit', link: BLOG, do: ['Open **Blog & media** and press **New Post**. Keep it as a draft while you write.'] },
      { title: 'Add pictures', icon: 'image', link: BLOG, do: ['Use our own photos. Add links to the products you write about.'] },
      { title: 'Let someone read it', icon: 'users', link: CHAT, do: ['Ask one person to check the facts and the spelling.'] },
      { title: 'Publish', icon: 'globe', link: BLOG, do: ['Set it to Published and save. Open it on the website once.'] },
      { title: 'Check the comments', icon: 'chat', link: BLOG, do: ['Under **Comments**, approve the good ones and hide spam.'], notes: [{ kind: 'stop', text: 'Only the admin can delete posts, images and videos.' }] },
    ],
  },
  {
    id: 'improve-google-text', title: 'Improve how a page looks in Google', group: CONTENT, icon: 'search', for: ALL, page: '/team/marketing/seo',
    summary: 'The title and text people see in the search results.',
    keywords: 'seo title description google search meta sitemap',
    steps: [
      { title: 'Choose the page', icon: 'list', link: SEO, do: ['Open **Page SEO** and press **Edit** on the page.', 'For a product, brand or category, use the SEO box in its own form.'] },
      { title: 'Write title and text', icon: 'edit', link: SEO, do: ['Say what it is and for which car, in simple words. Then save.'], notes: [{ kind: 'rule', text: 'Your text replaces the automatic one. Empty it, and the automatic one comes back.' }] },
      { title: 'Be careful with hiding', icon: 'warn', link: SEO, do: ['Hide a page from Google only if you are sure.'], notes: [{ kind: 'stop', text: 'A hidden page disappears from the Google results.' }] },
    ],
  },

  {
    id: 'website-order-decision', title: 'Item out of stock: call the customer', group: HEAD_WORK, icon: 'phone', for: HEAD, page: '/team/decisions',
    summary: 'For website orders, which have no seller.',
    keywords: 'customer decisions wait refund out of stock head',
    steps: [
      { title: 'Procurement marks it', icon: 'box', by: 'Procurement', do: ['They could not get the item.'] },
      { title: 'Open Customer decisions', icon: 'inbox', link: DEC, do: ['Open **Customer decisions** and choose the order.'], notes: [{ kind: 'time', text: 'Call within 4 office hours.' }] },
      { title: 'Call and record', icon: 'phone', link: DEC, do: ['Explain, say sorry, and press the answer.'], choices: [{ when: '**Customer will wait**', then: 'Procurement tries again.' }, { when: '**Customer wants refund**', then: 'Accounts approves it and the money goes back.' }] },
      { title: 'Follow it', icon: 'eye', link: { href: '/team/returns', label: 'Returns' }, do: ['Tell the customer when it is done. Under **Returns** you can also follow returns of website orders.'], notes: [{ kind: 'stop', text: 'You cannot approve a return or send a refund.' }] },
    ],
  },
  {
    id: 'check-google-reviews', title: 'Check Google review screenshots', group: HEAD_WORK, icon: 'star', for: HEAD, page: '/team/google-reviews',
    summary: 'GTM sends proof. You give the points.',
    keywords: 'review verify points reject screenshot head',
    steps: [
      { title: 'GTM sends it', icon: 'image', by: 'GTM', do: ['They add the screenshot, the customer and the stars.'] },
      { title: 'Open what waits', icon: 'inbox', link: REV, do: ['Open **Google reviews** and press **Check** on one.'] },
      { title: 'Compare with Google', icon: 'search', link: REV, do: ['Find the same review on our Google page. Same name, same stars?'] },
      { title: 'Decide', icon: 'decide', link: REV, do: ['Press **Verify and add points**, or **Reject** with a reason.'], notes: [{ kind: 'rule', text: 'The points shown are a suggestion from the admin’s rules. You can take them back later with **Unverify**.' }] },
    ],
  },
  {
    id: 'check-order-claims', title: 'Check website orders GTM claims', group: HEAD_WORK, icon: 'phone', for: HEAD, page: '/team/order-claims',
    summary: 'A salesperson helped by phone. You decide who gets the points.',
    keywords: 'claim website order points approve reject sold by head',
    steps: [
      { title: 'Open what waits', icon: 'inbox', link: CLAIMS, do: ['Open **Claimed website orders** and press **Check** on one.'] },
      { title: 'Choose the order', icon: 'search', link: CLAIMS, do: ['The matching order shows with its points. If it is missing or wrong, search by order ID or phone.'] },
      { title: 'Decide', icon: 'decide', link: CLAIMS, do: ['Press **Approve**, or **Reject** with a reason. The salesperson sees the reason.'], notes: [{ kind: 'rule', text: 'You do not type the points. They come from the order, by the same rules as any sale.' }] },
    ],
  },
  {
    id: 'watch-meta-leads', title: 'Watch the Meta leads', group: HEAD_WORK, icon: 'megaphone', for: HEAD, page: '/team/meta-leads',
    summary: 'Your ads bring them. See if GTM follows up in time.',
    keywords: 'facebook instagram ads overdue explanation head',
    steps: [
      { title: 'Look at the activity', icon: 'chart', link: META, do: ['Open **Meta leads** and read **Team activity**: overdue, on time, open questions.'], notes: [{ kind: 'time', text: 'You get an alert when a follow-up is 24 hours late.' }] },
      { title: 'Ask why', icon: 'chat', link: META, do: ['On a late lead press **Ask for explanation**. The seller must answer.'] },
      { title: 'Correct the details', icon: 'edit', link: META, do: ['Press **Edit details** if the name or number is wrong. The Google Sheet changes too.'], notes: [{ kind: 'stop', text: 'You cannot take a lead or save a follow-up. That is GTM’s work.' }] },
      { title: 'Improve the ads', icon: 'target', link: META, do: ['Many leads “Not interested”? Change the ad’s text or audience.'] },
    ],
  },
  {
    id: 'record-money-received', title: 'Record extra money received', group: HEAD_WORK, icon: 'wallet', for: HEAD, page: '/team/marketing/orders',
    summary: 'For money that already moved, not for new payments.',
    keywords: 'extra received refund razorpay check mark refunded head',
    steps: [
      { title: 'Which one is it?', icon: 'decide', link: ORD, do: ['Look at what really happened.'], choices: [{ when: 'The customer paid us extra', then: 'Open the order and press **Record money already received**.' }, { when: 'We already sent a refund by hand', then: 'Tell Accounts the order number, the amount and the reference. They record it.' }] },
      { title: 'Add the proof', icon: 'upload', link: ORD, do: ['Type the amount, date and reason, and add the screenshot.'], notes: [{ kind: 'rule', text: 'It counts at once. The customer sees the reason you write.' }] },
      { title: 'Check the list', icon: 'list', link: at('extra-received', 'Extra payments received'), do: ['Open **Extra payments received** to see all entries. To fix a wrong one, open its order and press **Edit**, or void it with a reason.'], notes: [{ kind: 'stop', text: 'You cannot send a refund yourself. Accounts or the admin does.' }] },
    ],
  },
];
