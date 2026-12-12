import type { Metadata } from 'next';
import React from 'react';
import { buildPageMetadata } from '@/lib/pageSeo';
import Link from 'next/link';
import { RETURN_WINDOW_DAYS, RETURN_WINDOW_DAYS_OURS } from '@/lib/constants';
import StorePageHeader from '@/components/store/StorePageHeader';
import { SUPPORT_PHONE_DISPLAY } from '@/lib/contactInfo';

// Admin-managed via /admin/seo (override -> this fallback -> site default).
export const generateMetadata = (): Promise<Metadata> =>
  buildPageMetadata('/help', {
    title: 'Help Centre',
    description: 'Help and support resources for shopping with Autobacs India.',
  });

export default function HelpPage() {
  return (
    <div className="sp sh-theme">
      <StorePageHeader crumbs={[{ label: 'Help Centre' }]} title={'Help Centre'} subtitle={<>Find answers to common questions below, or reach out to our team directly.</>} />

      {/* Content */}
      <section className="py-16">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
          {[
            {
              title: 'Ordering',
              body: 'Browse products using the search bar or category menus. Add items to your cart and proceed to checkout. You will receive a confirmation email once your order is placed.',
            },
            {
              title: 'Payments',
              body: 'We accept UPI, debit/credit cards, and net banking via Razorpay. All transactions are encrypted and secure. Your order is paid for online. Any delivery fees are listed and paid at checkout — nothing is collected at your door.',
            },
            {
              title: 'Vehicle Compatibility',
              body: 'Use the vehicle selector on any product page to filter parts that fit your specific make and model. Our catalogue is regularly updated to ensure accuracy.',
            },
          ].map((section) => (
            <div key={section.title} className="bg-obsidian border border-hairline rounded-lg p-6">
              <h2 className="font-display font-bold text-ink tracking-[-0.01em] text-xl mb-3">{section.title}</h2>
              <p className="text-ink/70 font-display leading-relaxed">{section.body}</p>
            </div>
          ))}

          <div className="bg-obsidian border border-hairline rounded-lg p-6">
            <h2 className="font-display font-bold text-ink tracking-[-0.01em] text-xl mb-3">Shipping & Delivery</h2>
            <p className="text-ink/70 font-display leading-relaxed">
              Orders are typically dispatched within 1–2 business days. Delivery times vary by location.
              You can track your order from the{' '}
              <Link href="/orders" className="text-gold hover:text-ink transition-colors">My Orders</Link>{' '}
              page.
            </p>
          </div>

          <div className="bg-obsidian border border-hairline rounded-lg p-6">
            <h2 className="font-display font-bold text-ink tracking-[-0.01em] text-xl mb-3">Returns & Refunds</h2>
            <p className="text-ink/70 font-display leading-relaxed">
              If the fault is ours — a wrong item, transit damage, a defect or a missing part — you can return it within{' '}
              {RETURN_WINDOW_DAYS_OURS} days of delivery for a full refund. For your own reason it is {RETURN_WINDOW_DAYS} days,
              unused and in its box, minus the pickup cost. Add at least one photo when you raise it. Visit our{' '}
              <Link href="/returns" className="text-gold hover:text-ink transition-colors">Returns page</Link>{' '}
              to initiate a return request.
            </p>
          </div>

          <div className="bg-obsidian border border-hairline rounded-lg p-6">
            <h2 className="font-display font-bold text-ink tracking-[-0.01em] text-xl mb-3">Account & Password</h2>
            <p className="text-ink/70 font-display leading-relaxed">
              If you have forgotten your password, use the{' '}
              <Link href="/forgot-password" className="text-gold hover:text-ink transition-colors">Forgot Password</Link>{' '}
              link on the login page to reset it via email.
            </p>
          </div>

          {/* Contact box */}
          <div className="bg-gold/10 border border-gold/30 rounded-lg p-6">
            <h2 className="font-display font-bold text-ink tracking-[-0.01em] text-xl mb-3">Contact Support</h2>
            <p className="text-ink/70 font-display mb-4">Our support team is available Monday – Saturday, 10 AM – 6 PM IST.</p>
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
