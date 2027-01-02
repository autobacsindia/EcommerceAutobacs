import { Platform, useWindowDimensions, View } from 'react-native';
import { router, Tabs, type Href } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useEmployee } from '../../src/auth/session';
import { useCapabilityState } from '../../src/auth/capabilities';
import { approvalsTab, waitingBadge } from '../../src/lib/approvals';
import { canSeeStaff } from '../../src/lib/staff';
import { colors, font } from '../../src/theme';
import { haptic, Logo, type IconName } from '../../src/ui';
import { badgeLabel } from '../../src/notifications/inbox';
import { useUnreadCount } from '../../src/notifications/useInbox';
import { useFeatureFlags } from '../../src/featureFlags';
import { UpdateBanner } from '../../src/updates/UpdateBanner';
import { api } from '../../src/api';
import { useCalendarOpen } from '../../src/calendar/hooks';
import { Pressable, Text } from '../../src/ui/selectable';

/** Tab → its feature switch (Back-end config/featureFlags.js, app 'rv-team'). */
const TAB_FEATURE: Record<string, string> = { leave: 'leave', approvals: 'approvals', payslips: 'payslips' };

const TABS: { name: string; title: string; icon: IconName; approverOnly?: boolean; hrOnly?: boolean }[] = [
  { name: 'index', title: 'Today', icon: 'time-outline' },
  { name: 'history', title: 'History', icon: 'list-outline' },
  { name: 'leave', title: 'Leave', icon: 'leaf-outline' },
  // Heads and HR only — and only when the server says so (GET /hr/me/app).
  { name: 'approvals', title: 'Approve', icon: 'checkmark-done-outline', approverOnly: true },
  // All of HR: an HR login and an admin get the same tab (GET /hr/me/app isHr).
  { name: 'hr', title: 'HR', icon: 'people-outline', hrOnly: true },
  { name: 'payslips', title: 'Pay', icon: 'document-text-outline' },
  { name: 'me', title: 'Me', icon: 'person-circle-outline' },
];

function Header() {
  const insets = useSafeAreaInsets();
  const employee = useEmployee();
  const calendar = useCalendarOpen();
  const { width } = useWindowDimensions();
  const initials = employee.name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <View
      style={{
        paddingTop: insets.top + 6,
        paddingHorizontal: 18,
        paddingBottom: 10,
        backgroundColor: colors.bg,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
      }}
    >
      {/* Four round buttons and the full name do not fit side by side on the narrowest phones. */}
      <Logo wordmark={!calendar || width >= 360} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: calendar ? 8 : 10 }}>
        {calendar ? <HeaderIcon icon="calendar-outline" label="Company calendar" to={'/calendar' as Href} /> : null}
        <HeaderIcon icon="settings-outline" label="Settings" to={'/settings' as Href} />
        <Bell />
      <Pressable
        onPress={() => router.navigate('/me')}
        accessibilityRole="button"
        accessibilityLabel={`${employee.name}. My profile`}
        style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' }}
      >
        <Text style={{ fontFamily: font.bold, fontSize: 12, color: colors.green }}>{initials}</Text>
      </Pressable>
      </View>
    </View>
  );
}

