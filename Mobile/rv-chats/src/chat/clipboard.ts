/**
 * Copy a message's words. expo-clipboard where this binary has it; otherwise
 * the share sheet (which has its own "Copy"). Never throws.
 */
import { Platform, Share, ToastAndroid } from 'react-native';
import { hasNativeModule } from '../lib/nativeModule';
import { successHaptic } from './haptics';

export async function copyText(text: string): Promise<void> {
  const words = text;
  try {
    if (Platform.OS !== 'web' && hasNativeModule('ExpoClipboard')) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
      await Clipboard.setStringAsync(words);
      successHaptic();
      if (Platform.OS === 'android') ToastAndroid.show('Copied', ToastAndroid.SHORT);
      return;
    }
    await Share.share({ message: words });
  } catch {
    // Nothing to tell: the person can try again.
  }
}
