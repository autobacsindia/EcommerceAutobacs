/** Help: how the partner programme works, in plain words, and how to reach us. */
import { Linking, View } from 'react-native';
import Constants from 'expo-constants';
import { useSession } from '../src/auth/session';
import { notify } from '../src/lib/dialog';
import { SUPPORT, waDigits } from '../src/lib/support';
import { spacing } from '../src/theme';
import { Button, Divider, Screen, Section, T } from '../src/ui';

const FAQ: { q: string; a: string }[] = [
  {
    q: 'How do I get a login?',
    a: 'Our procurement team creates it and sends you your email and a temporary password. Sign in with them and choose your own password. Forgot it? Tap "Forgot password" on the sign-in screen, or ask us to reset it.',
  },
  {
    q: 'What price do I enter for a product?',
    a: 'Your own price to us, per unit, without GST — for example ₹1,800 + 18% GST. Our team sets the price customers pay. Changing your price on a live product sends it to our team to check; the shop price does not change by itself.',
  },
  {
    q: 'How do I mark something out of stock?',
    a: 'Open My products and tap In, Low or Out. On a live product the website changes straight away.',
  },
  {
    q: 'What is an enquiry?',
    a: 'Our team asking "do you have this, and at what price?". Open it, answer each item (Have it / Some / Don\'t have), add your price and how many days to send it, and tap Send. You can change your reply until the enquiry is closed.',
  },
  {
    q: 'How do I buy from Carkart?',
    a: 'If buying is switched on for your account, choose Buy from Carkart on Home. Add products to the cart and tap Send order. Our sales team sends you a quote with the final prices. Open it under Orders and tap Accept. The order then shows how to pay and where your parcel is.',
  },
  {
    q: 'When do I get paid?',
    a: 'Payments shows what we owe you (your open bills, with due dates) and every payment we send, with the bank reference. "Approved — paying soon" means accounts has approved it and the transfer is on its way.',
  },
  {
    q: 'What does "You owe Autobacs" mean?',
    a: 'Money you owe us — for example a refund on a cancelled order. It is taken off your next payments, and the payment shows how much was used.',
  },
  {
    q: 'How do I change my bank account?',
    a: 'For your safety, bank details cannot be changed in the app. Email us from your registered email and our team will check and update them.',
  },
];

/**
 * Opens mail / WhatsApp / the dialler. A phone with no mail app (or a tablet
 * with no dialler) rejects the link: show the address instead of doing nothing.
 */
async function open(url: string, fallback: string) {
  try {
    await Linking.openURL(url);
  } catch {
    notify('Could not open', `${fallback} No app on this phone could open it.`);
  }
}

export default function Help() {
  // Signed out too (help is reachable from anywhere): the account may be null.
  const { account } = useSession();
  const subject = encodeURIComponent(`Autobacs Partner${account ? ` — ${account.companyName}` : ''}`);
  return (
    <Screen>
      <Section title="Contact us" hint={`Questions about an enquiry, a payment or a product check: ${SUPPORT.email}`}>
        <View style={{ gap: spacing.sm }}>
          <Button label="Email us" variant="outline" icon="mail-outline" onPress={() => void open(`mailto:${SUPPORT.email}?subject=${subject}`, `Email us at ${SUPPORT.email}.`)} />
          {SUPPORT.whatsapp ? (
            <Button label="WhatsApp us" variant="outline" icon="logo-whatsapp" onPress={() => void open(`https://wa.me/${waDigits(SUPPORT.whatsapp)}`, `WhatsApp us on ${SUPPORT.whatsapp}.`)} />
          ) : null}
          {SUPPORT.phone ? <Button label={`Call ${SUPPORT.phone}`} variant="outline" icon="call-outline" onPress={() => void open(`tel:${SUPPORT.phone.replace(/\s/g, '')}`, `Call us on ${SUPPORT.phone}.`)} /> : null}
        </View>
      </Section>

      <Section title="How it works">
        {FAQ.map((f, i) => (
          <View key={f.q}>
            {i > 0 ? <Divider /> : null}
            <T kind="bodyBold" style={{ marginBottom: 4 }}>
              {f.q}
            </T>
            <T kind="small">{f.a}</T>
          </View>
        ))}
      </Section>

      <T kind="caption" style={{ textAlign: 'center', marginTop: spacing.lg }}>
        Autobacs Partner {Constants.expoConfig?.version ?? ''}
      </T>
    </Screen>
  );
}
