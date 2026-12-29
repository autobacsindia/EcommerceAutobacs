/**
 * Everything the site says about the company lives in this folder.
 * To change an email, phone number or link, edit it here; every page picks it up.
 */

export const SITE = {
  name: 'Roavcorp',
  url: 'https://roavcorp.com',
  parent: 'Roavion',
  parentUrl: 'https://roavion.com',
  legalName: 'Roavion Automotive Private Limited',
  tagline: 'Technology for the automotive aftermarket.',
  description:
    'Roavcorp is the technology company of the Roavion group. We build the software that automotive brands, suppliers, warehouses and installers run on.',
  city: 'Kochi, Kerala, India',
  address: '9th Floor, Jomer Symphony, Vyttila, Kochi, Kerala, India',
  hours: 'Monday to Saturday, 10:00 – 18:00 IST',
  /** Roavcorp mailboxes don't exist yet, so these use the group's Roavion addresses. */
  emails: {
    general: 'info@roavion.com',
    investors: 'info@roavion.com',
    press: 'info@roavion.com',
    careers: 'careers@roavion.com',
  },
  phone: { display: '+91 98952 57905', tel: '+919895257905', whatsapp: 'https://wa.me/919895257905' },
  linkedin: 'https://www.linkedin.com/company/roavion',
  links: {
    careers: 'https://www.autobacsindia.com/careers',
    press: 'https://www.autobacsindia.com/media',
    news: 'https://roavion.com/news',
    autobacs: 'https://www.autobacsindia.com',
  },
} as const;

export const NAV = [
  { href: '/about', label: 'About' },
  { href: '/brands', label: 'Brands' },
  { href: '/leadership', label: 'Leadership' },
  { href: '/careers', label: 'Careers' },
  { href: '/press', label: 'Press' },
  { href: '/investors', label: 'Investors' },
] as const;

/** Who we build for. */
export const AUDIENCES = [
  { title: 'Automotive brands', line: 'Online stores, catalogues and apps that sell and explain your products properly.' },
  { title: 'Suppliers & distributors', line: 'Order intake, quotes, credit and dues in one place instead of spreadsheets and calls.' },
  { title: 'Warehouses', line: 'Stock, picking, dispatch and courier tracking that the whole team can see live.' },
  { title: 'Dealers & installers', line: 'Bookings, job cards and fitment details, so every product is fitted to one standard.' },
] as const;

/** What we build. Each item is something already running in production for Autobacs India. */
export const CAPABILITIES = [
  {
    title: 'Commerce platforms',
    line: 'Fast online stores with search, vehicle fitment, checkout, payments and order tracking.',
  },
  {
    title: 'Mobile apps',
    line: 'Customer, staff and partner apps for Android and iPhone, built on one shared system.',
  },
  {
    title: 'Order & logistics systems',
    line: 'One order flow across sales, procurement, operations and installers, with pin-code and weight-based shipping.',
  },
  {
    title: 'AI calling & WhatsApp',
    line: 'AI-assisted calling, WhatsApp order updates and support that keep customers informed without them asking.',
  },
  {
    title: 'Team workspaces',
    line: 'Tasks, approvals, attendance, HR and accounts for the people who run the business every day.',
  },
  {
    title: 'Supplier & partner portals',
    line: 'Enquiries, purchase orders, credit and payments shared with the companies you buy from.',
  },
] as const;

/** Our own work: the Autobacs India platform. Figures match the Roavion group site. */
export const CASE_STUDY = {
  name: 'Autobacs India',
  url: 'https://www.autobacsindia.com',
  summary:
    "India's premium store for car aftermarket parts runs entirely on software built by Roavcorp: the website, the customer app, and every staff and partner tool behind each order.",
  stats: [
    { value: '940+', label: 'products online' },
    { value: '35+', label: 'global brands' },
    { value: '45+', label: 'installation partners' },
    { value: 'All India', label: 'delivery coverage' },
  ],
  built: [
    'Online store and customer app',
    'Checkout, payments and order tracking',
    'Staff panel for sales, operations, procurement and accounts',
    'Supplier and installer partner apps',
    'WhatsApp updates and AI-assisted calling',
  ],
} as const;

/** The parent company. Investors and shareholders deal with it. */
export const PARENT = {
  name: 'Roavion',
  role: 'The parent company',
  line: 'Roavion Automotive Private Limited owns the group’s three companies and is where investors and shareholders deal with us.',
  url: 'https://roavion.com',
} as const;

/** Roavion's three companies. `self` marks Roavcorp's own card. */
export const GROUP = [
  {
    name: 'Autobacs India',
    role: 'The online store',
    line: 'India’s premium online store for car aftermarket parts, with fitting by partner installers across the country.',
    url: 'https://www.autobacsindia.com',
    self: false,
  },
  {
    name: 'Roav4x4',
    role: 'Our 4x4 product line',
    line: 'Our own 4x4 products, designed and manufactured by Roavion and sold through Autobacs India.',
    url: null,
    self: false,
  },
  {
    name: 'Roavcorp',
    role: 'Technology',
    line: 'A technology company providing tech solutions to the automotive industry: Sprocket AI, Rexa AI, our CRM and our marketplace.',
    url: null,
    self: true,
  },
] as const;

/**
 * Our marketplace: a trade platform for automotive stock, in development.
 * Its name stays off the site until launch; only the idea is public, not the full plan.
 */
export const MARKETPLACE = {
  title: 'Our marketplace: a trade platform for automotive stock.',
  intro:
    'Warehouses and distributors list the stock they want to move, including whole inventories they want to clear. Stores and sellers source from it to sell on their own channels, without holding the stock themselves.',
  points: [
    { title: 'Move stock faster', line: 'Warehouses reach many buyers at once instead of calling them one by one.' },
    { title: 'Sell without holding stock', line: 'Sellers list products on their own stores and source them when an order comes in.' },
    { title: 'Verified listings', line: 'Badges mark checked products and trusted suppliers, so buyers know what they are getting.' },
    { title: 'Plans for suppliers', line: 'Supplier plans with options to give selected products more visibility in search.' },
  ],
} as const;

/** Roavcorp products besides the marketplace. All three already run at Autobacs India. */
export const PRODUCTS = [
  {
    name: 'Sprocket AI',
    kind: 'AI assistant for teams',
    line: 'Answers staff questions about orders, tasks and the day ahead, right inside the tools the team already uses.',
  },
  {
    name: 'Rexa AI',
    kind: 'AI assistant for customers',
    line: 'Replies to customers on WhatsApp and the website, day and night, and hands over to a person when it should.',
  },
  {
    name: 'CRM',
    kind: 'Staff panel',
    line: 'One workspace for sales, operations, procurement and accounts to run every order, from enquiry to delivery.',
  },
] as const;
