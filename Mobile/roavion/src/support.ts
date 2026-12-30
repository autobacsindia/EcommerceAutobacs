/** How customers reach Autobacs, and where the website's policy pages live. */
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';

export const SITE = (Constants.expoConfig?.extra as { siteUrl?: string } | undefined)?.siteUrl ?? 'https://www.autobacsindia.com';
export const SUPPORT_EMAIL = 'support@autobacsindia.com';
/** Round-robin customer line (sales + support). Same number as the website's lib/contactInfo.ts. */
export const SUPPORT_PHONE = '+919895413505';
export const WHATSAPP_URL = `https://wa.me/${SUPPORT_PHONE.replace('+', '')}`;
export const PRIVACY_URL = `${SITE}/privacy`;
/** Garages and dealers apply to work with us here. */
export const PARTNERSHIP_URL = `${SITE}/partnership`;
export const TERMS_URL = `${SITE}/terms`;

/**
 * "1.3.0 (build 2)", plus " · 3f2a91c" once the phone runs an update that came
 * over the air. The version people read out to support.
 */
export function appVersionLabel(platform: string): string {
  const c = Constants.expoConfig;
  const version = c?.version ?? '1.0.0';
  const build = platform === 'ios' ? c?.ios?.buildNumber : c?.android?.versionCode;
  const label = build != null ? `${version} (build ${build})` : version;
  return Updates.updateId && !Updates.isEmbeddedLaunch ? `${label} · ${Updates.updateId.slice(0, 7)}` : label;
}
