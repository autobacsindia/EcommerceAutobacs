import { ComingSoonCard, ProductCards } from '@/components/ComingSoonCard';
import { Arrow, Button, Eyebrow, PageHero, Section } from '@/components/ui';
import { CASE_STUDY } from '@/content/site';
import { pageMeta } from '@/lib/meta';

export const metadata = pageMeta('/brands', 'Brands', 'Products from Roavcorp: a trade platform for automotive stock, the Sprocket and Rexa AI assistants, and Autobacs India.');

export default function BrandsPage() {
  return (
    <>
      <PageHero
        eyebrow="Brands"
        title="Products from Roavcorp."
        intro="Our own products for the automotive trade, built on the system that already runs Autobacs India."
      />
      <Section>
        <ComingSoonCard />
        <div className="mt-5">
          <ProductCards />
        </div>
      </Section>
      <Section muted>
        <Eyebrow>Built by Roavcorp</Eyebrow>
        <div className="mt-6 rounded-3xl bg-white p-8 shadow-card md:p-12">
          <h2 className="text-2xl font-bold md:text-3xl">{CASE_STUDY.name}</h2>
          <p className="mt-4 max-w-2xl text-ink-600">{CASE_STUDY.summary}</p>
          <div className="mt-8">
            <Button href={CASE_STUDY.url} variant="ghost">
              Visit autobacsindia.com <Arrow />
            </Button>
          </div>
        </div>
      </Section>
    </>
  );
}
