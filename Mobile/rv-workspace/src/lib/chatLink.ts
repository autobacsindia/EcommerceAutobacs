/**
 * Team chat lives in its own app, RV Chats (scheme `rvchats`, Mobile/rv-chats/app.json).
 * Open it; if it is not on this phone, say where to get it instead of failing silently.
 */
import { Alert, Linking } from 'react-native';

export const RV_CHATS_URL = 'rvchats://';

export async function openTeamChat(open: (url: string) => Promise<unknown> = Linking.openURL): Promise<boolean> {
  try {
    await open(RV_CHATS_URL);
    return true;
  } catch {
    Alert.alert('RV Chats is not installed', 'Team chat opens in the RV Chats app, and it is not on this phone yet. Ask your team head for the install link, or use chat on RV web.');
    return false;
  }
}
