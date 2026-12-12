import { ComingSoonCard, ProductCards } from '@/components/ComingSoonCard';
import { GroupCards } from '@/components/GroupCards';
import { Arrow, Button, Container, Eyebrow, Section } from '@/components/ui';
import { AUDIENCES, CAPABILITIES, CASE_STUDY, SITE } from '@/content/site';

export default function HomePage() {
  return (
    <>
      <section className="relative overflow-hidden bg-ink-950 text-white">
        <div aria-hidden className="hero-grid absolute inset-0" />
        <div aria-hidden className="absolute -top-48 right-[-10%] h-[32rem] w-[32rem] rounded-full bg-azure-500/25 blur-3xl" />
        <Container className="relative py-20 md:py-32">
          <Eyebrow dark>A {SITE.parent} company</Eyebrow>
          <h1 className="mt-5 max-w-4xl text-4xl font-bold sm:text-5xl md:text-6xl">
            Technology for the <span className="text-azure-400">automotive aftermarket.</span>
          </h1>
          <p className="mt-6 max-w-2xl text-lg text-ink-300">
            We build the software that car brands, suppliers, warehouses and installers run on. Stores, apps, order systems and
            team tools, proven every day at Autobacs India.
          </p>
          <div className="mt-10 flex flex-wrap gap-3">
            <Button href="/contact">
              Talk to us <Arrow />
            </Button>
            <Button href="#work" variant="ghost">
              See our work
            </Button>
          </div>
        </Container>
      </section>

      <Section>
        <Eyebrow>Who we build for</Eyebrow>
        <h2 className="mt-3 max-w-2xl text-3xl font-bold md:text-4xl">Every business between the factory and the car.</h2>
        <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {AUDIENCES.map((a) => (
            <div key={a.title} className="rounded-2xl border border-ink-100 p-6 shadow-card">
              <h3 className="text-lg font-semibold">{a.title}</h3>
              <p className="mt-2 text-sm text-ink-600">{a.line}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section muted>
        <Eyebrow>What we build</Eyebrow>
        <h2 className="mt-3 max-w-2xl text-3xl font-bold md:text-4xl">Software that is already running a real business.</h2>
        <div className="mt-12 grid gap-px overflow-hidden rounded-2xl border border-ink-200 bg-ink-200 sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((c, i) => (
            <div key={c.title} className="bg-white p-7">
              <span className="font-display text-sm font-semibold text-azure-600">{String(i + 1).padStart(2, '0')}</span>
              <h3 className="mt-3 text-lg font-semibold">{c.title}</h3>
              <p className="mt-2 text-sm text-ink-600">{c.line}</p>
            </div>
          ))}
        </div>
      </Section>

      <section id="work" className="scroll-mt-16 bg-white py-16 md:py-24">
        <Container>
          <div className="grid gap-12 lg:grid-cols-[1.1fr_1fr] lg:items-center">
            <div>
              <Eyebrow>Our work</Eyebrow>
              <h2 className="mt-3 text-3xl font-bold md:text-4xl">{CASE_STUDY.name}, built end to end by Roavcorp.</h2>
              <p className="mt-5 text-ink-600">{CASE_STUDY.summary}</p>
              <ul className="mt-6 space-y-2 text-sm text-ink-700">
                {CASE_STUDY.built.map((b) => (
                  <li key={b} className="flex gap-2">
                    <span aria-hidden className="text-azure-600">
                      ✓
                    </span>
                    {b}
                  </li>
                ))}
              </ul>
              <div className="mt-8">
                <Button href={CASE_STUDY.url} variant="ghost">
                  Visit autobacsindia.com <Arrow />
                </Button>
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-4">
              {CASE_STUDY.stats.map((s) => (
                <div key={s.label} className="rounded-2xl bg-ink-50 p-6">
                  <dt className="text-sm text-ink-500">{s.label}</dt>
                  <dd className="mt-1 font-display text-3xl font-bold text-ink-950">{s.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Container>
      </section>

      <Section muted>
        <Eyebrow>Our products</Eyebrow>
        <h2 className="mb-10 mt-3 max-w-2xl text-3xl font-bold md:text-4xl">What we are building next, and what is already live.</h2>
        <ComingSoonCard />
        <div className="mt-5">
          <ProductCards />
        </div>
      </Section>

      <Section>
        <Eyebrow>The {SITE.parent} group</Eyebrow>
        <h2 className="mb-10 mt-3 max-w-2xl text-3xl font-bold md:text-4xl">Three companies, one team.</h2>
        <GroupCards />
        <div className="mt-10">
          <Button href="/careers">
            We are hiring <Arrow />
          </Button>
        </div>
      </Section>

      <section className="bg-azure-600 text-white">
        <Container className="flex flex-col items-start justify-between gap-6 py-14 md:flex-row md:items-center">
          <div>
            <h2 className="text-2xl font-bold md:text-3xl">Have a system that needs building?</h2>
            <p className="mt-2 text-azure-100">Tell us what slows your team down. We reply within 2 working days.</p>
          </div>
          <Button href="/contact" variant="light">
            Contact us <Arrow />
          </Button>
        </Container>
      </section>
    </>
  );
}
