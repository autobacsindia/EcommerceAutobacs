/**
 * Tapping a notification opens what it is about: an order update opens that
 * order, a back-in-stock alert opens the product. Also covers a tap that
 * launched the app from closed. Mounted once, in the root layout.
 */
import { useEffect } from 'react';
import type { NotificationResponse } from 'expo-notifications';
import { useRouter, type Href } from 'expo-router';
import { routeForNotification } from './pushRules';
import { loadNotifications } from './native';

// While the app is open, still show the banner (otherwise it would arrive silently).
// Not loaded on web or in Expo Go (see ./native).
loadNotifications()?.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export function useNotificationTaps() {
  const router = useRouter();
  useEffect(() => {
    const Notifications = loadNotifications();
    if (!Notifications) return undefined;
    let handled: string | null = null;
    const open = (response: NotificationResponse | null) => {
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
