/**
 * The phone's own settings (Settings screen): what they are, their defaults,
 * how a saved file is read back, and what they mean for alarms and pop-ups.
 * Pure — tested in tests/settings.test.ts.
 */
import type { Scheme } from '../theme';
import { LARGE_TEXT_SCALE } from '../theme';

export type Appearance = 'light' | 'dark' | 'system';
export type TextSize = 'normal' | 'large';
/** Alarm loudness steps. 100 is the original tone; the others are quieter copies of it. */
export const VOLUME_LEVELS = [25, 50, 75, 100] as const;
export type VolumeLevel = (typeof VOLUME_LEVELS)[number];

/** Groups of server messages that can each stop popping up while the app is open. */
export const POPUP_GROUPS = [
  { key: 'leave', label: 'Leave and approvals', paths: ['/leave', '/approvals'] },
  { key: 'pay', label: 'Pay, marks and overtime', paths: ['/payslips', '/marks'] },
  { key: 'team', label: 'Team, holidays and documents', paths: ['/team-calendar', '/holidays', '/today', '/documents', '/history'] },
  { key: 'calendar', label: 'Company calendar', paths: ['/calendar'] },
  { key: 'tasks', label: 'Tasks (RV Workspace)', paths: ['/tasks'] },
] as const;
export type PopupGroup = (typeof POPUP_GROUPS)[number]['key'];

export type Settings = {
  appearance: Appearance;
  textSize: TextSize;
  /** Alarm and notification sound. Off = alarms only vibrate. */
  sound: boolean;
  volume: VolumeLevel;
  vibration: boolean;
  popups: Record<PopupGroup, boolean>;
  /** Ask for fingerprint, face or phone PIN to open the app's private screens. Never for clocking in or an alarm. */
  appLock: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  // Light stays the default: the owner likes the website look.
  appearance: 'light',
  textSize: 'normal',
  sound: true,
  volume: 100,
  vibration: true,
  popups: { leave: true, pay: true, team: true, calendar: true, tasks: true },
  appLock: false,
};

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

/** The nearest allowed loudness step. */
export function snapVolume(v: unknown): VolumeLevel {
  if (typeof v !== 'number' || !Number.isFinite(v)) return DEFAULT_SETTINGS.volume;
  return VOLUME_LEVELS.reduce((best, l) => (Math.abs(l - v) < Math.abs(best - v) ? l : best), VOLUME_LEVELS[0]);
}

/**
 * Alarms must always reach the person: sound and vibration are never both off.
 * Turning one off while the other is already off turns the other back on.
 */
export function keepAlarmAudible(s: Settings, changed: 'sound' | 'vibration'): Settings {
  if (s.sound || s.vibration) return s;
  return changed === 'sound' ? { ...s, vibration: true } : { ...s, sound: true };
}

/** A saved file read back: anything missing, unknown or broken falls back to the default. */
export function parseSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const p = (r.popups && typeof r.popups === 'object' ? r.popups : {}) as Record<string, unknown>;
  const popups = { ...DEFAULT_SETTINGS.popups };
  for (const g of POPUP_GROUPS) popups[g.key] = bool(p[g.key], true);
  return keepAlarmAudible(
    {
      appearance: pick(r.appearance, ['light', 'dark', 'system'] as const, DEFAULT_SETTINGS.appearance),
      textSize: pick(r.textSize, ['normal', 'large'] as const, DEFAULT_SETTINGS.textSize),
      sound: bool(r.sound, true),
      volume: snapVolume(r.volume ?? DEFAULT_SETTINGS.volume),
      vibration: bool(r.vibration, true),
      popups,
      appLock: bool(r.appLock, false),
    },
    'sound',
  );
}

/** The theme to draw: the choice, or the phone's own setting for "Same as phone" (light if unknown). */
export function resolveScheme(appearance: Appearance, phone: string | null | undefined): Scheme {
  if (appearance === 'system') return phone === 'dark' ? 'dark' : 'light';
  return appearance;
}

export const textScale = (size: TextSize) => (size === 'large' ? LARGE_TEXT_SCALE : 1);

// ── alarms ───────────────────────────────────────────────────────────────────

/** Every alarm channel id starts with this (src/alarms/tone.ts DEFAULT_CHANNEL). */
export const ALARM_CHANNEL_BASE = 'attendance-alarm';

export type AlarmChannelSpec = {
  /** Android channel id. A channel's sound and vibration are fixed when it is made, so each mix has its own id. */
  id: string;
  /** Sound file in the app (built-in tone), or null for silent / a picked song. */
  sound: string | null;
  vibration: boolean;
  /** Use the picked song's clip (made by the native module). */
  song: boolean;
  /** How loud the song's clip plays (src/alarms/quietCopy.ts). Only with `song`. */
  songVolume?: VolumeLevel;
};

/**
 * Which channel alarms ring on for these settings. Full volume + sound +
 * vibration + built-in tone keeps the original id, so nothing changes for
 * anyone who never opens Settings.
 */
export function alarmChannelSpec(s: Pick<Settings, 'sound' | 'volume' | 'vibration'>, toneChannelId: string | null): AlarmChannelSpec {
  const vib = s.vibration ? '' : '-novib';
  if (!s.sound) return { id: `${ALARM_CHANNEL_BASE}-silent`, sound: null, vibration: true, song: false };
  const full = s.volume === 100;
  const vol = full ? '' : `-v${s.volume}`;
  if (toneChannelId) return { id: `${toneChannelId}${vol}${vib}`, sound: null, vibration: s.vibration, song: true, songVolume: s.volume };
  return {
    id: `${ALARM_CHANNEL_BASE}${vol}${vib}`,
    sound: full ? 'alarm.wav' : `alarm_${s.volume}.wav`,
    vibration: s.vibration,
    song: false,
  };
}

// ── pop-ups ──────────────────────────────────────────────────────────────────

export function popupGroupFor(path: unknown): PopupGroup | null {
  if (typeof path !== 'string') return null;
  const clean = path.split('?')[0];
  for (const g of POPUP_GROUPS) {
    if ((g.paths as readonly string[]).some((p) => clean === p || clean.startsWith(`${p}/`))) return g.key;
  }
  return null;
}

/**
 * Show a banner for this notification while the app is open? Attendance
 * alarms always show; a message whose group is switched off goes only to the
 * bell list.
 */
export function popupAllowed(s: Settings, data: unknown): boolean {
  const d = data as { alarm?: unknown; path?: unknown } | null | undefined;
  if (d?.alarm === 'true') return true;
  const g = popupGroupFor(d?.path);
  return g ? s.popups[g] : true;
}
