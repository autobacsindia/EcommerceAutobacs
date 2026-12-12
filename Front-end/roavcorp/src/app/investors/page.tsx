import { Arrow, Button, Eyebrow, PageHero, Section } from '@/components/ui';
import { SITE } from '@/content/site';
import { pageMeta } from '@/lib/meta';

export const metadata = pageMeta('/investors', 'Investors', 'Investor and partnership enquiries for Roavcorp.');

const POINTS = [
  { title: 'Proven in production', line: 'Our software already runs a profitable, national e-commerce business every day.' },
  { title: 'A large, underserved market', line: "India's automotive aftermarket still runs largely on calls, paper and spreadsheets." },
  { title: 'Built by operators', line: 'Every product comes from a problem our own teams had to solve first.' },
];

export default function InvestorsPage() {
  return (
    <>
      <PageHero
        eyebrow="Investors"
        title="Building the operating system for the aftermarket."
        intro="We welcome conversations with investors and strategic partners who share our view of the automotive aftermarket."
      />
      <Section>
        <div className="grid gap-5 md:grid-cols-3">
          {POINTS.map((p) => (
            <div key={p.title} className="rounded-2xl border border-ink-100 p-7 shadow-card">
              <h2 className="text-lg font-semibold">{p.title}</h2>
              <p className="mt-2 text-sm text-ink-600">{p.line}</p>
            </div>
          ))}
        </div>
      </Section>
      <Section muted>
        <Eyebrow>Get in touch</Eyebrow>
        <h2 className="mt-3 text-3xl font-bold">Investor and partner enquiries</h2>
        <p className="mt-4 max-w-2xl text-ink-600">
          Investment in the group is made through our parent company, {SITE.legalName}. Write to us with a short note about
          yourself or your firm. We reply within 2 working days.
        </p>
        <div className="mt-8">
          <Button href={`mailto:${SITE.emails.investors}?subject=${encodeURIComponent('Investor enquiry – Roavcorp')}`}>
            Email {SITE.emails.investors} <Arrow />
          </Button>
        </div>
      </Section>
    </>
  );
}
