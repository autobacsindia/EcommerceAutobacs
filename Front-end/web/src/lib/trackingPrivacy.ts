/**
 * What may leave the browser inside an analytics event.
 *
 * Page addresses can carry things that are nobody's business but the visitor's: the
 * one-time value in an emailed link, an email address, a phone number typed into the
 * search box. Every analytics destination cleans its data with these functions.
 */

/** Query parameters worth keeping: where a visit came from, and what was searched or filtered. */
const KEPT_PARAMS = /^(utm_[a-z_]{1,20}|gclid|gbraid|wbraid|fbclid|q|search|category|brand|sort|page)$/;

/**
 * Pages opened from a private link. Ad and tracking tags read the page address
 * themselves, so they wait until the visitor has moved on (lib/analyticsSnippets.ts).
 * A JS regex literal in a string, because it is inlined into those snippets.
 */
export const PRIVATE_LINK_PATH_SOURCE =
  '^\\/(reset-password|forgot-password|verify-email|claim-order|staff-invite|rate|auth)(\\/|$)';
const PRIVATE_LINK_PATH = new RegExp(PRIVATE_LINK_PATH_SOURCE);
export const isPrivateLinkPath = (path: string) => PRIVATE_LINK_PATH.test(path);

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/** Eight or more digits, spaces and dashes allowed: phone, card and Aadhaar numbers. */
const LONG_DIGITS = /(?:\+?\d[\s-]?){7,}\d/g;

/** Free text a visitor typed, without email addresses or long numbers. */
export const cleanText = (text: string): string =>
  text.replace(EMAIL, '[email]').replace(LONG_DIGITS, '[number]');

/** `/rate/<private value>` → `/rate`: only the page name is kept for private-link pages. */
export const cleanPath = (path: string): string =>
  isPrivateLinkPath(path) ? `/${path.split('/')[1]}` : path;

/** An address (absolute or starting with `/`) with only the harmless parameters, and no hash. */
export function cleanUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value, 'https://placeholder.invalid');
  } catch {
    return '';
  }
  const kept = new URLSearchParams();
  url.searchParams.forEach((v, k) => {
    if (KEPT_PARAMS.test(k)) kept.append(k, cleanText(v));
  });
  const query = kept.toString();
  const origin = url.hostname === 'placeholder.invalid' ? '' : url.origin;
  return `${origin}${cleanPath(url.pathname)}${query ? `?${query}` : ''}`;
}

type Properties = Record<string, unknown>;

const isAddress = (value: string) => /^(https?:\/\/|\/)\S*$/.test(value);

function cleanProperties(properties: Properties | undefined): void {
  if (!properties) return;
  for (const [key, value] of Object.entries(properties)) {
    if (typeof value === 'string' && isAddress(value)) properties[key] = cleanUrl(value);
    else if (key === '$elements_chain' && typeof value === 'string') {
      // The clicked element, with its link: drop the link's query string.
      properties[key] = value.replace(/\?[^"]*(?=")/g, '');
    } else if (key === '$pathname' && typeof value === 'string') properties[key] = cleanPath(value);
  }
}

/** PostHog's `before_send`: the last stop for every event, including the ones it makes itself. */
export function cleanEvent<T extends { properties?: Properties; $set?: Properties; $set_once?: Properties } | null>(event: T): T {
  if (!event) return event;
  cleanProperties(event.properties);
  cleanProperties(event.$set);
  cleanProperties(event.$set_once);
  // PostHog also nests its own copies of these inside the event's properties.
  cleanProperties(event.properties?.$set as Properties | undefined);
  cleanProperties(event.properties?.$set_once as Properties | undefined);
  return event;
}