/** A round header button: the calendar, or Settings. */
function HeaderIcon({ icon, label, to }: { icon: IconName; label: string; to: Href }) {
  return (
    <Pressable
      onPress={() => {
        haptic.light();
        router.push(to);
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={({ pressed }) => ({
        width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
        backgroundColor: pressed ? colors.line : colors.card, borderWidth: 1, borderColor: colors.line,
      })}
    >
      <Ionicons name={icon} size={18} color={colors.ink} />
    </Pressable>
  );
}

/** The bell, with the unread count from the server (99+ past 99). */
function Bell() {
  const unread = useUnreadCount();
  const label = badgeLabel(unread);
  return (
    <Pressable
      onPress={() => {
        haptic.light();
        router.push('/notifications');
      }}
      accessibilityRole="button"
      accessibilityLabel={label ? `Notifications, ${label} unread` : 'Notifications'}
      hitSlop={8}
      style={({ pressed }) => ({
        width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
        backgroundColor: pressed ? colors.line : colors.card, borderWidth: 1, borderColor: colors.line,
      })}
    >
      <Ionicons name={label ? 'notifications' : 'notifications-outline'} size={18} color={colors.ink} />
      {label ? (
        <View
          style={{
            position: 'absolute', top: -4, right: -6, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4,
            backgroundColor: colors.bad, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.bg,
          }}
        >
          <Text style={{ fontFamily: font.bold, fontSize: 10, color: colors.white }} maxFontSizeMultiplier={1.2}>{label}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * How much waits for this approver. Under ['approvals', 'leave'], so a decision counts it
 * again at once; also every minute, like the bell. A failed count shows no number.
 */
function useWaitingBadge(enabled: boolean): string | undefined {
  const q = useQuery({
    queryKey: ['approvals', 'leave', 'badge'],
    // The leave-early list must never hide the other two counts (an older server has none).
    queryFn: () => Promise.all([api.leaveInbox(), api.onDutyInbox(), api.earlyLeaveInbox().catch(() => ({ items: [], nextCursor: null }))]),
    enabled,
    refetchInterval: 60_000,
    retry: false,
  });
  return enabled && q.data ? waitingBadge(q.data) : undefined;
}

export default function TabsLayout() {
  const { caps, ready } = useCapabilityState();
  const { width } = useWindowDimensions();
  // HR's seventh tab on a small phone: a little less text size and padding, so no name is cut short.
  const tight = canSeeStaff(caps) && width < 380;
  const approvals = approvalsTab(caps, ready);
  // Feature switches (Developer head): a switched-off tab leaves the bar.
  const flags = useFeatureFlags();
  const switchedOff = (name: string) => flags?.[TAB_FEATURE[name] ?? ''] === false;
  const waiting = useWaitingBadge(approvals === 'shown' && caps.canApprove.leave && !switchedOff('approvals'));
  return (
    <Tabs
      screenListeners={{ tabPress: () => haptic.light() }}
      screenOptions={{
        header: ({ route }) => (
          <View style={{ backgroundColor: colors.bg }}>
            <Header />
            {route.name === 'index' ? <UpdateBanner /> : null}
          </View>
        ),
        tabBarActiveTintColor: colors.green,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.card,
          borderTopColor: colors.line,
          // Web previews have no safe-area inset under the bar; give the labels room.
          ...(Platform.OS === 'web' ? { height: 62, paddingBottom: 8 } : null),
        },
        tabBarLabelStyle: { fontFamily: font.medium, fontSize: tight ? 9.5 : 11, ...(tight ? { marginHorizontal: -5 } : null) },
        ...(tight ? { tabBarItemStyle: { paddingHorizontal: 0 } } : null),
        // Up to seven tabs on a 320-pt phone: scaled labels would truncate.
        tabBarAllowFontScaling: false,
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            // href null hides the tab and sends anyone opening it to Today.
            ...((t.approverOnly && approvals === 'closed') || (t.hrOnly && !canSeeStaff(caps)) || switchedOff(t.name) ? { href: null } : null),
            ...(t.approverOnly && approvals === 'waiting' ? { tabBarItemStyle: { display: 'none' as const } } : null),
            ...(t.approverOnly && waiting ? { tabBarBadge: waiting, tabBarBadgeStyle: { backgroundColor: colors.bad, color: colors.white, fontFamily: font.bold, fontSize: 10 }, tabBarAccessibilityLabel: `${t.title}, ${waiting} waiting` } : null),
            tabBarIcon: ({ color, size }) => <Ionicons name={t.icon} size={size - 2} color={color as string} />,
          }}
        />
      ))}
    </Tabs>
  );
}
