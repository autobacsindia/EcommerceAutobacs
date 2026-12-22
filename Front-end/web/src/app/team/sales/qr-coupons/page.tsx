'use client';

import QrCampaigns from '@/components/staff/qr/QrCampaigns';

/** Sales: who scanned a campaign QR, and what they bought. View only (the API refuses changes). */
export default function SalesQrCouponsPage() {
  return <QrCampaigns canEdit={false} orderHref={(id) => `/team/orders/${id}`} />;
}
