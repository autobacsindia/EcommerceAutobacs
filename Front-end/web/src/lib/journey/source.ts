/** Where this visit came from, from the address it opened on and the page before it. */
export type VisitSource = 'direct' | 'google' | 'google_ads' | 'meta' | 'meta_ads' | 'whatsapp' | 'email' | 'other_site' | 'campaign';

const META = /(^|\.)(facebook|instagram|fb|threads)\.(com|net|me)$/;
const isGoogle = (host: string) => /(^|\.)google\.[a-z.]{2,6}$/.test(host);

const host = (address: string) => {
  try { return new URL(address).hostname.toLowerCase(); } catch { return ''; }
};

/** null = came from our own site (a reload, a return from the login page): not a new source. */
export function visitSource(landing: string, referrer: string): { source: VisitSource | null; campaign: string } {
  let params: URLSearchParams;
  let own = '';
  try {
    const url = new URL(landing);
    params = url.searchParams;
    own = url.hostname.replace(/^www\./, '');
  } catch {
    return { source: null, campaign: '' };
  }
  const campaign = params.get('utm_campaign') ?? '';
  const named = (params.get('utm_source') ?? '').toLowerCase();
  const paid = /cpc|ppc|paid|ads/.test((params.get('utm_medium') ?? '').toLowerCase());
  const from = host(referrer);
  const is = (source: VisitSource) => ({ source, campaign });

  if (params.has('gclid') || params.has('gbraid') || params.has('wbraid')) return is('google_ads');
  if (/whatsapp|^wa$/.test(named) || /whatsapp|^wa\.me$|wl\.co$/.test(from)) return is('whatsapp');
  if (/^(facebook|fb|instagram|ig|meta)/.test(named)) return is(paid ? 'meta_ads' : 'meta');
  if (named.startsWith('google')) return is(paid ? 'google_ads' : 'google');
  if (/mail/.test(named)) return is('email');
  if (named) return is('campaign');
  if (from && from.replace(/^www\./, '') === own) return { source: null, campaign: '' };
  // Facebook adds fbclid to ordinary shared links too, so on its own it does not mean an ad.
  if (META.test(from) || params.has('fbclid')) return is('meta');
  if (isGoogle(from) || referrer.startsWith('android-app://com.google.android.googlequicksearchbox')) return is('google');
  return is(from ? 'other_site' : 'direct');
}

/** The address this tab opened on; `location` may have moved on by the time we look. */
export function openedOn(): string {
  const entry = performance.getEntriesByType?.('navigation')[0];
  return entry?.name || window.location.href;
}
