/**
 * The phone side of "pick your alarm tone" (Android only — see
 * android/src/main/java/team/autobacs/alarmtone/AlarmToneModule.kt).
 * null on iPhone, web, Expo Go and older builds without the module.
 */
import { requireOptionalNativeModule } from 'expo';

export type AlarmToneNative = {
  durationMs(uri: string): Promise<number>;
  preview(uri: string, startMs: number, lengthMs: number): Promise<void>;
  stopPreview(): Promise<void>;
  makeClip(uri: string, startMs: number, lengthMs: number): Promise<string>;
  setChannel(id: string, name: string, clip: string | null, vibration: number[], oldIds: string[]): Promise<boolean>;
};

export default requireOptionalNativeModule<AlarmToneNative>('AlarmTone');
