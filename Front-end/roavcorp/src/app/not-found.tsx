import { Button, PageHero, Section } from '@/components/ui';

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
