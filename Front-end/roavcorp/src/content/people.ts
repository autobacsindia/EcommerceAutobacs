/**
 * Leadership. Same people and photos as the Roavion group site.
 * Photos: 4:5 portrait, 800×1000 JPEG in /public/people/.
 */

export interface Person {
  slug: string;
  name: string;
  role: string;
  focus: string;
  bio: string;
  photo: string;
}

export const PEOPLE: Person[] = [
  {
    slug: 'sachin-thankaraj',
    name: 'Sachin Thankaraj',
    role: 'Founding Director',
    focus: 'Strategy, brands, partnerships',
    bio: "Founded Autobacs India and built it into the Roavion group. Sets the group's direction and approves every major decision on products, partnerships and growth.",
    photo: '/people/sachin-thankaraj.jpg',
  },
  {
    slug: 'pathumwadee-manu',
    name: 'Pathumwadee Manu',
    role: 'Executive Director',
    focus: 'Global sourcing, people, operations',
    bio: 'Leads global sourcing partnerships, people systems and internal operations, building the policies and training that let the team scale.',
    photo: '/people/pathumwadee-manu.jpg',
  },
  {
    slug: 'herald-winston-pottipati',
    name: 'Herald Winston Pottipati',
    role: 'Executive Officer',
    focus: 'Operations, go-to-market, growth',
    bio: 'Runs how the company operates day to day: SOPs, go-to-market, sales structure and the order flow that connects every team.',
    photo: '/people/herald-winston-pottipati.jpg',
  },
  {
    slug: 'shyamnadh-r',
    name: 'Shyamnadh R',
    role: 'Senior Procurement Manager',
    focus: 'Sourcing, imports, vendors',
    bio: 'Runs procurement, imports and supplier management, so the products customers order are bought at the right cost and arrive on time.',
    photo: '/people/shyamnadh-r.jpg',
  },
];
