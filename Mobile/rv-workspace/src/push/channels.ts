/**
 * Android notification channels. The ids MUST match the server's
 * (Back-end/server/services/workspacePush/kinds.js GROUPS[].channel): a push
 * names its channel, and Android drops one aimed at a channel that does not
 * exist. Each is also a switch in Android's own app settings.
 */
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { colors } from '../theme';

export const CHANNELS = [
  { id: 'tasks', name: 'Tasks', description: 'New work, comments and status changes', importance: AndroidImportance.HIGH },
  { id: 'mentions', name: 'Mentions', description: 'When someone @mentions you', importance: AndroidImportance.HIGH },
  { id: 'reminders', name: 'Reminders', description: 'Due soon, late, order follow-ups and the hot soup summary', importance: AndroidImportance.HIGH },
  { id: 'approvals', name: 'Approvals', description: 'Due dates asked for and decided', importance: AndroidImportance.DEFAULT },
] as const;

export async function ensureChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Promise.all(CHANNELS.map((c) => Notifications.setNotificationChannelAsync(c.id, {
    name: c.name,
    description: c.description,
    importance: c.importance,
    lightColor: colors.green,
    vibrationPattern: [0, 200, 120, 200],
    showBadge: true,
  })));
}
