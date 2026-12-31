'use client';

import Link from 'next/link';
import { ChartLine, Bug, ClipboardCheck, Banknote, HandCoins, Users, PlusCircle, ReceiptText, FileText, BadgeCheck, PackageCheck, PackageSearch, PhoneCall, Wallet, Truck, Landmark, Contact, Megaphone, Coins, Hourglass, Building2, MapPin, ToggleRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { MARKETING_AREAS } from './marketingAreas';
import DailyTargetCard from '@/components/staff/salesActivity/DailyTargetCard';
import SalesMonthCard from '@/components/staff/salesActivity/SalesMonthCard';
import TeamPointsList from '@/components/incentives/TeamPointsList';
import { currentMonthIST } from '@/lib/incentives';

/** Still to come, per team. Shown so the team knows what is planned. */
const COMING_SOON: Record<string, string[]> = {
  sales: [],
  procurement: ['Reminders when an order has waited too long for a stock check or supplier proof'],
  accounts: ['Daily payment and refund reports'],
  operations: ['Reminders for parcels that have been in transit too long'],
  marketing: [
    'Orders and leads by source: Google Ads, Meta, website',
  ],
};

type Shortcut = { href: string; title: string; text: string; icon: LucideIcon };

const PAID: Shortcut = {
  href: '/team/orders', title: 'Order processing',
  text: 'Every paid order still being worked — website and GTM — with who sold it, the payment and where it is up to.', icon: BadgeCheck,
};

const DELIVERED: Shortcut = {
  href: '/team/orders/delivered', title: 'Delivered',
  text: 'Orders that reached the customer. Kept for the record — nothing further is needed.', icon: PackageCheck,
};

/** What each team can do — the same split the API enforces. */
function shortcutsFor(team: string | undefined, isHead: boolean, canSell: boolean): Shortcut[] {
  switch (team) {
    case 'sales': {
      // Everyone in GTM sees the leads sheet; sellers take leads from it.
      const leads: Shortcut = { href: '/team/leads', title: 'Website leads', text: 'People who almost bought or asked for help. Press Take lead to make one yours — everyone sees who has which lead.', icon: Contact };
      const metaLeads: Shortcut = { href: '/team/meta-leads', title: 'Meta leads', text: 'Enquiries from Facebook and Instagram ads, from the sales lead sheet. Updated every few minutes.', icon: Megaphone };
      // Customer support: the leads sheets only, for now (executives sell like leads — the server's canSell).
      if (!canSell) return [leads, metaLeads];
      const list: Shortcut[] = [
        leads,
        metaLeads,
        { href: '/team/sales/new', title: 'New quotation', text: 'For a customer on the phone or WhatsApp: pick products or add custom items, give offer prices, share the quotation PDF.', icon: PlusCircle },
        { href: '/team/sales/quotations', title: 'Quotations', text: 'Edit, share or cancel a quotation — and when the client agrees, create the order and send the payment link (split if needed).', icon: FileText },
        { href: '/team/sales', title: isHead ? 'Team orders' : 'My orders', text: 'Payment, stock, the supplier\'s photo and tracking — and a button to send them to the customer.', icon: ReceiptText },
        { href: '/team/decisions', title: 'Customer decisions', text: 'Out-of-stock items: ask the customer to wait or take a refund.', icon: PhoneCall },
        { href: '/team/bank-transfers', title: 'Bank transfers', text: isHead ? 'Customers who paid by bank transfer, and whether accounts has confirmed the money.' : 'Your customers who paid by bank transfer, and whether accounts has confirmed the money.', icon: Landmark },
      ];
      if (isHead) list.push(PAID, DELIVERED);
      return list;
    }
    case 'procurement':
      return [
        { href: '/team/procurement', title: 'Orders', text: 'Check stock for each paid order, record the supplier, upload the supplier\'s photo when dispatched.', icon: PackageSearch },
        { href: '/team/deliveries', title: 'Deliveries', text: 'Parcels on their way. Give the reason when one is overdue.', icon: Truck },
        PAID, DELIVERED,
      ];
    case 'accounts':
      // The daily jobs first, in the menu's "To do today" order (teamNavLayout.ts).
      return [
        { href: '/team/approvals', title: 'Approvals', text: 'Everything waiting for your yes or no in one place: payments, extra charges, refunds, supplier changes.', icon: ClipboardCheck },
        { href: '/team/refunds', title: 'Refunds', text: 'Cancelled orders to approve, and returned items to pay back.', icon: Wallet },
        { href: '/team/bank-transfers', title: 'Bank transfers', text: 'A customer paid by bank transfer: check the bank, then confirm (the order is paid) or reject.', icon: Landmark },
        { href: '/team/extra-charges', title: 'Extra charges', text: 'An extra amount GTM agreed with a customer on a paid order: approve or reject it.', icon: Coins },
        { href: '/team/gst-invoices', title: 'GST invoices', text: 'Shipped orders with no invoice uploaded yet, and invoices whose email did not reach the customer.', icon: ReceiptText },
        { href: '/team/payments', title: 'Payments', text: 'Supplier payments, team expenses, subscriptions, what we owe suppliers and supplier credit.', icon: Banknote },
        { href: '/team/pay-later', title: 'B2B / B2C · Pay later', text: 'Approve GTM orders as B2B or B2C with a note, let approved orders ship before payment, and see who still owes.', icon: Hourglass },
        { href: '/team/extra-received', title: 'Extra payments received', text: 'Money customers paid outside the website, with screenshots and totals by date.', icon: HandCoins },
        { href: '/team/customers', title: 'Customers · B2B / B2C', text: 'Every website customer: switch an account between business (B2B) and personal (B2C) and edit their GST details. Business accounts get no website offers.', icon: Building2 },
        PAID, DELIVERED,
      ];
    case 'operations':
      return [
        { href: '/team/deliveries', title: 'Deliveries', text: 'Parcels on their way — follow up and mark them delivered.', icon: Truck },
        { href: '/team/installers', title: 'Installers', text: 'Add and update the fitting partners on the website\'s installer map and in the app.', icon: MapPin },
        PAID, DELIVERED,
      ];
    case 'developer':
      return [
        { href: '/team/site-errors', title: 'Website errors', text: 'Problems customers hit on the website — crashed pages, failed payments, failed careers uploads — with what to fix. Mark each resolved once fixed.', icon: Bug },
        ...(isHead ? [{ href: '/team/customer-behaviour', title: 'Customer behaviour', text: 'What visitors do on the website and where they stop. Totals only.', icon: ChartLine }] : []),
        ...(isHead ? [{ href: '/team/features', title: 'Feature switches', text: 'Turn parts of the website, staff panel and phone apps on or off — no deploy needed.', icon: ToggleRight }] : []),
      ];
    case 'marketing': {
      const areas: Shortcut[] = MARKETING_AREAS.map(({ href, label, text, icon }) => ({ href, title: label, text, icon }));
      // The Marketing head answers out-of-stock website orders (the server's can.decide).
      if (isHead) areas.push({ href: '/team/decisions', title: 'Customer decisions', text: 'Out-of-stock website orders: call the customer, then record "will wait" or "wants a refund".', icon: PhoneCall });
      return areas;
    }
    default:
      return [];
  }
}

export default function TeamDashboardPage() {
  const { user } = useAuth();
  const staff = user?.staff;
  const canSell = staff?.canSell ?? staff?.team === 'sales';
  const items = staff?.team === 'sales' && !canSell
    ? [`More ${staff.roleLabel || 'GTM'} tools are being set up. Leads and Team chat are ready to use now.`]
    : (staff && COMING_SOON[staff.team]) || [];
  const shortcuts = shortcutsFor(staff?.team, !!staff?.isHead, canSell);

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">
          Welcome{user?.name ? `, ${user.name}` : ''}
        </h1>
        <p className="text-sm text-gray-500">
          {staff ? `${staff.teamLabel} team · ${staff.roleLabel || (staff.isHead ? 'Team head' : 'Team member')}` : 'Team panel'}
        </p>
      </div>

      {/* GTM: no sale lately, and the last days of the month (only when either applies). */}
      {staff?.team === 'sales' && <SalesMonthCard />}

      {/* GTM: today's follow-up target first — the day's main number. */}
      {staff?.team === 'sales' && <DailyTargetCard compact />}
      {/* Everyone's points, level and sales this month. */}
      {staff?.team === 'sales' && <TeamPointsList month={currentMonthIST()} />}

      {shortcuts.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {shortcuts.map(({ href, title, text, icon: Icon }) => (
            <Link key={href} href={href} className="flex items-start gap-3 rounded-lg border border-gray-200 bg-white p-5 hover:border-blue-400">
              <Icon className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
              <div>
                <p className="text-sm font-semibold text-gray-900">{title}</p>
                <p className="text-xs text-gray-500">{text}</p>
              </div>
            </Link>
          ))}
        </div>
      )}

      {items.length > 0 && (
      <div className="rounded-lg border border-gray-200 bg-white p-5">
        <h2 className="mb-3 text-sm font-semibold text-gray-800">Coming to your panel</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
          {items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </div>
      )}

      <Link
        href="/team/members"
        className="flex items-center gap-3 rounded-lg border border-gray-200 bg-white p-5 hover:border-blue-400"
      >
        <Users className="h-5 w-5 text-blue-600" />
        <div>
          <p className="text-sm font-semibold text-gray-900">My team</p>
          <p className="text-xs text-gray-500">
            {staff?.isHead ? 'Add people to your team or remove their access.' : 'See who is on your team.'}
          </p>
        </div>
      </Link>
    </div>
  );
}
