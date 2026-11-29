/**
 * Where suppliers get help. Read from app.json `extra` so the numbers can be
 * changed without touching screens. Phone / WhatsApp are OPTIONAL: no number is
 * shown until one is configured (we never guess a number).
 */
import Constants from 'expo-constants';

type Extra = { supportEmail?: string; supportPhone?: string; supportWhatsapp?: string };
const extra = (Constants.expoConfig?.extra ?? {}) as Extra;

export { waDigits } from './waDigits';

export const SUPPORT = {
  email: extra.supportEmail || 'support@autobacsindia.com',
  phone: extra.supportPhone?.trim() || '',
  whatsapp: extra.supportWhatsapp?.trim() || '',
};
