/**
 * @jest-environment node
 */

/**
 * Pressing a form's button before the page's code has loaded must never put what was
 * typed into the page address. A plain <form> did exactly that on the live site
 * (2026-12-30): /login?email=…&password=…, which browser history, server logs and
 * visitor statistics all keep.
 */

import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import LoginClient from './login/LoginClient';
import RegisterClient from './register/RegisterClient';
import ForgotPasswordPage from './forgot-password/page';
import ConsultationPage from './consultation/page';
import PartnershipForm from './partnership/PartnershipForm';
import CareersApplication from './careers/CareersApplication';
import CommentSection from '@/components/blog/CommentSection';
import GiftLanding from '@/components/gift/GiftLanding';
import type { GiftOffer } from '@/lib/giftOffer';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ login: jest.fn(), register: jest.fn(), error: null, clearError: jest.fn(), isAuthenticated: false, isLoading: false, user: null }),
}));

const offer: GiftOffer = { slug: 'gift', headline: 'Gift', state: 'open', minOrder: 5000 };
const pages: [string, ReactElement][] = [
  ['login', <LoginClient key="l" />],
  ['register', <RegisterClient key="r" />],
  ['forgot password', <ForgotPasswordPage key="f" />],
  ['consultation', <ConsultationPage key="c" />],
  ['partnership', <PartnershipForm key="p" />],
  ['careers', <CareersApplication key="a" postings={[]} />],
  ['blog comments', <CommentSection key="b" articleSlug="x" />],
  ['gift coupon', <GiftLanding key="g" offer={offer} source="" />],
];

it.each(pages)('%s: the server HTML holds the button back and never sends by address', (_name, page) => {
  const html = renderToString(<QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider>);
  const forms = [...html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]).filter((f) => !/role="search"/.test(f));
  expect(forms.length).toBeGreaterThan(0);
  for (const form of forms) {
    expect(form).toMatch(/^<form[^>]*method="post"/);
    expect(form.match(/<button[^>]*type="submit"[^>]*>/)?.[0]).toMatch(/\sdisabled/);
  }
});
