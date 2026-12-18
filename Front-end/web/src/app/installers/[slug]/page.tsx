import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import StorePageHeader from '@/components/store/StorePageHeader';
import JsonLd from '@/components/seo/JsonLd';
import InstallerDetailMap from '@/components/installers/InstallerDetailMap';
import { resolveSeo } from '@/lib/seo';
import { SITE_URL } from '@/lib/siteUrl';
import { breadcrumbList, graph, titleText, webPage } from '@/lib/jsonLd';
import { getInstaller } from '@/lib/installersServer';
import {
  formatPhone, fullAddress, installerLocalBusiness, installerPath, placeLine, telHref, weekHours, whatsappHref, type Installer,
} from '@/lib/installers';
import '../../../components/installers/installers.css';

/**
 * /installers/[slug] — one installer: contacts, hours, services, photos, a map
 * pin and Google Maps directions.
 *
 * SEO: admin override (the installer's `seo`) → computed default (name + city +
 * description) → site default, via resolveSeo. Rendered on demand and cached
 * (ISR) under `installer:<slug>`; a real 404 only on a definitive API 404.
 *
 * ⚠️ No loading.tsx in this segment: a Suspense boundary above the await would
 * commit HTTP 200 before notFound() could throw (see brands/[slug]).
 */
export const revalidate = 600;

function installerSeo(it: Installer) {
  const where = placeLine(it) || 'India';
  const description = it.description
    ? it.description.slice(0, 160).replace(/\n/g, ' ')
    : `${it.name} in ${where} — Autobacs India fitting partner. Address, phone, WhatsApp, opening hours and directions.`;
  return resolveSeo(it.seo as Parameters<typeof resolveSeo>[0], {
    title: `${it.name} — Car Accessory Installer in ${it.city || where}`,
    description,
    url: `${SITE_URL}${installerPath(it.slug)}`,
    image: it.photos?.[0]?.url,
  });
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const it = await getInstaller(slug);
  if (!it) notFound();
  const seo = installerSeo(it);
  const ogTitle = titleText(seo.title);
  const images = seo.ogImage ? [seo.ogImage] : [];
  return {
    title: seo.title,
    description: seo.description,
    ...(seo.robots && { robots: seo.robots }),
    alternates: { canonical: seo.canonical },
    openGraph: { title: ogTitle, description: seo.description, url: seo.canonical, siteName: 'Autobacs India', images, type: 'website' },
    twitter: { card: images.length ? 'summary_large_image' : 'summary', title: ogTitle, description: seo.description, images },
  };
}

export default async function InstallerPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const it = await getInstaller(slug);
  if (!it) notFound();

  const seo = installerSeo(it);
  const pageUrl = seo.canonical;
  const jsonLd = graph(
    webPage('WebPage', pageUrl, { name: titleText(seo.title), description: seo.description }, {
      breadcrumb: { '@id': `${pageUrl}#breadcrumb` },
      mainEntity: { '@id': `${pageUrl}#business` },
    }),
    breadcrumbList(pageUrl, [
      { name: 'Home', path: '/' },
      { name: 'Installers', path: '/installers' },
      { name: it.name, path: pageUrl },
    ]),
    installerLocalBusiness(it, pageUrl),
  );

  const tel = telHref(it.phone);
  const wa = whatsappHref(it.whatsapp, it.name);
  const hours = it.openingHours?.length ? weekHours(it.openingHours) : null;

  return (
    <div className="sp sh-theme">
      <JsonLd data={jsonLd} />
      <StorePageHeader
        crumbs={[{ label: 'Installers', href: '/installers' }, { label: it.name }]}
        title={it.name}
        subtitle={<>Autobacs fitting partner{placeLine(it) ? ` · ${placeLine(it)}` : ''}</>}
      />
      <section className="if-page if-detail">
        <div className="if-detail-main">
          <div className="st-card if-contact">
            <div className="if-contact-actions">
              <a className="sh-btn sh-btn-primary sh-btn-lg" href={it.directionsUrl} target="_blank" rel="noopener noreferrer">Get directions</a>
              {tel && <a className="sh-btn sh-btn-outline sh-btn-lg" href={tel}>Call {formatPhone(it.phone)}</a>}
              {wa && <a className="sh-btn sh-btn-wa sh-btn-lg" href={wa} target="_blank" rel="noopener noreferrer">WhatsApp</a>}
            </div>
            <dl className="if-facts">
              <div><dt>Address</dt><dd>{fullAddress(it)}</dd></div>
              {it.phone && <div><dt>Phone</dt><dd><a href={tel ?? undefined}>{formatPhone(it.phone)}</a></dd></div>}
              {it.whatsapp && <div><dt>WhatsApp</dt><dd>{wa ? <a href={wa} target="_blank" rel="noopener noreferrer">{formatPhone(it.whatsapp)}</a> : formatPhone(it.whatsapp)}</dd></div>}
              {it.email && <div><dt>Email</dt><dd><a href={`mailto:${it.email}`}>{it.email}</a></dd></div>}
              <div><dt>Map</dt><dd><a href={it.mapsUrl} target="_blank" rel="noopener noreferrer">Open in Google Maps</a></dd></div>
            </dl>
          </div>

          {it.description && (
            <div className="st-card">
              <h2 className="if-h2">About</h2>
              <p className="if-about">{it.description}</p>
            </div>
          )}

          {(it.services?.length || it.brands?.length) ? (
            <div className="st-card">
              {it.services?.length ? (<><h2 className="if-h2">Services</h2><ul className="if-tags">{it.services.map((s) => <li key={s}>{s}</li>)}</ul></>) : null}
              {it.brands?.length ? (<><h2 className="if-h2 if-h2-gap">Brands fitted</h2><ul className="if-tags">{it.brands.map((b) => <li key={b}>{b}</li>)}</ul></>) : null}
            </div>
          ) : null}

          {it.photos?.length ? (
            <div className="st-card">
              <h2 className="if-h2">Photos</h2>
              <div className="if-photos">
                {it.photos.map((p, i) => (
                  // eslint-disable-next-line @next/next/no-img-element -- staff-uploaded photos on any https host; lazy, sized by CSS
                  <img key={p.url} src={p.url} alt={p.alt || `${it.name} — photo ${i + 1}`} loading="lazy" decoding="async" width={400} height={300} />
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <aside className="if-detail-side">
          <div className="st-card if-detail-map">
            <InstallerDetailMap installer={it} />
          </div>
          <div className="st-card">
            <h2 className="if-h2">Opening hours</h2>
            {hours ? (
              <table className="if-hours"><tbody>
                {hours.map((h) => <tr key={h.day}><th scope="row">{h.day}</th><td>{h.text}</td></tr>)}
              </tbody></table>
            ) : <p className="if-muted">Call ahead to check timings.</p>}
            {it.hoursNote && <p className="if-muted">{it.hoursNote}</p>}
          </div>
          <Link href="/installers" className="if-back">← All installers</Link>
        </aside>
      </section>
    </div>
  );
}
