/**
 * Marketing (RV web: /team/marketing) — every area of the web marketing panel,
 * in the same order and words (src/lib/marketing MARKETING_AREAS). The ones that
 * work on a phone open here; the rest say why they stay on RV web. The marketing
 * team and the admin (the server's adminOrMarketing).
 */
import { router, Stack } from 'expo-router';
import { MARKETING_AREAS, type MarketingAreaKey } from '../../src/lib/marketing';
import { Card, Screen, T, type IconName } from '../../src/ui';
import { NavRow, Section } from '../../src/ui/kit';

const ICON: Record<MarketingAreaKey, IconName> = {
  products: 'bag-outline', brands: 'pricetag-outline', categories: 'git-branch-outline', vehicles: 'car-outline', orders: 'receipt-outline',
  'extra-received': 'wallet-outline', blog: 'book-outline', seo: 'globe-outline', coupons: 'ticket-outline', 'qr-campaigns': 'qr-code-outline', campaigns: 'megaphone-outline',
  spin: 'gift-outline', 'promo-banners': 'image-outline', 'festival-theme': 'sparkles-outline', leads: 'locate-outline', 'instagram-autodm': 'logo-instagram',
  consultation: 'chatbubbles-outline', 'customer-messages': 'mail-open-outline', 'site-errors': 'bug-outline',
};

export default function Marketing() {
  const here = MARKETING_AREAS.filter((a) => a.href);
  const web = MARKETING_AREAS.filter((a) => !a.href);
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Marketing' }} />
      <Section title="On this phone">
        <Card style={{ paddingVertical: 2 }}>
          {here.map((a, i) => (
            <NavRow key={a.key} icon={ICON[a.key]} label={a.label} hint={a.text} last={i === here.length - 1} onPress={() => { if (a.href) router.push(a.href); }} />
          ))}
        </Card>
      </Section>
      <Section title="On RV web">
        <Card style={{ gap: 12 }}>
          {web.map((a) => (
            <T key={a.key} kind="small"><T kind="bodyBold">{a.label}</T>{`  ${a.webOnly ?? a.text}`}</T>
          ))}
        </Card>
      </Section>
      <T kind="caption" style={{ textAlign: 'center' }}>
        Switching a coupon, a banner or the festival look changes the live website. The app asks first, and removing anything is the admin’s job on RV web.
      </T>
    </Screen>
  );
}
