/**
 * Tapping a notification opens what it is about: an order update opens that
 * order, a back-in-stock alert opens the product. Also covers a tap that
 * launched the app from closed. Mounted once, in the root layout.
 */
import { useEffect } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useRouter, type Href } from 'expo-router';
import { routeForNotification } from './pushRules';

// While the app is open, still show the banner (otherwise it would arrive silently).
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export function useNotificationTaps() {
  const router = useRouter();
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    let handled: string | null = null;
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const id = response.notification.request.identifier;
      if (handled === id) return; // the cold-start tap is reported by both paths
      handled = id;
      const route = routeForNotification(response.notification.request.content.data);
      if (route) router.push(route as Href);
    };
    Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [router]);
}
