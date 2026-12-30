/**
 * App root: fonts, providers, and which screens exist right now.
 *   signed out                       → Login only
 *   signed in, staff (or admin)      → tabs + task / job / order / lead screens
 *   signed in, not staff             → "this app is for the Autobacs team" + sign out
 *   signed in, /auth/me failed       → a plain message (offline / server) with retry + sign out
 * `Stack.Protected` removes screens the current state does not allow, so a deep
 * link cannot open them. Which TABS a person sees is lib/roles.ts.
 */
import { useEffect } from 'react';
import { LogBox, View } from 'react-native';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import { isRunningInExpoGo } from 'expo';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts, Montserrat_700Bold, Montserrat_800ExtraBold } from '@expo-google-fonts/montserrat';
import { DMSans_400Regular, DMSans_500Medium, DMSans_700Bold } from '@expo-google-fonts/dm-sans';
import { retryOnce } from '../src/net/connectivity';
import { SessionProvider, useSession } from '../src/auth/session';
import { ApiError, errorMessage, IS_MOCK } from '../src/api';
import { useOtaUpdate } from '../src/updates/useOtaUpdate';
import { AppLock } from '../src/settings/AppLock';
import { usePush } from '../src/push/usePush';
import { colors, font, spacing, statusBarStyle } from '../src/theme';
import { Button, Card, haptic, Logo, OfflineBanner, Screen, T } from '../src/ui';
import { showToast, ToastHost } from '../src/ui/toast';
import { MenuButton } from '../src/ui/MenuDrawer';
import { accessFor, canOpenOrders } from '../src/lib/roles';
import { installCrashReports, useCrashReport } from '../src/lib/crashReports';
import { wireAppFocus } from '../src/lib/freshness';
import { Text } from '../src/ui/selectable';

installCrashReports('rv-workspace');
wireAppFocus();
SplashScreen.preventAutoHideAsync().catch(() => {});

/**
 * A screen opened straight from a link — a notification tapped while the app
 * was closed, or rvworkspace://tasks/<id> — gets the tabs underneath it, so
 * Back lands on Home instead of leaving the person stuck with no way out.
 */
export const unstable_settings = { initialRouteName: '(tabs)' };

const queryClient = new QueryClient({
  // Haptics for writes, in one place: a failed write buzzes (unless the screen
  // marked it background with meta.haptic === false); a write marked
  // meta.haptic === true ticks only once the SERVER has confirmed it.
  mutationCache: new MutationCache({
    onError: (_e, _v, _r, mutation) => {
      if (mutation.options.meta?.haptic !== false) haptic.error();
    },
    onSuccess: (_d, _v, _r, mutation) => {
      if (mutation.options.meta?.haptic === true) haptic.success();
    },
  }),
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 10 * 60_000, retry: retryOnce },
    // Writes are never retried automatically: a person presses again, the server de-duplicates.
    mutations: { retry: 0 },
  },
});

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ DMSans_400Regular, DMSans_500Medium, DMSans_700Bold, Montserrat_700Bold, Montserrat_800ExtraBold });
  if (!fontsLoaded) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      {/* Feeds the keyboard's live height to every Screen, so the box being typed in stays above it. */}
      <KeyboardProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <StatusBar style={statusBarStyle} />
          <Gate />
          <OfflineBanner />
          <UpdateBanner />
          <ToastHost />
          <LockHost />
          {IS_MOCK ? <DemoRibbon /> : null}
        </SessionProvider>
      </QueryClientProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** App lock (off unless turned on in Settings), over every screen. Signing out is the way past it. */
function LockHost() {
  const { phase, signOut } = useSession();
  return (
    <AppLock
      appName="RV Workspace"
      signedOut={phase === 'signedOut'}
      onSignOut={() => void signOut()}
      onTurnedOff={lockTurnedOff}
    />
  );
}
const lockTurnedOff = () => showToast({ text: 'App lock is off: this phone has no screen lock set up any more.', tone: 'bad' });

