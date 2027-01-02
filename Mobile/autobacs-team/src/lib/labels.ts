/** Plain-English labels for server states. */
import type { ChallengeAction, DayStatus, LeaveStatus, PunchType } from '../api/types';
import type { Tone } from '../ui';
import { formatMinutes } from './dates';

export function dayChip(d: { status: DayStatus; onDuty?: string | null; workFromHome?: string | null; isLate: boolean; lateMinutes: number; needsReview: boolean; firstIn: string | null; lastOut: string | null; outsideEmployment?: boolean; noClock?: boolean }): {
  label: string;
  tone: Tone;
} {
  // Before joining / after leaving: the server does not count the day, so it is not an absence.
  if (d.outsideEmployment && d.status === 'absent') return { label: 'Not counted', tone: 'grey' };
  if (d.noClock && d.status === 'present' && !d.firstIn) return { label: 'Counted as present', tone: 'ok' };
  // A day worked from home says so, however the hours turned out.
  const home = d.workFromHome ? ' · home' : '';
  if (d.needsReview && d.firstIn && !d.lastOut) return { label: 'No clock-out', tone: 'bad' };
  if (d.needsReview) return { label: 'With HR', tone: 'warn' };
  if (d.onDuty && d.status === 'present') return { label: d.onDuty === 'full' ? 'On duty' : 'On duty ½ + present', tone: 'ok' };
  switch (d.status) {
    case 'present':
      if (d.isLate) return { label: `Late ${formatMinutes(d.lateMinutes).replace(/^0h /, '')}${home}`, tone: 'warn' };
      return { label: `On time${home}`, tone: 'ok' };
    case 'half_day':
      return { label: `Half day${home}`, tone: 'warn' };
    case 'absent':
      return { label: 'Absent', tone: 'bad' };
    case 'leave':
      return { label: 'Leave', tone: 'info' };
    case 'half_leave':
      return { label: 'Half-day leave', tone: 'info' };
    case 'holiday':
    case 'holiday_worked':
      return { label: 'Holiday', tone: 'info' };
    case 'weekly_off':
      return { label: 'Weekly off', tone: 'grey' };
    case 'in_progress':
      return { label: 'Working', tone: 'ok' };
    default:
      return { label: String(d.status).replace(/_/g, ' '), tone: 'grey' };
  }
}

export function leaveChip(s: LeaveStatus, needsManagement = false): { label: string; tone: Tone } {
  if (needsManagement && s === 'pending_hr') return { label: 'Waiting for management', tone: 'warn' };
  switch (s) {
    case 'approved':
      return { label: 'Approved', tone: 'ok' };
    case 'rejected':
      return { label: 'Not approved', tone: 'bad' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'grey' };
    case 'pending_head':
      return { label: 'Waiting for team head', tone: 'warn' };
    default:
      return { label: 'Waiting for HR', tone: 'warn' };
  }
}

export const PUNCH_LABEL: Record<PunchType, string> = {
  in: 'Clock in',
  out: 'Clock out',
  break_start: 'Start break',
  break_end: 'End break',
};

export const PUNCH_DONE: Record<PunchType, string> = {
  in: 'Clocked in',
  out: 'Clocked out',
  break_start: 'Break started',
  break_end: 'Break ended',
};

export const ACTION_PROMPT: Record<ChallengeAction, string> = {
  turn_left: 'Now turn your head slowly to your left',
  turn_right: 'Now turn your head slowly to your right',
  move_closer: 'Now bring the phone closer to your face',
};

/** The three photos of face set-up, in the order the server expects them. */
export const POSE_STEPS = [
  {
    title: 'Look straight at the camera',
    detail: 'Hold the phone at eye level, in good light. Keep your whole face inside the oval. Take off a cap, mask or dark glasses.',
    icon: 'happy-outline',
  },
  {
    title: 'Turn your face to the right',
    detail: 'Turn your head a little to your right, as if looking at your right shoulder. Keep your face inside the oval.',
    icon: 'arrow-forward-circle-outline',
  },
  {
    title: 'Turn your face to the left',
    detail: 'Now turn your head a little to your left, as if looking at your left shoulder. Keep your face inside the oval.',
    icon: 'arrow-back-circle-outline',
  },
] as const;

/** What to do after a refused punch (server reason codes). */
export function refusalHelp(code: string | undefined): string | null {
  switch (code) {
    case 'outside_fence':
      return 'You need to be at your work site to clock in.';
    case 'low_accuracy':
      return 'Your location is not clear. Step outside or near a window and try again.';
    case 'mocked_location':
      return 'A fake-location app is on. Turn it off and try again.';
    case 'face_no_match':
    case 'liveness_failed':
      return 'Try again in good light, face straight to the camera. If it keeps failing, ask HR to check it.';
    case 'not_enrolled':
      return 'Set up your face first.';
    case 'device_blocked':
      return 'This phone is not approved yet. Ask HR to approve it: All staff, your name, Profile, Phones.';
    case 'manual_attendance':
      return 'HR marks your attendance by hand. You do not need to clock in.';
    default:
      return null;
  }
}
