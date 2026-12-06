import { Arrow, Button, PageHero, Section } from '@/components/ui';
import { SITE } from '@/content/site';
import { pageMeta } from '@/lib/meta';

export const metadata = pageMeta('/press', 'Press', 'Press coverage, news and media contacts for Roavcorp and the Roavion group.');

export default function PressPage() {
  return (
    <>
      <PageHero eyebrow="Press" title="News and media." intro="Coverage of the Roavion group and its businesses, and who to contact for a story." />
      <Section>
        <div className="grid gap-5 md:grid-cols-3">
          <a href={SITE.links.press} target="_blank" rel="noopener" className="group rounded-2xl border border-ink-100 p-7 shadow-card hover:border-azure-300">
            <h2 className="text-lg font-semibold">In the press</h2>
            <p className="mt-2 text-sm text-ink-600">Newspaper and magazine coverage, with clippings.</p>
            <span className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-azure-600">
              Read coverage <Arrow />
            </span>
          </a>
          <a href={SITE.links.news} target="_blank" rel="noopener" className="group rounded-2xl border border-ink-100 p-7 shadow-card hover:border-azure-300">
            <h2 className="text-lg font-semibold">Group news</h2>
            <p className="mt-2 text-sm text-ink-600">Announcements from Roavion and its businesses.</p>
            <span className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-azure-600">
              Read news <Arrow />
            </span>
          </a>
          <div className="rounded-2xl bg-ink-950 p-7 text-white">
            <h2 className="text-lg font-semibold">Media enquiries</h2>
            <p className="mt-2 text-sm text-ink-300">For interviews, quotes and company information.</p>
            <div className="mt-5">
              <Button href={`mailto:${SITE.emails.press}`} variant="light">
                {SITE.emails.press}
              </Button>
            </div>
          </div>
        </div>
      </Section>
    </>
  );
}
