import type { Metadata } from 'next';
import React from 'react';
import { buildPageMetadata } from '@/lib/pageSeo';
import Link from 'next/link';
import StorePageHeader from '@/components/store/StorePageHeader';
import FaqSection from '@/components/faq/FaqSection';
import { supportHoursText } from '@/lib/supportHours';
import { SUPPORT_PHONE_DISPLAY } from '@/lib/contactInfo';

// Admin-managed via /admin/seo (override -> this fallback -> site default).
export const generateMetadata = (): Promise<Metadata> =>
  buildPageMetadata('/help', {
    title: 'Help Centre',
    description: 'Help and support resources for shopping with Autobacs India.',
  });

/** The page names our hours, which change by date. */
export const revalidate = 300;

export default function HelpPage() {
  return (
    <div className="sp sh-theme">
      <StorePageHeader crumbs={[{ label: 'Help Centre' }]} title={'Help Centre'} subtitle={<>Find answers to common questions below, or reach out to our team directly.</>} />

      {/* Content */}
      <section className="py-16">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
          <FaqSection place="help" title="Common questions" />

          {/* Contact box */}
          <div className="bg-gold/10 border border-gold/30 rounded-lg p-6">
            <h2 className="font-display font-bold text-ink tracking-[-0.01em] text-xl mb-3">Contact Support</h2>
            <p className="text-ink/70 font-display mb-4">Our support team is available {supportHoursText()} (India time).</p>
            <ul className="space-y-2">
              <li className="text-ink/70 font-display">
                Email:{' '}
                <Link href="mailto:support@autobacsindia.com" className="text-gold hover:text-ink transition-colors">
                  support@autobacsindia.com
                </Link>
              </li>
              <li className="text-ink/70 font-display">Phone: {SUPPORT_PHONE_DISPLAY}</li>
              <li className="text-ink/70 font-display">
                Contact form:{' '}
                <Link href="/contact" className="text-gold hover:text-ink transition-colors">Contact Us</Link>
              </li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
