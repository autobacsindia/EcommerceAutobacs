/**
 * The Hilux in the 3D garage: it starts up when the garage opens, then idles
 * until the customer leaves. Pure (players and timers are passed in), so the
 * rules run under `node --test`.
 *
 * One rule decides whether anything sounds: the garage is open on screen, the
 * app is in the foreground, and the customer has not muted it.
 *
 * - Opening the garage plays the start-up once, and the idle loop takes over
 *   just before the start-up ends (they overlap so there is no gap).
 * - Background or mute pauses. Coming back resumes the idle: the engine was
 *   already running, so it does not crank again.
 * - Leaving the garage releases everything; opening it again starts the engine again.
 */

/** The little of expo-audio's AudioPlayer this needs. */
export interface EnginePlayer {
  loop: boolean;
  volume: number;
  play(): void;
  pause(): void;
  remove(): void;
}

export interface EngineSounds {
  /** The start-up (crank and catch), played once per visit. */
  start: () => EnginePlayer;
  /** The seamless idle loop. */
  idle: () => EnginePlayer;
}

export interface EngineTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface EngineState {
  /** The garage screen is focused and its scene has opened. */
  open: boolean;
  /** The app is in the foreground. */
  foreground: boolean;
  muted: boolean;
}

/** Clearly audible on a phone speaker, still background: never louder than a video or call. */
export const ENGINE_VOLUME = 0.7;

export function shouldRun(s: EngineState): boolean {
  return s.open && s.foreground && !s.muted;
}

export interface EngineController {
  /** Apply the latest state: starts, pauses or releases the sound. */
  update(next: Partial<EngineState>): void;
  /** The screen is gone: stop and free everything. Later updates do nothing. */
  dispose(): void;
  /** For tests and debugging. */
  readonly phase: 'off' | 'starting' | 'idling' | 'paused';
}

const realTimers: EngineTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/**
 * @param sounds makes loaded players; called lazily, only when needed.
 * @param idleAfterMs when the idle loop comes in, from the start of the start-up
 *   (a little before the start-up ends, so the two overlap).
 * @param volume read when a sound is made: Settings → Sounds volume (0–1).
 */
export function createEngineController(
  sounds: EngineSounds,
  initial: EngineState,
  idleAfterMs: number,
  timers: EngineTimers = realTimers,
  volume: () => number = () => ENGINE_VOLUME,
): EngineController {
  let state = { ...initial };
  let start: EnginePlayer | null = null;
  let idle: EnginePlayer | null = null;
  let idleTimer: unknown = null;
  /** The engine has been started on this visit to the garage. */
  let cranked = false;
  let phase: EngineController['phase'] = 'off';
  let disposed = false;

  const free = (p: EnginePlayer | null) => {
    if (!p) return;
    try {
      p.pause();
      p.remove();
    } catch {
      // A player the OS already tore down: nothing left to stop.
    }
  };

  const cancelIdleTimer = () => {
    if (idleTimer !== null) timers.clear(idleTimer);
    idleTimer = null;
  };

  const releaseAll = () => {
    cancelIdleTimer();
    free(start);
    free(idle);
    start = null;
    idle = null;
    cranked = false;
    phase = 'off';
  };

  const make = (factory: () => EnginePlayer, loop: boolean): EnginePlayer => {
    const p = factory();
    p.loop = loop;
    p.volume = volume();
    return p;
  };

  const playIdle = () => {
    try {
      if (!idle) idle = make(sounds.idle, true);
      idle.play();
      phase = 'idling';
    } catch {
      // No audio on this device (or it failed to load): the garage works silently.
      free(idle);
      idle = null;
      phase = 'off';
    }
  };

  const crank = () => {
    cranked = true;
    try {
      start = make(sounds.start, false);
      start.play();
      phase = 'starting';
      idleTimer = timers.set(() => {
        idleTimer = null;
        if (disposed || phase !== 'starting') return;
        playIdle(); // the start-up plays out its last moment underneath
      }, idleAfterMs);
    } catch {
      free(start);
      start = null;
      playIdle(); // no start-up available: just idle
    }
  };

  const pause = () => {
    // Cut the start-up short (or its tail, still fading under the idle);
    // coming back goes straight to the idle.
    cancelIdleTimer();
    free(start);
    start = null;
    try {
      idle?.pause();
    } catch {
      // nothing to pause
    }
    phase = 'paused';
  };

  const apply = () => {
    if (disposed) return;
    if (!state.open) {
      releaseAll(); // left the garage: unload, not just pause
      return;
    }
    const want = shouldRun(state);
    const sounding = phase === 'starting' || phase === 'idling';
    if (want && !sounding) {
      if (cranked) playIdle();
      else crank();
    } else if (!want && sounding) {
      pause();
    }
  };

  apply();

  return {
    update(next) {
      state = { ...state, ...next };
      apply();
    },
    dispose() {
      releaseAll();
      disposed = true;
    },
    get phase() {
      return phase;
    },
  };
}
