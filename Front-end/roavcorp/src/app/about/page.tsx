import { GroupCards } from '@/components/GroupCards';
import { Arrow, Button, Eyebrow, PageHero, Section } from '@/components/ui';
import { SITE } from '@/content/site';
import { pageMeta } from '@/lib/meta';

export const metadata = pageMeta('/about', 'About', `${SITE.name} is the technology company of the ${SITE.parent} group, based in Kochi, India.`);

const PRINCIPLES = [
  { title: 'Built from the shop floor', line: 'Every tool we make was first used by our own sales, warehouse and accounts teams before anyone else saw it.' },
  { title: 'Plain to use', line: 'If a new team member needs a manual, we built it wrong. Screens say what to do next.' },
  { title: 'Money is never guessed', line: 'Prices, totals and payments are checked by the server, every time. No surprises on an invoice.' },
  { title: 'Always on', line: 'Systems that run orders all day, every day, with monitoring that tells us before a customer does.' },
];

export default function AboutPage() {
  return (
    <>
      <PageHero
        eyebrow="About"
        title="The technology company of the Roavion group."
        intro={`${SITE.name} builds the software behind Roavion's businesses, and now offers it to other automotive companies.`}
      />
      <Section>
        <div className="grid gap-12 lg:grid-cols-2">
          <div>
            <Eyebrow>Our story</Eyebrow>
            <h2 className="mt-3 text-3xl font-bold">We built it for ourselves first.</h2>
          </div>
          <div className="space-y-5 text-ink-700">
            <p>
              {SITE.parent} runs Autobacs India, a national store for premium car aftermarket parts. Selling hundreds of products from
              dozens of global brands, with fitting across India, needed more than an off-the-shelf shop.
            </p>
            <p>
              So we built our own: the website and app, the order flow across sales, procurement, operations and installers, supplier
              and partner apps, WhatsApp updates and AI-assisted calling. {SITE.name} is the team that builds and runs it.
            </p>
            <p>
              Today we bring the same systems to automotive brands, suppliers, warehouses and dealers who face the same problems:
              scattered stock, orders on spreadsheets, and customers asking “where is my order?”.
            </p>
          </div>
        </div>
      </Section>
      <Section muted>
        <Eyebrow>The {SITE.parent} group</Eyebrow>
        <h2 className="mb-10 mt-3 text-3xl font-bold">Who does what.</h2>
        <GroupCards />
      </Section>
      <Section>
        <Eyebrow>How we work</Eyebrow>
        <div className="mt-8 grid gap-5 sm:grid-cols-2">
          {PRINCIPLES.map((p) => (
            <div key={p.title} className="rounded-2xl border border-ink-100 bg-white p-7 shadow-card">
              <h3 className="text-lg font-semibold">{p.title}</h3>
              <p className="mt-2 text-sm text-ink-600">{p.line}</p>
            </div>
          ))}
        </div>
      </Section>
      <Section muted>
        <dl className="grid gap-6 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-ink-500">Part of</dt>
            <dd className="mt-1 font-semibold">
              {SITE.parent} ({SITE.legalName})
            </dd>
          </div>
          <div>
            <dt className="text-ink-500">Headquarters</dt>
            <dd className="mt-1 font-semibold">{SITE.city}</dd>
          </div>
          <div>
            <dt className="text-ink-500">Focus</dt>
            <dd className="mt-1 font-semibold">Software for the automotive aftermarket</dd>
          </div>
        </dl>
        <div className="mt-10">
          <Button href="/leadership">
            Meet the leadership <Arrow />
          </Button>
        </div>
      </Section>
    </>
  );
}
