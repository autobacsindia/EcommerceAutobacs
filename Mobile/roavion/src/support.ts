/** How customers reach Autobacs, and where the website's policy pages live. */
import Constants from 'expo-constants';

export const SITE = (Constants.expoConfig?.extra as { siteUrl?: string } | undefined)?.siteUrl ?? 'https://www.autobacsindia.com';
export const SUPPORT_EMAIL = 'support@autobacsindia.com';
/** Round-robin customer line (sales + support). Same number as the website's lib/contactInfo.ts. */
export const SUPPORT_PHONE = '+919895413505';
export const WHATSAPP_URL = `https://wa.me/${SUPPORT_PHONE.replace('+', '')}`;
export const PRIVACY_URL = `${SITE}/privacy`;
export const TERMS_URL = `${SITE}/terms`;

/** "1.0.0 (build 1)" — the version people read out to support. */
export function appVersionLabel(platform: string): string {
  const c = Constants.expoConfig;
  const version = c?.version ?? '1.0.0';
  const build = platform === 'ios' ? c?.ios?.buildNumber : c?.android?.versionCode;
  return build != null ? `${version} (build ${build})` : version;
}
