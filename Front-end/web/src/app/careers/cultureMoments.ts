/**
 * "Life at Autobacs" — the culture section on /careers.
 *
 * This is the ONE file to edit when real team photos arrive. For each moment,
 * drop the photo into `public/images/careers/` and set `image`, e.g.
 *
 *   image: { src: '/images/careers/onam-sadhya.webp', alt: 'The team at Onam sadhya' },
 *
 * Until a moment has a photo it shows a coloured card with its emoji, so the
 * section never looks broken. Keep copy honest and generic — no invented
 * numbers, no quotes put in a real person's mouth.
 */

export interface CultureImage {
  /** Path under /public (or an allowlisted remote host in next.config.ts). */
  src: string;
  /** Describe the people/scene, for screen readers and SEO. */
  alt: string;
}

export interface CultureMoment {
  id: string;
  /** Small label above the title, e.g. the month or the kind of moment. */
  when: string;
  title: string;
  blurb: string;
  /** Shown on the placeholder card until a real photo is added. */
  emoji: string;
  /** Placeholder background: [from, to] CSS colours. */
  tint: [string, string];
  image?: CultureImage;
}

export interface CultureValue {
  title: string;
  body: string;
}

export const CULTURE_INTRO = {
  eyebrow: 'Life at Autobacs',
  heading: 'NOT JUST A COMPANY.',
  lead:
    'We work hard on serious things — real customers, real cars, real money. ' +
    'And we make a point of enjoying the people we do it with. Here is what a year with us looks like.',
};

export const CULTURE_MOMENTS: CultureMoment[] = [
  {
    id: 'christmas',
    when: 'December',
    title: 'Christmas at the office',
    blurb: 'Lights up, Secret Santa gifts swapped, cake cut together — and the website gets its own festive makeover too.',
    emoji: '🎄',
    tint: ['#e8f3ec', '#cfe6d8'],
  },
  {
    id: 'onam',
    when: 'Onam',
    title: 'Onam sadhya & pookalam',
    blurb: 'The whole team in traditional wear, a flower carpet at the door and a full sadhya on banana leaf.',
    emoji: '🌼',
    tint: ['#fff6dc', '#ffe7a8'],
  },
  {
    id: 'black-friday',
    when: 'November',
    title: 'The Black Friday rush',
    blurb: 'Our busiest week. Orders flying, everyone pitching in to pack and ship — and a proper celebration once it is done.',
    emoji: '⚡',
    tint: ['#e9ecef', '#cfd5da'],
  },
  {
    id: 'team-lunches',
    when: 'Every month',
    title: 'Team lunches',
    blurb: 'Sales, ops, accounts and tech at one table. Good food is how most of our best ideas get started.',
    emoji: '🍛',
    tint: ['#fdeee6', '#f8d3bf'],
  },
  {
    id: 'birthdays',
    when: 'All year',
    title: 'Birthdays, every one of them',
    blurb: 'Nobody’s birthday goes unnoticed. There is always cake, and usually some very bad singing.',
    emoji: '🎂',
    tint: ['#f3e9f7', '#e2cdec'],
  },
  {
    id: 'launch-days',
    when: 'Launch days',
    title: 'Shipping new things',
    blurb: 'A new brand on the shelf, a new feature on the site, a new app — we stop and celebrate the wins together.',
    emoji: '🚀',
    tint: ['#e6f0fb', '#c9ddf3'],
  },
];

export const CULTURE_VALUES: CultureValue[] = [
  { title: 'Serious about the work', body: 'Customers trust us with their cars. We hold a high bar and own our mistakes.' },
  { title: 'Never too serious', body: 'Jokes in the group chat, festivals in the office, and no one hiding behind a title.' },
  { title: 'One team', body: 'When it gets busy, everyone helps — whatever the job description says.' },
  { title: 'Grow fast', body: 'You will learn more in a year here than in three somewhere quieter.' },
];