/**
 * Branded crash screen (expo-router picks up this export) for when a screen
 * throws while rendering; "Try again" re-mounts the route. It sits outside the
 * providers, so it uses only plain components.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useCrashReport(error);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: 64, paddingHorizontal: spacing.lg, gap: spacing.xl }}>
      <Logo />
      <Card style={{ gap: spacing.md, alignItems: 'center' }}>
        <T kind="h2">Something went wrong</T>
        <T style={{ textAlign: 'center' }}>This screen hit a problem. Your work is safe on our server. Please try again.</T>
        <Button label="Try again" variant="primary" icon="refresh" onPress={() => void retry()} style={{ alignSelf: 'stretch' }} />
      </Card>
    </View>
  );
}

const header = {
  headerStyle: { backgroundColor: colors.bg },
  headerTintColor: colors.ink,
  headerTitleStyle: { fontFamily: font.heading, fontSize: 18, color: colors.ink },
  headerBackButtonDisplayMode: 'minimal' as const,
  headerShadowVisible: false,
  contentStyle: { backgroundColor: colors.bg },
  // The ☰ menu on every inner screen, so any folder is one tap away (screens with their own button keep it).
  headerRight: () => <MenuButton />,
};

function Gate() {
  const { phase, me, access, meError, retry, signOut } = useSession();

  useEffect(() => {
    if (phase !== 'loading') SplashScreen.hideAsync().catch(() => {});
  }, [phase]);

  if (phase === 'loading') return <View style={{ flex: 1, backgroundColor: colors.bg }} />;

  if (phase === 'signedIn' && (!me || !access.allowed)) {
    const notStaff = !!me && !access.allowed;
    return (
      <Screen edges={['top', 'bottom']}>
        <Logo />
        <Card style={{ gap: spacing.md, marginTop: spacing.xl }}>
          <T kind="h2">{notStaff ? 'This app is for the Autobacs team' : 'Could not load your details'}</T>
          <T>
            {notStaff
              ? 'You signed in with an account that is not on a team. Use your staff login, or ask your team head to add you.'
              : meError instanceof ApiError && meError.notAvailable
                ? 'The server is being updated. Please try again in a minute.'
                : errorMessage(meError)}
          </T>
          {notStaff ? null : <Button label="Try again" variant="primary" onPress={retry} />}
          <Button label="Sign out" variant={notStaff ? 'primary' : 'ghost'} onPress={() => void signOut()} />
        </Card>
      </Screen>
    );
  }

  const signedIn = phase === 'signedIn' && !!me && access.allowed;
  return (
    <>
    {signedIn && !IN_EXPO_GO ? <PushHost /> : null}
    <Stack screenOptions={header}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="search" options={{ title: 'Search' }} />
        <Stack.Screen name="tasks/[id]" options={{ title: 'Task' }} />
        <Stack.Screen name="jobs/[id]" options={{ title: 'Job' }} />
        <Stack.Screen name="jobs/new" options={{ title: 'New project' }} />
        <Stack.Screen name="inbox" options={{ title: 'Notifications' }} />
        <Stack.Screen name="notification-settings" options={{ title: 'Notification settings' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="tasks/lists" options={{ title: 'Folders and lists' }} />
        <Stack.Screen name="tasks/new" options={{ title: 'New task', presentation: 'modal' }} />
        <Stack.Screen name="problems/index" options={{ title: 'Problems log' }} />
        <Stack.Screen name="problems/new" options={{ title: 'Report a problem' }} />
        <Stack.Screen name="problems/[id]" options={{ title: 'Problem' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.delays}>
        <Stack.Screen name="delays" options={{ title: 'My delays' }} />
        <Stack.Screen name="scorecard" options={{ title: 'Weekly scorecard' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.payments}>
        <Stack.Screen name="payments/index" options={{ title: 'Payments' }} />
        <Stack.Screen name="payments/new" options={{ title: 'Raise an expense' }} />
        <Stack.Screen name="payments/supplier" options={{ title: 'Pay a supplier' }} />
        <Stack.Screen name="payments/fuel" options={{ title: 'Fuel / travel claim' }} />
        <Stack.Screen name="payments/[id]" options={{ title: 'Payment' }} />
        <Stack.Screen name="payments/edit" options={{ title: 'Edit payment' }} />
        <Stack.Screen name="payments/correct" options={{ title: 'Correct a payment record' }} />
        <Stack.Screen name="payments/imports/index" options={{ title: 'Imports' }} />
        <Stack.Screen name="payments/imports/[id]" options={{ title: 'Import' }} />
        <Stack.Screen name="payments/subscriptions/index" options={{ title: 'Subscriptions and dues' }} />
        <Stack.Screen name="payments/subscriptions/form" options={{ title: 'Subscription' }} />
        <Stack.Screen name="payments/subscriptions/[id]" options={{ title: 'Subscription' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.paymentsDesk}>
        <Stack.Screen name="payments/manual" options={{ title: 'Add a payment already made' }} />
        <Stack.Screen name="payments/reimbursements" options={{ title: 'Reimbursements' }} />
        <Stack.Screen name="payments/pay-many/index" options={{ title: 'Pay many in one transfer' }} />
        <Stack.Screen name="payments/pay-many/[id]" options={{ title: 'Pay many' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.supplierCredit}>
        <Stack.Screen name="supplier-ledger/[id]" options={{ title: 'Supplier credit' }} />
        <Stack.Screen name="payments/bills/index" options={{ title: 'Bills we owe suppliers' }} />
        <Stack.Screen name="payments/bills/form" options={{ title: 'Supplier bill' }} />
        <Stack.Screen name="payments/bills/[id]" options={{ title: 'Supplier bill' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.bankTransfers}>
        <Stack.Screen name="bank-transfers" options={{ title: 'Bank transfers' }} />
        <Stack.Screen name="bank-transfer/[id]" options={{ title: 'Bank transfer' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.roavPoints}>
        <Stack.Screen name="roav-points" options={{ title: 'My Roav Points' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.workQueues.length > 0}>
        <Stack.Screen name="work-queue" options={{ title: 'Order work' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.returnQueues.length > 0}>
        <Stack.Screen name="returns" options={{ title: 'Returns' }} />
        <Stack.Screen name="return/[id]" options={{ title: 'Return' }} />
        <Stack.Screen name="return/new" options={{ title: 'Raise a return' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.extraCharges}>
        <Stack.Screen name="extra-charges" options={{ title: 'Extra charges' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.payLater}>
        <Stack.Screen name="pay-later" options={{ title: 'Pay later' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.suppliers}>
        <Stack.Screen name="suppliers" options={{ title: 'Suppliers' }} />
        <Stack.Screen name="supplier/[id]" options={{ title: 'Supplier' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.enquiries}>
        <Stack.Screen name="enquiries" options={{ title: 'Supplier enquiries' }} />
        <Stack.Screen name="enquiry/[id]" options={{ title: 'Supplier enquiry' }} />
        <Stack.Screen name="enquiry/edit/[id]" options={{ title: 'Enquiry' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.followUps}>
        <Stack.Screen name="follow-ups" options={{ title: 'Follow-ups' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.calendar}>
        <Stack.Screen name="calendar/index" options={{ title: 'Sales calendar' }} />
        <Stack.Screen name="calendar/new" options={{ title: 'New on the calendar', presentation: 'modal' }} />
        <Stack.Screen name="calendar/event/[id]" options={{ title: 'Calendar event', presentation: 'modal' }} />
        <Stack.Screen name="calendar/lead/[id]" options={{ title: 'Follow-up', presentation: 'modal' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.salesInbox}>
        <Stack.Screen name="sales-inbox" options={{ title: 'Sales inbox' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.whatsappChats}>
        <Stack.Screen name="whatsapp-chats" options={{ title: 'WhatsApp chats' }} />
        <Stack.Screen name="whatsapp-chat/[phone]" options={{ title: 'WhatsApp chat' }} />
        <Stack.Screen name="instagram-chat/[id]" options={{ title: 'Instagram chat' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.calls}>
        <Stack.Screen name="calls" options={{ title: 'Calls' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.salesReport}>
        <Stack.Screen name="sales-report" options={{ title: 'Sales team report' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.salesCoupons}>
        <Stack.Screen name="sales-coupons" options={{ title: 'Gift coupons' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.allPayments}>
        <Stack.Screen name="all-payments" options={{ title: 'All payments' }} />
        <Stack.Screen name="customer-money/[id]" options={{ title: 'Customer money' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.qrCoupons}>
        <Stack.Screen name="qr-coupons" options={{ title: 'QR coupons' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.productQuestions}>
        <Stack.Screen name="product-questions" options={{ title: 'Product questions' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.salesPlaybook}>
        <Stack.Screen name="sales-playbook" options={{ title: 'Sales playbook' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.marketing}>
        <Stack.Screen name="marketing/index" options={{ title: 'Marketing' }} />
        <Stack.Screen name="marketing/coupons" options={{ title: 'Coupons' }} />
        <Stack.Screen name="marketing/coupon-edit" options={{ title: 'Coupon' }} />
        <Stack.Screen name="marketing/banner-edit" options={{ title: 'Promo banner' }} />
        <Stack.Screen name="marketing/banners" options={{ title: 'Promo banners' }} />
        <Stack.Screen name="marketing/leads" options={{ title: 'Leads' }} />
        <Stack.Screen name="marketing/lead" options={{ title: 'Lead' }} />
        <Stack.Screen name="marketing/orders" options={{ title: 'Orders' }} />
        <Stack.Screen name="marketing/festival" options={{ title: 'Festival theme' }} />
        <Stack.Screen name="marketing/consultations" options={{ title: 'Consultations' }} />
        <Stack.Screen name="marketing/instagram" options={{ title: 'Instagram auto-DM' }} />
        <Stack.Screen name="marketing/instagram-rule" options={{ title: 'Rule' }} />
        <Stack.Screen name="marketing/campaigns" options={{ title: 'Campaigns' }} />
        <Stack.Screen name="marketing/campaign" options={{ title: 'Campaign' }} />
        <Stack.Screen name="marketing/spin" options={{ title: 'Spin to win' }} />
        <Stack.Screen name="marketing/spin-new" options={{ title: 'New spin campaign' }} />
        <Stack.Screen name="marketing/spin-campaign" options={{ title: 'Spin campaign' }} />
        <Stack.Screen name="marketing/spin-prize" options={{ title: 'Prize' }} />
        {/* Catalogue and content (batch 5): products, brands, categories, vehicles, blog, page SEO. */}
        <Stack.Screen name="marketing/products" options={{ title: 'Products' }} />
        <Stack.Screen name="marketing/linked-products" options={{ title: 'Products' }} />
        <Stack.Screen name="marketing/product-sets" options={{ title: 'Offers and size classes' }} />
        <Stack.Screen name="marketing/product-new" options={{ title: 'New product' }} />
        <Stack.Screen name="marketing/product-edit" options={{ title: 'Product' }} />
        <Stack.Screen name="marketing/brands" options={{ title: 'Brands' }} />
        <Stack.Screen name="marketing/brand-edit" options={{ title: 'Brand' }} />
        <Stack.Screen name="marketing/categories" options={{ title: 'Categories' }} />
        <Stack.Screen name="marketing/category-edit" options={{ title: 'Category' }} />
        <Stack.Screen name="marketing/vehicles" options={{ title: 'Vehicles' }} />
        <Stack.Screen name="marketing/vehicle-edit" options={{ title: 'Vehicle' }} />
        <Stack.Screen name="marketing/blog" options={{ title: 'Blog & media' }} />
        <Stack.Screen name="marketing/post-edit" options={{ title: 'Post' }} />
        <Stack.Screen name="marketing/post-new" options={{ title: 'New post' }} />
        <Stack.Screen name="marketing/media-edit" options={{ title: 'Photo or video' }} />
        <Stack.Screen name="marketing/seo" options={{ title: 'Page SEO' }} />
        <Stack.Screen name="customer-messages" options={{ title: 'Messages to customers' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.roavPointsAll}>
        <Stack.Screen name="roav-points-all" options={{ title: 'Roav Points' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.sprocket}>
        <Stack.Screen name="workflows/index" options={{ title: 'Workflows' }} />
        <Stack.Screen name="workflows/[id]" options={{ title: 'Workflow' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.partners}>
        <Stack.Screen name="partners/index" options={{ title: 'Supplier partners' }} />
        <Stack.Screen name="partners/new" options={{ title: 'Add supplier login' }} />
        <Stack.Screen name="partners/account/[id]" options={{ title: 'Supplier partner' }} />
        <Stack.Screen name="partners/listing/[id]" options={{ title: 'Supplier product' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.siteErrors}>
        <Stack.Screen name="site-errors" options={{ title: 'Website errors' }} />
        <Stack.Screen name="site-error" options={{ title: 'Website error' }} />
        <Stack.Screen name="feature-switches" options={{ title: 'Feature switches' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.adminDesk}>
        <Stack.Screen name="support" options={{ title: 'Support' }} />
        <Stack.Screen name="support-ticket" options={{ title: 'Ticket' }} />
        <Stack.Screen name="product-reviews" options={{ title: 'Product reviews' }} />
        <Stack.Screen name="stock-requests" options={{ title: 'Stock requests' }} />
        <Stack.Screen name="overview" options={{ title: 'Company overview' }} />
        <Stack.Screen name="team-activity" options={{ title: 'Team activity' }} />
        <Stack.Screen name="revenue" options={{ title: 'Company revenue' }} />
        <Stack.Screen name="staff-teams" options={{ title: 'Staff and teams' }} />
        <Stack.Screen name="reels" options={{ title: 'Customer reels' }} />
        <Stack.Screen name="press" options={{ title: 'Press coverage' }} />
        <Stack.Screen name="press-edit" options={{ title: 'Story' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.googleReviews}>
        <Stack.Screen name="google-reviews" options={{ title: 'Google reviews' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.orderClaims}>
        <Stack.Screen name="order-claims" options={{ title: 'Website orders' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.quotations}>
        <Stack.Screen name="quotations/index" options={{ title: 'Quotations' }} />
        <Stack.Screen name="quotations/[id]" options={{ title: 'Quotation' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.newQuotation}>
        <Stack.Screen name="quotations/new" options={{ title: 'New quotation' }} />
        <Stack.Screen name="quotations/pay-first" options={{ title: 'Payment first' }} />
        <Stack.Screen name="quotations/edit/[id]" options={{ title: 'Edit quotation' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.customers}>
        <Stack.Screen name="customers" options={{ title: 'Customers · B2B / B2C' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.pastSales}>
        <Stack.Screen name="past-sales" options={{ title: 'Past sales' }} />
        <Stack.Screen name="past-sale" options={{ title: 'Past sale' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.salesRatings}>
        <Stack.Screen name="sales-ratings" options={{ title: 'Service ratings' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.approvals}>
        <Stack.Screen name="price-corrections" options={{ title: 'Price corrections' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && (access.approvals || access.approvalsTab)}>
        <Stack.Screen name="approvals" options={{ title: 'Waiting for approval' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.teamSummary}>
        <Stack.Screen name="team" options={{ title: 'Team summary' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && canOpenOrders(access)}>
        <Stack.Screen name="orders/[id]" options={{ title: 'Order' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.websiteLeads}>
        <Stack.Screen name="leads/[id]" options={{ title: 'Website lead' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && accessFor(me).metaLeads}>
        {/* The role alone, not the switch: a link from a notification then says it is switched off. */}
        <Stack.Screen name="meta-leads/[id]" options={{ title: 'Meta lead' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && (access.hotSoup || access.teamSummary)}>
        <Stack.Screen name="hot-soup" options={{ title: 'Hot soup' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.handover}>
        <Stack.Screen name="handover/index" options={{ title: 'Handover' }} />
        <Stack.Screen name="handover/new" options={{ title: 'Record a resignation' }} />
        <Stack.Screen name="handover/[id]" options={{ title: 'Handover' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.extraReceived}>
        <Stack.Screen name="extra-received" options={{ title: 'Extra payments received' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.gstInvoices}>
        <Stack.Screen name="gst-invoices" options={{ title: 'GST invoices' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.refunds}>
        <Stack.Screen name="refunds" options={{ title: 'Refunds' }} />
        <Stack.Screen name="return-refund/[id]" options={{ title: 'Return refund' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.supplierCredit}>
        <Stack.Screen name="supplier-credit" options={{ title: 'Supplier credit' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.profile}>
        <Stack.Screen name="profile" options={{ title: 'My profile' }} />
        <Stack.Screen name="password" options={{ title: 'Change password' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.myTeam}>
        <Stack.Screen name="members" options={{ title: 'My team' }} />
        <Stack.Screen name="past-members/index" options={{ title: 'Past members' }} />
        <Stack.Screen name="past-members/[id]" options={{ title: 'Past member' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.learning}>
        <Stack.Screen name="lessons/index" options={{ title: 'Lessons' }} />
        <Stack.Screen name="lessons/new" options={{ title: 'Post a lesson' }} />
        <Stack.Screen name="lessons/[id]" options={{ title: 'Lesson' }} />
        <Stack.Screen name="training/index" options={{ title: 'Training' }} />
        <Stack.Screen name="training/[id]" options={{ title: 'Training' }} />
        <Stack.Screen name="training/assign" options={{ title: 'Assign a training' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.priceTools}>
        <Stack.Screen name="price-calculator" options={{ title: 'Price calculator' }} />
        <Stack.Screen name="shipping-calculator" options={{ title: 'Shipping fee calculator' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.help}>
        <Stack.Screen name="help" options={{ title: 'Help' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.sprocket}>
        <Stack.Screen name="sprocket" options={{ title: 'Sprocket' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.deliveryFees}>
        <Stack.Screen name="delivery-fees" options={{ title: 'Delivery fees' }} />
      </Stack.Protected>
      {/* ── ops parity: couriers, installers, set up training ── */}
      <Stack.Protected guard={signedIn && access.couriers}>
        <Stack.Screen name="couriers/index" options={{ title: 'Courier partners' }} />
        <Stack.Screen name="couriers/[id]" options={{ title: 'Courier partner' }} />
        <Stack.Screen name="couriers/pay" options={{ title: 'Record a payment' }} />
        <Stack.Screen name="couriers/expense" options={{ title: 'Courier expense' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.installerSteps}>
        <Stack.Screen name="installer-requests" options={{ title: 'Installer needed' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.installers}>
        <Stack.Screen name="installers/index" options={{ title: 'Installers' }} />
        <Stack.Screen name="installers/[id]" options={{ title: 'Installer' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && access.learning && access.trainingPaths}>
        <Stack.Screen name="training/paths/index" options={{ title: 'Set up training' }} />
        <Stack.Screen name="training/paths/[id]" options={{ title: 'Training' }} />
      </Stack.Protected>
    </Stack>
    </>
  );
}

/**
 * Expo Go (the test app opened from a QR code) has no phone notifications on
 * Android and throws when asked for them, so they are left off there. The
 * installed app is never Expo Go.
 */
const IN_EXPO_GO = isRunningInExpoGo();

// Test mode only: when the sign-in state flips, the navigator reports its new
// screen list as an "unhandled action". Nothing is wrong and the installed app
// never shows it; keep it out of the tester's way.
if (__DEV__) LogBox.ignoreLogs(["The action 'ROUTE_NAMES_CHANGED'"]);

/** Phone notifications for whoever is signed in (registers the token, handles taps). */
function PushHost() {
  usePush();
  return null;
}

/** A new version was downloaded over the air: one tap to use it now. */
function UpdateBanner() {
  const { ready, restart } = useOtaUpdate();
  if (!ready) return null;
  return (
    <View
      style={{
        position: 'absolute', left: 12, right: 12, bottom: 96, backgroundColor: colors.snack, borderRadius: 14,
        padding: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
      }}
    >
      <Text style={{ fontFamily: font.medium, fontSize: 14, color: colors.white, flex: 1 }}>A new version of the app is ready.</Text>
      <Text onPress={restart} accessibilityRole="button" style={{ fontFamily: font.bold, fontSize: 14, color: colors.greenOnDark }}>
        Restart now
      </Text>
    </View>
  );
}

/** Makes it impossible to mistake demo data for the real thing. */
function DemoRibbon() {
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', bottom: 92, left: 12, backgroundColor: colors.warnSoft, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 2 }}
    >
      <Text style={{ fontFamily: font.bold, fontSize: 10, color: colors.warn, letterSpacing: 1 }}>DEMO DATA</Text>
    </View>
  );
}
