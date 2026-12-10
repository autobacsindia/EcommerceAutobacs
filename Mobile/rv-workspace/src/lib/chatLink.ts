/**
 * Team chat lives in its own app, RV Chats (scheme `rvchats`, package
 * in.autobacs.rvchats, Mobile/rv-chats/app.json).
 *
 * On Android it is opened by its package first: that launches the installed
 * app directly and does not depend on the phone routing a `rvchats://` link
 * (some phones refused the link with RV Chats installed and the app said "not
 * installed"). The link is the fallback, and the only way on iOS. If both
 * fail, say so, with the phone's own reason in small print so a wrong "not
 * installed" can be told apart from a real one.
 */
import { Alert, Linking, Platform } from 'react-native';

export const RV_CHATS_URL = 'rvchats://';
export const RV_CHATS_PACKAGE = 'in.autobacs.rvchats';

export type ChatOpeners = {
  /** Launch an installed Android app by package; throws if it cannot. */
  launchPackage?: (pkg: string) => void;
  openUrl: (url: string) => Promise<unknown>;
};

function androidLaunch(pkg: string): void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { openApplication } = require('expo-intent-launcher') as typeof import('expo-intent-launcher');
  openApplication(pkg);
}

function defaultOpeners(): ChatOpeners {
  return { launchPackage: Platform.OS === 'android' ? androidLaunch : undefined, openUrl: (u) => Linking.openURL(u) };
}

/** The first few plain words of an error (letters only: no ids or addresses). */
export function reasonWords(err: unknown): string {
  const text = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return text.replace(/[^A-Za-z ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
}

export async function openTeamChat(openers: ChatOpeners | ((url: string) => Promise<unknown>) = defaultOpeners()): Promise<boolean> {
  const o: ChatOpeners = typeof openers === 'function' ? { openUrl: openers } : openers;
  let first: unknown;
  if (o.launchPackage) {
    try {
      o.launchPackage(RV_CHATS_PACKAGE);
      return true;
    } catch (err) {
      first = err;
    }
  }
  try {
    await o.openUrl(RV_CHATS_URL);
    return true;
  } catch (err) {
    const why = reasonWords(err) || reasonWords(first);
    Alert.alert(
      'Could not open RV Chats',
      'Team chat opens in the RV Chats app. If it is not on this phone, ask your team head for the install link, or use chat on RV web.' +
        (why ? `\n\nRef: chat · ${why}` : ''),
    );
    return false;
  }
}
