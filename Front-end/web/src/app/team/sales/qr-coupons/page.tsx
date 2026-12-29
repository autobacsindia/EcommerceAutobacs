'use client';

import QrCampaigns from '@/components/staff/qr/QrCampaigns';

/** Sales: who took a QR coupon, and picking the ones who did not buy. Campaigns stay view only. */
export default function SalesQrCouponsPage() {
  return <QrCampaigns canEdit={false} followUps orderHref={(id) => `/team/orders/${id}`} />;
}
