'use client';

import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AlarmClock, CalendarDays, BarChart3, ChartLine, MessageCircle, BookOpen, BookOpenCheck, GraduationCap, Handshake, LayoutDashboard, Users, KeyRound, Banknote, PlusCircle, ReceiptText, FileText, BadgeCheck, PackageCheck, PackageSearch, PhoneCall, PhoneIncoming, Wallet, Truck, MessagesSquare, Landmark, Factory, ListTodo, LifeBuoy, History, Undo2, Contact, Megaphone, UserMinus, Coins, Hourglass, Star, Trophy, Calculator, MessageCircleQuestion, MessageSquareQuote, ThumbsUp, HandCoins, IndianRupee, ClipboardCheck, UserCog, Bug, Building2, Lightbulb, Flame, MapPin, TicketPercent, Inbox, MessageSquareText, ToggleRight, QrCode, Workflow, Wrench } from 'lucide-react';
import SprocketIcon from '@/components/sprocket/SprocketIcon';
import type { LucideIcon } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useChatUnreadTotal } from '@/hooks/queries/useTeamChat';
import NotificationBell from '@/components/notifications/NotificationBell';
import PanelShell from '@/components/panel/PanelShell';
import CompanyCalendarLink from '@/components/companyCalendar/CompanyCalendarLink';
import { offMenuTitle } from '@/components/panel/offMenuTitles';
import ViewWebsiteLink from '@/components/panel/ViewWebsiteLink';
import { TEAM_MORE_HREFS, layoutTeamNav } from './teamNavLayout';
import ChampionBanner from '@/components/incentives/ChampionBanner';
import MyLevelLink from '@/components/incentives/MyLevelLink';
import { MARKETING_BASE } from '@/lib/usePanel';
import { MARKETING_AREAS } from './marketingAreas';
import CallProvider from '@/components/calls/CallProvider';
import { ChatStreamProvider } from '@/hooks/useChatStream';
import ProjectReminderPopup from '@/components/tasks/ProjectReminderPopup';
import NewWorkPopup from '@/components/notifications/NewWorkPopup';
import IncomingCallCard from '@/components/staff/calls/IncomingCallCard';
import LiveWorkSync from '@/components/notifications/LiveWorkSync';
import FeatureLiveSync from '@/components/features/FeatureLiveSync';
import FeatureOff from '@/components/features/FeatureOff';
import { useFeatureFlags } from '@/lib/features/useFeature';
import { TEAM_PANEL_ROUTES, isRouteOff, routeFeature } from '@/lib/features/routeFeatures';
import { LateTasksPrompt } from '@/components/tasks/lateDates';

type NavItem = { href: string; label: string; icon: LucideIcon };

/** Links per team. The API enforces the same split; this only hides what would 403. */
const PASSWORD_PATH = '/team/password';

// Which pages fold under "More", and the order and headings of the rest: teamNavLayout.ts.
export { TEAM_MORE_HREFS };

