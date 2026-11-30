/**
 * The Hilux idling in the 3D garage: when the engine sound plays, and when it
 * must stop. Pure (the player is passed in), so the rules run under `node --test`.
 *
 * One rule decides everything: the engine runs only while the garage is open on
 * screen, the app is in the foreground, and the customer has not muted it.
 * Leaving the screen releases the player, so no sound can outlive the garage.
 */

/** The little of expo-audio's AudioPlayer this needs. */
export interface EnginePlayer {
  loop: boolean;
  volume: number;
  play(): void;
  pause(): void;
  remove(): void;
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
  /** Apply the latest state: starts, pauses or releases the player. */
  update(next: Partial<EngineState>): void;
  /** The screen is gone: stop and free the player. Later updates do nothing. */
  dispose(): void;
  /** For tests and debugging. */
  readonly running: boolean;
}

/**
 * @param createPlayer makes a loaded player; called lazily, the first time the
 *   engine should run, and again after the screen was left and re-opened.
 */
export function createEngineController(createPlayer: () => EnginePlayer, initial: EngineState): EngineController {
  let state = { ...initial };
  let player: EnginePlayer | null = null;
  let running = false;
  let disposed = false;

  const release = () => {
    if (!player) return;
    try {
      player.pause();
      player.remove();
    } catch {
      // A player the OS already tore down: nothing left to stop.
    }
    player = null;
    running = false;
  };

  const apply = () => {
    if (disposed) return;
    if (!state.open) {
      release(); // left the garage: unload, not just pause
      return;
    }
    const want = shouldRun(state);
    if (want && !running) {
      try {
        if (!player) {
          player = createPlayer();
          player.loop = true;
          player.volume = ENGINE_VOLUME;
        }
        player.play();
        running = true;
      } catch {
        // No audio on this device (or it failed to load): the garage works silently.
        release();
      }
    } else if (!want && running && player) {
      player.pause(); // background or muted: keep it loaded to resume instantly
      running = false;
    }
  };

  apply();

  return {
    update(next) {
      state = { ...state, ...next };
      apply();
    },
    dispose() {
      release();
      disposed = true;
    },
    get running() {
      return running;
    },
  };
}
