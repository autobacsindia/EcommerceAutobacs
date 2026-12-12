import type { Metadata } from 'next';
import { Button, PageHero, Section } from '@/components/ui';
import { SITE } from '@/content/site';

/** Own title and no canonical (the layout's would point at the home page). Next already adds noindex. */
export const metadata: Metadata = {
  title: `Page not found | ${SITE.name}`,
  alternates: { canonical: null },
};

export default function NotFound() {
  return (
    <>
      <PageHero eyebrow="404" title="This page doesn't exist." intro="The link may be old or mistyped." />
      <Section>
        <Button href="/">Back to home</Button>
      </Section>
    </>
  );
}
