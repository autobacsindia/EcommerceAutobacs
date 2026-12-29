import { Arrow, Button, Eyebrow, PageHero, Section } from '@/components/ui';
import { SITE } from '@/content/site';
import { pageMeta } from '@/lib/meta';

export const metadata = pageMeta('/careers', 'Careers', 'Work at Roavcorp and the Roavion group. See open roles and apply online.');

const WHY = [
  { title: 'Real users, day one', line: 'What you build is used by our own teams and customers the same week.' },
  { title: 'Own the problem', line: 'Whoever finds a problem fixes it or moves it forward. No waiting for permission.' },
  { title: 'Small team, wide work', line: 'Web, mobile, AI and operations, all in one place, in Kochi.' },
  { title: 'New products to build', line: 'Our marketplace (in development), our CRM, and the Sprocket AI and Rexa AI assistants.' },
];

export default function CareersPage() {
  return (
    <>
      <PageHero
        eyebrow="Careers"
        title="Build the systems an industry runs on."
        intro="Roavcorp is where the Roavion group hires. We look for engineers, designers and operators who like seeing their work used the same week. All open roles across the group are listed in one place."
      />
      <Section>
        <div className="grid gap-5 sm:grid-cols-2">
          {WHY.map((w) => (
            <div key={w.title} className="rounded-2xl border border-ink-100 p-7 shadow-card">
              <h2 className="text-lg font-semibold">{w.title}</h2>
              <p className="mt-2 text-sm text-ink-600">{w.line}</p>
            </div>
          ))}
        </div>
      </Section>
      <Section muted>
        <Eyebrow>Open roles</Eyebrow>
        <h2 className="mt-3 text-3xl font-bold">See current openings and apply.</h2>
        <p className="mt-4 max-w-2xl text-ink-600">
          Jobs for Roavcorp and the wider group are posted on our careers page, where you can apply and track your application.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button href={SITE.links.careers}>
            View open roles <Arrow />
          </Button>
          <Button href={`mailto:${SITE.emails.careers}`} variant="ghost">
            {SITE.emails.careers}
          </Button>
        </div>
      </Section>
    </>
  );
}
