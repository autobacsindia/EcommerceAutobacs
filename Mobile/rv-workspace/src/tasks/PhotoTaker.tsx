/**
 * Take one work photo with the back camera (expo-camera — already in the app,
 * so no new native module and no new store build). The photo is shrunk to a
 * 1280 px JPEG before it is sent. Used by a task's comment box and a job's
 * before/after photos.
 */
import { useRef, useState } from 'react';
import { Modal, Platform, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Frame } from '../api';
import { colors, spacing } from '../theme';
import { Button, T } from '../ui';
import { Pressable } from '../ui/selectable';

export async function shrinkPhoto(uri: string): Promise<Frame> {
  const img = await ImageManipulator.manipulate(uri).resize({ width: 1280 }).renderAsync();
  const out = await img.saveAsync({ compress: 0.7, format: SaveFormat.JPEG });
  if (Platform.OS !== 'web') {
    try {
      const original = new File(uri);
      if (original.exists) original.delete();
    } catch {
      /* the cache is swept by the OS anyway */
    }
  }
  return { uri: out.uri, mimeType: 'image/jpeg' };
}

export function PhotoTaker({ visible, onClose, onPhoto }: { visible: boolean; onClose: () => void; onPhoto: (f: Frame) => void }) {
  const [perm, requestPerm] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const insets = useSafeAreaInsets();

  async function snap() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const pic = await camera.current?.takePictureAsync({ quality: 0.8 });
      if (!pic?.uri) throw new Error('no picture');
      onPhoto(await shrinkPhoto(pic.uri));
      onClose();
    } catch {
      setError('Could not take the photo. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <View style={{ flex: 1, backgroundColor: colors.cam }}>
        {!perm ? null : !perm.granted ? (
          <View style={{ flex: 1, justifyContent: 'center', padding: spacing.xl, gap: spacing.md }}>
            <T kind="h2" style={{ color: colors.white }}>Camera needed</T>
            <T style={{ color: colors.camText }}>Allow the camera to add a photo of the work.</T>
            {perm.canAskAgain ? <Button label="Allow camera" variant="primary" onPress={() => void requestPerm()} /> : (
              <T style={{ color: colors.camText }}>Turn the camera on for RV Workspace in your phone&apos;s Settings.</T>
            )}
            <Button label="Cancel" onPress={onClose} />
          </View>
        ) : (
          <>
            <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="back" />
            <View style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 24, alignItems: 'center', gap: spacing.md }}>
              {error ? <T style={{ color: colors.white }}>{error}</T> : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 48 }}>
                <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={12}>
                  <Ionicons name="close" size={30} color={colors.white} />
                </Pressable>
                <Pressable
                  onPress={() => void snap()}
                  accessibilityRole="button"
                  accessibilityLabel="Take photo"
                  disabled={busy}
                  style={{ width: 74, height: 74, borderRadius: 37, borderWidth: 5, borderColor: colors.white, opacity: busy ? 0.5 : 1 }}
                />
                <View style={{ width: 30 }} />
              </View>
            </View>
          </>
        )}
      </View>
    </Modal>
  );
}
