/**
 * Shown when a screen throws while drawing (expo-router's ErrorBoundary). Without
 * it the whole app closes. "Try again" opens the screen afresh.
 */
import { View } from 'react-native';
import type { ErrorBoundaryProps } from 'expo-router';
import { useCrashReport } from '../lib/crashReports';
import { colors, spacing } from '../theme';
import { Button, Card, Logo, T } from '.';

export function CrashScreen({ error, retry }: ErrorBoundaryProps) {
  useCrashReport(error);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: 64, paddingHorizontal: spacing.lg, gap: spacing.xl }}>
      <Logo />
      <Card style={{ gap: spacing.md }}>
        <T kind="h2">Something went wrong</T>
        <T>This screen hit a problem. Your messages are safe on our server. Please try again.</T>
        <Button label="Try again" variant="primary" onPress={() => void retry()} />
      </Card>
    </View>
  );
}
