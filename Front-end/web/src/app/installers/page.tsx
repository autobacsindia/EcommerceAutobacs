import type { Metadata } from 'next';
import StorePageHeader from '@/components/store/StorePageHeader';
import InstallerFinder from '@/components/installers/InstallerFinder';
import JsonLd from '@/components/seo/JsonLd';
import { buildPageMetadata } from '@/lib/pageSeo';
import { getAllInstallers } from '@/lib/installersServer';
import { installerPath } from '@/lib/installers';
import { breadcrumbList, graph, itemList, webPage } from '@/lib/jsonLd';
import { SITE_URL } from '@/lib/siteUrl';
import { whatsappLink } from '@/lib/contactInfo';
import '../../components/installers/installers.css';

/**
 * /installers — the Installer Finder: an all-India map of fitting partners.
 *
 * Metadata comes from PageSeo (admin override → the default in
 * Back-end/server/config/staticPages.js → site default). The list is fetched on
 * the server with the `installer:list` tag, which every staff edit revalidates.
 */
export const revalidate = 600;

const TITLE = 'Find an Installer Near You';
const DESCRIPTION =
  'Find an Autobacs India fitting partner near you. Map of installers across India with directions, phone and WhatsApp — get your car accessories professionally fitted.';

export const generateMetadata = (): Promise<Metadata> =>
  buildPageMetadata('/installers', { title: TITLE, description: DESCRIPTION });

export default async function InstallersPage() {
  const installers = await getAllInstallers();
  const pageUrl = `${SITE_URL}/installers`;
  const list = installers ?? [];
  const jsonLd = graph(
    webPage('CollectionPage', pageUrl, { name: TITLE, description: DESCRIPTION }, {
      breadcrumb: { '@id': `${pageUrl}#breadcrumb` },
      ...(list.length ? { mainEntity: { '@id': `${pageUrl}#itemlist` } } : {}),
    }),
    breadcrumbList(pageUrl, [{ name: 'Home', path: '/' }, { name: 'Installers', path: pageUrl }]),
    list.length ? itemList(pageUrl, list.map((i) => ({ path: installerPath(i.slug), name: i.name })), { name: 'Autobacs installers', unordered: true }) : null,
  );

  return (
    <div className="sp sh-theme">
      <JsonLd data={jsonLd} />
      <StorePageHeader
        crumbs={[{ label: 'Installers' }]}
        title="Find an installer near you"
        subtitle={<>Get your upgrade fitted by an Autobacs fitting partner. Tap a green pin for directions, or use <b>Near me</b>.</>}
      />
      <section className="if-page">
        {installers === null ? (
          <div className="st-card if-empty" role="alert">
            <h2 className="if-h2">The installer map didn&apos;t load</h2>
            <p>Please refresh the page in a moment.</p>
          </div>
        ) : (
          <InstallerFinder installers={list} supportWhatsappHref={whatsappLink('Hi, can you help me find an installer near me?')} />
        )}
      </section>
    </div>
  );
}
