/**
 * Razorpay's checkout in a full-screen WebView. Shared by "pay for this order"
 * on the order screen (and, later, checkout).
 *
 * The sheet only relays what Razorpay says: paid (with the id + signature the
 * server must verify), cancelled, or failed. It never marks anything paid.
 */
import { Linking, Modal, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../theme';
import { parsePaymentMessage, routePaymentUrl, type PaymentMessage } from './razorpayPage';

export function RazorpaySheet({ html, onMessage }: {
  /** The page from razorpayPage(); null hides the sheet. */
  html: string | null;
  onMessage: (msg: PaymentMessage) => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={!!html}
      animationType="slide"
      // Android back button: same as closing Razorpay's own sheet.
      onRequestClose={() => onMessage({ type: 'cancelled' })}
    >
      <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.bg }}>
        {html ? (
          <WebView
            originWhitelist={['*']}
            source={{ html, baseUrl: 'https://www.autobacsindia.com' }}
            onMessage={(e) => {
              const msg = parsePaymentMessage(e.nativeEvent.data);
              if (msg) onMessage(msg);
            }}
            // UPI app buttons open upi:// / intent:// links: hand those to the phone.
            onShouldStartLoadWithRequest={(req) => {
              const route = routePaymentUrl(req.url);
              if (route.kind === 'webview') return true;
              Linking.openURL(route.url).catch(() => {
                // No app for that link (e.g. that UPI app is not installed): stay on
                // Razorpay's page, which still offers the other ways to pay.
              });
              return false;
            }}
            javaScriptEnabled
            domStorageEnabled
            startInLoadingState
          />
        ) : null}
      </View>
    </Modal>
  );
}
