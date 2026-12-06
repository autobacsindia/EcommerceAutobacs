import Image from 'next/image';
import { PageHero, Section } from '@/components/ui';
import { PEOPLE } from '@/content/people';
import { pageMeta } from '@/lib/meta';

export const metadata = pageMeta('/leadership', 'Leadership', 'The people leading Roavcorp and the Roavion group.');

export default function LeadershipPage() {
  return (
    <>
      <PageHero eyebrow="Leadership" title="The people behind Roavcorp." intro="Roavcorp is led by the Roavion group's leadership team." />
      <Section>
        <ul className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {PEOPLE.map((p, i) => (
            <li key={p.slug}>
              <div className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-ink-100">
                <Image
                  src={p.photo}
                  alt={`${p.name}, ${p.role}`}
                  fill
                  sizes="(min-width: 1024px) 260px, (min-width: 640px) 50vw, 100vw"
                  className="object-cover"
                  priority={i < 2}
                />
              </div>
              <h2 className="mt-5 text-xl font-semibold">{p.name}</h2>
              <p className="text-sm font-medium text-azure-600">{p.role}</p>
              <p className="mt-3 text-sm text-ink-600">{p.bio}</p>
              <p className="mt-3 text-xs uppercase tracking-wide text-ink-400">{p.focus}</p>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
