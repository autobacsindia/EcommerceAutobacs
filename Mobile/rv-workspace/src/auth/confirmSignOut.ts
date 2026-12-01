/** "Sign out?" — shared by the header avatar and the More tab. */
import { Alert, Platform } from 'react-native';
import type { Me } from '../api';

export function confirmSignOut(me: Me, signOut: () => Promise<void>): void {
  if (Platform.OS === 'web') {
    // Alert has no buttons on web (preview surface only).
    void signOut();
    return;
  }
  Alert.alert('Sign out?', `${me.name} · ${me.email}`, [
    { text: 'Stay', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
  ]);
}
