import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { buildPageMetadata } from '@/lib/pageSeo';
import { CURRENT_PREORDER_TERMS_VERSION } from '@/lib/legal/legalVersions';
import { PREORDER_TERMS, PREORDER_TERMS_INTRO, PREORDER_TERMS_LABEL } from '@/lib/legal/preOrderTerms';
import { PREORDER_TERMS_PATH, isPreOrderOn } from '@/lib/preorder/preOrderSwitch';
import { formatLongDateIST } from '@/lib/datetime';
import { COMPANY_LEGAL_NAME } from '@/lib/constants';
import StorePageHeader from '@/components/store/StorePageHeader';
import BoldText from '@/components/preorder/BoldText';

// The switch is re-read at most a minute after it changes.
export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  if (!(await isPreOrderOn())) notFound();
  return buildPageMetadata(PREORDER_TERMS_PATH, {
    title: 'Pre-Order Terms',
    description:
      'The terms for pre-ordering a product from Autobacs India: the 40% token, price lock, balance payment, cancellation and delivery dates.',
  });
}

export default async function PreOrderTermsPage() {
  if (!(await isPreOrderOn())) notFound();
  const effective = formatLongDateIST(`${CURRENT_PREORDER_TERMS_VERSION}T00:00:00+05:30`);

  return (
    <div className="sp sh-theme">
      <StorePageHeader
        crumbs={[{ label: 'Pre-Order Terms' }]}
        title="Pre-Order Terms and Conditions"
        subtitle={<>{COMPANY_LEGAL_NAME} (trading as Autobacs India)</>}
      />
      <section className="py-16">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="bg-obsidian border border-hairline rounded-lg p-8">
            <p className="text-ink-muted font-display text-sm mb-4">
              Version {PREORDER_TERMS_LABEL} · Last updated {effective}
            </p>
            <p className="text-ink/70 font-display leading-relaxed mb-8">{PREORDER_TERMS_INTRO}</p>
            <div className="space-y-8">
              {PREORDER_TERMS.map(({ heading, clauses }) => (
                <div key={heading} className="border-t border-hairline pt-8">
                  <h2 className="font-display text-ink tracking-[-0.01em] text-lg mb-3">{heading}</h2>
                  <div className="space-y-3 text-ink/70 font-display leading-relaxed">
                    {clauses.map((c) => (
                      <p key={c.n} id={`clause-${c.n}`}>{c.n} <BoldText text={c.text} /></p>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
