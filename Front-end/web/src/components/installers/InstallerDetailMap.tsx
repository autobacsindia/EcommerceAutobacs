'use client';

/** The detail page's single-pin map, loaded lazily so Leaflet stays off the first paint. */
import dynamic from 'next/dynamic';
import type { Installer } from '@/lib/installers';

const InstallerMap = dynamic(() => import('./InstallerMap'), {
  ssr: false,
  loading: () => <div className="if-map if-map-loading" style={{ height: 280 }} aria-hidden="true"><span>Loading map…</span></div>,
});

export default function InstallerDetailMap({ installer }: { installer: Installer }) {
  return (
    <InstallerMap
      installers={[installer]}
      single
      fitKey={installer.slug}
      height={280}
      ariaLabel={`Map showing ${installer.name}`}
    />
  );
}