/** Exported for lib/workflows/workflows.test.ts: a guide may only link to a page its reader has here. */
export function navFor(team: string, isHead: boolean, canSell: boolean, installerJourney = false, lifeCycle = false): NavItem[] {
  const nav: NavItem[] = [
    { href: '/team', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/team/chat', label: 'Team chat', icon: MessagesSquare },
    // Every team: the read-only AI assistant (today's briefing, quick look-ups).
    { href: '/team/sprocket', label: 'Sprocket', icon: SprocketIcon },
    // Every team: step-by-step guides to this person's own jobs (lib/workflows).
    { href: '/team/workflows', label: 'Workflows', icon: Workflow },
    // Every team: heads give tasks to their team, members keep their own.
    { href: '/team/tasks', label: 'Tasks', icon: ListTodo },
    // Every team: what each person owns that is late, due today or pending.
    { href: '/team/delays', label: 'My delays', icon: AlarmClock },
    // Every team: what I hold, how hot it is — where the 5:30 pm summary opens.
    { href: '/team/hot-soup', label: 'Hot soup', icon: Flame },
    // Every team: my week in numbers (a head: the team's) — leads, quotes, hot soup, tasks.
    { href: '/team/scorecard', label: 'Weekly scorecard', icon: ClipboardCheck },
    // Every team: problems people hit, what they tried, and how they solved them.
    { href: '/team/problems', label: 'Problems', icon: Lightbulb },
    // Every team: training that heads and admins post.
    { href: '/team/lessons', label: 'Lessons', icon: GraduationCap },
    { href: '/team/training', label: 'Training', icon: BookOpenCheck },
    { href: '/team/handover', label: 'Handover', icon: Handshake },
    // Every team: who used to be here, and the work they did.
    { href: '/team/past-members', label: 'Past members', icon: UserMinus },
  ];
  /*
    The paid list, split in two so "what still needs doing" is not buried under
    everything ever sold. Both go to every team that had the single list before,
    so nobody loses sight of an order — it just moves across once delivered.
  */
  const paid: NavItem = { href: '/team/orders', label: 'Order processing', icon: BadgeCheck };
  const delivered: NavItem = { href: '/team/orders/delivered', label: 'Delivered', icon: PackageCheck };
  // GTM and Marketing: follow-ups, dues, meetings and tasks by date (the API decides who sees what).
  if (team === 'sales' || team === 'marketing') nav.push({ href: '/team/calendar', label: 'Sales calendar', icon: CalendarDays });
  // GTM: every lead source in one WhatsApp-style inbox (owner 2026-12-18).
  if (team === 'sales') nav.push({ href: '/team/sales-inbox', label: 'Sales inbox', icon: MessageSquareText });
  // GTM: every lead source in one place, a tab each (owner 2026-12-16). The lists below stay as they were.
  if (team === 'sales') nav.push({ href: '/team/follow-ups', label: 'Follow-ups', icon: Inbox });
  // GTM: everyone sees the leads sheet; only the head and leads take one (the API decides).
  if (team === 'sales') nav.push({ href: '/team/leads', label: 'Website leads', icon: Contact });
  // Rows from the sales lead sheet: GTM and the Marketing head (the API decides who edits).
  if (team === 'sales' || (team === 'marketing' && isHead)) nav.push({ href: '/team/meta-leads', label: 'Meta leads', icon: Megaphone });
  // Customer WhatsApp chats answered by the assistant: GTM only (the API decides).
  if (team === 'sales') nav.push({ href: '/team/whatsapp-chats', label: 'WhatsApp chats', icon: MessageCircle });
  // Customer phone calls to the business number (Exotel): GTM only (the API decides).
  if (team === 'sales') nav.push({ href: '/team/calls', label: 'Calls', icon: PhoneIncoming });
  // New orders whose customer has to be called: all of GTM, once the order life cycle is switched on.
  if (team === 'sales' && lifeCycle) nav.push({ href: '/team/customer-calls', label: 'Customers to call', icon: PhoneCall });
  // GTM: how we talk to customers and close a sale. Static reference, no API (lib/sales/salesPlaybook.ts).
  if (team === 'sales') nav.push({ href: '/team/sales-playbook', label: 'Sales playbook', icon: BookOpen });
  // Everyone who scanned a campaign QR and what they bought. View only; Marketing runs the campaigns.
  if (team === 'sales') nav.push({ href: '/team/sales/qr-coupons', label: 'QR coupons', icon: QrCode });
  // GTM sellers (head, leads and — for now — executives; the server's canSell). Customer support has no other tools yet.
  if (team === 'sales' && canSell) {
    nav.push(
      { href: '/team/sales/new', label: 'New quotation', icon: PlusCircle },
      { href: '/team/sales/pay-first', label: 'Payment first', icon: Banknote },
      { href: '/team/sales/quotations', label: 'Quotations', icon: FileText },
      // One-time coupon for a customer who buys on the website (credited to the seller when paid).
      { href: '/team/sales/coupons', label: 'Coupons', icon: TicketPercent },
      { href: '/team/sales', label: isHead ? 'Team orders' : 'My orders', icon: ReceiptText },
      { href: '/team/decisions', label: 'Customer decisions', icon: PhoneCall },
    );
    if (isHead) nav.push(paid, delivered);
  }
  // Procurement: one "Orders" item, with "To do" and "All in progress" tabs (the
  // latter is the "Order processing" list) — two items for one job confused people.
  // Procurement also reads Deliveries: it is where overdue parcels wait for a reason.
  if (team === 'procurement') nav.push({ href: '/team/procurement', label: 'Orders', icon: PackageSearch }, { href: '/team/deliveries', label: 'Deliveries', icon: Truck }, delivered);
  // Accounts decides what procurement and every team raise: one list across orders.
  if (team === 'accounts') nav.push({ href: '/team/approvals', label: 'Approvals', icon: ClipboardCheck }, { href: '/team/refunds', label: 'Refunds', icon: Wallet }, paid, delivered);
  // Dispatched orders still waiting for the GST invoice Accounts makes in Zoho.
  if (team === 'accounts') nav.push({ href: '/team/gst-invoices', label: 'GST invoices', icon: ReceiptText });
  if (team === 'operations') nav.push({ href: '/team/deliveries', label: 'Deliveries', icon: Truck }, paid, delivered);
  // Orders the team marked "customer needs an installer": Operations finds one (owner, 2026-12-29).
  // GTM and Procurement have their own steps once the installer journey is switched on.
  if (team === 'operations' || (installerJourney && (team === 'sales' || team === 'procurement'))) nav.push({ href: '/team/installer-requests', label: 'Installer needed', icon: Wrench });
  // Operations runs the installer map on the website and in the app (owner, 2026-12-14).
  if (team === 'operations') nav.push({ href: '/team/installers', label: 'Installers', icon: MapPin });
  if (team === 'marketing') nav.push(...MARKETING_AREAS.map(({ href, label, icon }) => ({ href, label, icon })));
  // Every approval the Marketing head may decide, in one place (owner, 2026-12-12) — the server picks the kinds.
  // Every head decides leave and task dates there (Accounts has the link already).
  if (isHead && team !== 'accounts') nav.push({ href: '/team/approvals', label: 'Approvals', icon: ClipboardCheck });
  // The Marketing head answers out-of-stock website orders (no seller, no sales head) — the server's can.decide.
  if (team === 'marketing' && isHead) nav.push({ href: '/team/decisions', label: 'Customer decisions', icon: PhoneCall });
  // Developer (DevOps): every problem customers hit on the website, to fix and mark resolved.
  if (team === 'developer') nav.push({ href: '/team/site-errors', label: 'Website errors', icon: Bug });
  // Developer head only (the API enforces it): how visitors use the website, totals only.
  if (team === 'developer' && isHead) nav.push({ href: '/team/customer-behaviour', label: 'Customer behaviour', icon: ChartLine });
  // Developer head only: turn app features on/off without a deploy (the API enforces it).
  if (team === 'developer' && isHead) nav.push({ href: '/team/features', label: 'Feature switches', icon: ToggleRight });
  /*
    Returns: operations checks, picks up and inspects; procurement handles suppliers;
    accounts sends the customer refund (the Refunds page, "Returned items" tab) and
    confirms supplier money;
    sellers raise returns for customers and follow their own.
  */
  // The marketing head follows website-order returns (no seller) to call the customer.
  if (['operations', 'procurement', 'accounts'].includes(team) || (team === 'sales' && canSell) || (team === 'marketing' && isHead)) {
    nav.push({ href: '/team/returns', label: 'Returns', icon: Undo2 });
  }
  /*
    Payment requests: supplier payments (procurement), expenses (EVERY team —
    anyone can need fuel, a courier or a tool), and approving them (accounts).
    No list here: the API decides what each person may raise and see, and
    hiding the menu from a team that is allowed to claim is how GTM ended up
    paying its own fuel.
  */
  // Bank transfers on sales orders: accounts confirms them, GTM follows its own.
  if (team === 'accounts' || (team === 'sales' && canSell)) nav.push({ href: '/team/bank-transfers', label: 'Bank transfers', icon: Landmark });
  // Extra amounts on paid orders: GTM asks, accounts approves.
  if (team === 'accounts' || (team === 'sales' && canSell)) nav.push({ href: '/team/extra-charges', label: 'Extra charges', icon: Coins });
  // Money customers paid outside the website, added by the admin / Marketing head: accounts reads it (marketing has it in its own panel).
  if (team === 'accounts') nav.push({ href: '/team/extra-received', label: 'Extra payments received', icon: Wallet });
  // Pre-orders: token paid, balance to come. Procurement has them in its own orders queue;
  // its head also approves on-order bookings there.
  if (team === 'accounts' || team === 'operations' || (team === 'sales' && canSell) || (team === 'procurement' && isHead)) nav.push({ href: '/team/pre-orders', label: team === 'procurement' ? 'On-order approvals' : 'Pre-orders', icon: PackageCheck });
  // Orders the admin let ship before payment: accounts follows the money, the GTM head the customers.
  if (team === 'accounts' || (team === 'sales' && isHead)) nav.push({ href: '/team/pay-later', label: 'B2B / B2C · Pay later', icon: Hourglass });
  // Customer accounts business (B2B) / personal (B2C): accounts only (the API refuses everyone else).
  if (team === 'accounts') nav.push({ href: '/team/customers', label: 'Customers · B2B / B2C', icon: Building2 });
  // Sales made before the website: GTM enters its own, accounts corrects and deletes.
  if (team === 'accounts' || (team === 'sales' && canSell)) nav.push({ href: '/team/past-sales', label: 'Past sales', icon: History });
  nav.push({ href: '/team/payments', label: 'Payments', icon: Banknote });
  if (team === 'procurement' || team === 'accounts') nav.push({ href: '/team/suppliers', label: 'Suppliers', icon: Factory });
  // Courier partners (kept apart from suppliers): procurement and operations record, accounts approves.
  if (team === 'procurement' || team === 'operations' || team === 'accounts') nav.push({ href: '/team/couriers', label: 'Courier partners', icon: Truck });
  // Procurement's own tools: ask suppliers for prices on WhatsApp; work out a price.
  if (team === 'procurement') {
    nav.push(
      // How suppliers did on past orders.
      { href: '/team/supplier-ratings', label: 'Supplier ratings', icon: Star },
      // Autobacs Partner: supplier sign-ups, their products, price changes, margin rules.
      { href: '/team/partners', label: 'Supplier partners', icon: Handshake },
      { href: '/team/supplier-enquiries', label: 'Supplier enquiries', icon: MessageSquareQuote },
      { href: '/team/price-calculator', label: 'Price calculator', icon: Calculator },
      { href: '/team/shipping-calculator', label: 'Shipping calculator', icon: Truck },
      // The courier rates customers are charged at checkout (rates only; switches stay admin).
      { href: '/team/delivery-fees', label: 'Delivery fees', icon: IndianRupee },
    );
  }
  // GTM head only: customers' ratings of the salespeople (read only). The API refuses other heads.
  // GTM: everyone (the head included) sees their OWN Roav Points; the API scopes it to them.
  if (team === 'sales') {
    nav.push(
      { href: '/team/roav-points', label: 'My Roav Points', icon: Trophy },
      { href: '/team/roav-points/calculator', label: 'Points calculator', icon: Calculator },
    );
  }
  // Accounts: everyone's Roav Points, view only (the API allows admin + accounts).
  if (team === 'accounts') nav.push({ href: '/team/roav-points/all', label: 'Roav Points', icon: Trophy });
  // Sales sends Google review screenshots; the marketing head checks them (the API decides who may).
  if (team === 'sales' || (team === 'marketing' && isHead)) nav.push({ href: '/team/google-reviews', label: 'Google reviews', icon: ThumbsUp });
  // A seller claims a website order they handled by phone; the marketing head approves it.
  if (canSell || (team === 'marketing' && isHead)) nav.push({ href: '/team/order-claims', label: canSell ? 'Claim a website order' : 'Claimed website orders', icon: HandCoins });
  // Customers' questions on product pages: GTM answers or hides them (the API allows GTM + admin).
  if (team === 'sales') nav.push({ href: '/team/questions', label: 'Product questions', icon: MessageCircleQuestion });
  if (isHead && team === 'sales') nav.push({ href: '/team/sales-report', label: 'Sales team report', icon: BarChart3 });
  if (isHead && team === 'sales') nav.push({ href: '/team/sales-ratings', label: 'Service ratings', icon: Star });
  // HR team: its own panel at /hr (attendance, employees, leave, payroll). The HR API decides access.
  if (team === 'hr') nav.push({ href: '/hr', label: 'HR panel', icon: UserCog });
  nav.push({ href: '/team/members', label: 'My team', icon: Users });
  // Every team: how to use the panel (lib/help/teamFaq.ts).
  nav.push({ href: '/team/help', label: 'Help', icon: LifeBuoy });
  return nav;
}

/** Staff panel shell: sidebar on desktop, a menu button that slides it in on phones. */
export default function TeamLayoutClient({
  userName,
  team,
  teamLabel,
  isHead,
  roleLabel,
  canSell = false,
  canChangePassword = true,
  children,
}: {
  userName: string;
  team: string;
  teamLabel: string;
  isHead: boolean;
  /** "GTM head", "GTM lead", "Procurement head", "Member"… */
  roleLabel?: string;
  /** GTM head and leads: the selling tools in the menu. */
  canSell?: boolean;
  /** False for company accounts: their password is managed by the admin. */
  canChangePassword?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { logout, user } = useAuth();
  const unread = useChatUnreadTotal();
  const signOut = async () => {
    await logout();
    router.push('/login');
  };

  // Feature switches (Developer head, /team/features): an off feature leaves the menu
  // and its page shows "temporarily unavailable". Unknown → on, so an outage hides nothing.
  const flags = useFeatureFlags('team-panel');
  const pageOff = isRouteOff(TEAM_PANEL_ROUTES, pathname, flags);
  // Links to a switched-off page elsewhere in the panel (a "WhatsApp" button on a lead, a help
  // answer) are hidden by globals.css, keyed on this attribute. The menu is filtered above.
  const teamOffKeys = flags ? Object.keys(flags).filter((k) => flags[k] === false).sort().join(' ') : '';
  useEffect(() => {
    const root = document.documentElement;
    if (teamOffKeys) root.dataset.ffTeamOff = teamOffKeys;
    else delete root.dataset.ffTeamOff;
    return () => { delete root.dataset.ffTeamOff; };
  }, [teamOffKeys]);

  const items = navFor(team, isHead, canSell, flags?.['installer-journey'] === true, flags?.['life-cycle'] === true).filter(({ href }) => !isRouteOff(TEAM_PANEL_ROUTES, href, flags)).map(({ href, label, icon }) => ({
    href,
    label,
    icon,
    // Marketing screens and tasks have detail pages (a coupon, a campaign, one task) under them.
    active: pathname === href
      || ((href.startsWith(`${MARKETING_BASE}/`) || href === '/team/tasks' || href === '/team/problems' || href === '/team/workflows') && pathname.startsWith(`${href}/`)),
    count: href === '/team/chat' ? unread : undefined,
  }));
  const current = items.find((i) => i.active);
  // Order and headings by the team's daily work; "More" hangs off the last group.
  const { sections: groups, more } = layoutTeamNav(items, team);
  const sections = groups.map((group, i) => (i === groups.length - 1 ? { ...group, more } : group));

  return (
    // One chat live stream per tab, shared by calls and the Chat page.
    <ChatStreamProvider>
    <CallProvider>
      <PanelShell
        homeHref="/team"
        subtitle={`${teamLabel} Team`}
        sections={sections}
        // The live auth user once loaded, so a name or photo change shows without a reload.
        user={{ name: user?.name || userName, photoUrl: user?.avatarUrl, profileHref: '/team/profile', role: roleLabel || (isHead ? 'Team head' : 'Team member') }}
        footer={canChangePassword && (
          <Link href={PASSWORD_PATH} className="pn-side-link inline-flex items-center gap-1.5 text-xs">
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" /> Change password
          </Link>
        )}
        onLogout={signOut}
        // Every page: the menu is a slim icon strip that opens over the page on
        // hover, keyboard focus, or the menu button (phones, touch tablets).
        hoverRail
        // "Find a page" box at the top of the menu (/ or Ctrl/⌘+K).
        searchable
        // Tasks wants the room.
        tightPage={pathname === '/team/tasks' || pathname.startsWith('/team/tasks/')}
        heading={<h2 className="pn-title truncate text-lg text-gray-900 md:text-xl">{current?.label || offMenuTitle(pathname) || `${teamLabel} Team`}</h2>}
        // Everything waiting on this team in one place — approvals, refunds,
        // unread chat — so nobody opens each page to check. Every team gets the
        // website one click away, to check a product or a price as a customer sees it.
        actions={(
          <>
            {team === 'sales' && <span className="hidden md:inline-flex"><MyLevelLink /></span>}
            <CompanyCalendarLink href="/team/company-calendar" />
            <ViewWebsiteLink />
            <NotificationBell chatHref="/team/chat" />
          </>
        )}
      >
        {/* On a phone the bar has no room beside the page title, so my level gets its own line. */}
        {team === 'sales' && <div className="mb-3 empty:hidden md:hidden"><MyLevelLink /></div>}
        <ChampionBanner />
        {pageOff ? <FeatureOff name={routeFeature(TEAM_PANEL_ROUTES, pathname)?.name} /> : children}
        <ProjectReminderPopup tasksHref="/team/tasks" />
        <NewWorkPopup />
        {/* New tasks, approvals, hot soup and chat badges show without a reload. */}
        <LiveWorkSync />
        {team === 'sales' && <IncomingCallCard />}
        {/* A flipped feature switch shows within seconds, not at the next 60 s poll. */}
        <FeatureLiveSync />
        <LateTasksPrompt base="/team/tasks" />
      </PanelShell>
    </CallProvider>
    </ChatStreamProvider>
  );
}
