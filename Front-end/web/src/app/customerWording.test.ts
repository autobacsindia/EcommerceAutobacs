/**
 * Customers read "Business" / "Individual", never "B2B" / "B2C" (owner, 2026-12-17).
 * Staff panels keep the short words; these are the pages a shopper sees.
 * Comments are skipped: only text that can reach the screen counts.
 */
import fs from 'fs';
import path from 'path';

const CUSTOMER_FILES = [
  'app/cart/page.tsx',
  'app/checkout/page.tsx',
  'app/about-us/page.tsx',
  'app/profile/page.tsx',
  'app/register/RegisterClient.tsx',
  'components/checkout/CheckoutSummary.tsx',
  'components/account/AccountTypeCard.tsx',
  'components/account/AccountTypeFields.tsx',
  'components/account/AccountTypePrompt.tsx',
  'components/campaign/CampaignBanner.tsx',
];

const stripComments = (src: string) =>
  src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('customer-facing wording', () => {
  it.each(CUSTOMER_FILES)('%s says Business / Individual, not B2B / B2C', (rel) => {
    const src = stripComments(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'));
    expect(src).not.toMatch(/\bB2[BC]\b/);
  });
});
