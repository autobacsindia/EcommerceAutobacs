/**
 * How bright the 3D garage is: during the opening (the workshop powering up)
 * and in night mode. The scene multiplies each light's full level by these
 * shares, so 1 means "as bright as the garage gets".
 *
 * Pure and plain JS: bundled into the scene, and run under `node --test`.
 */

/**
 * The ceiling panels' on/off steps as the starter catches, in opening time
 * (0–1). The last step never ends: once the lights are on they stay on, also
 * when the opening is over (t = 1) and after night mode.
 */
export const FLICKER = [
  [0.06, 0.1],
  [0.15, 0.2],
  [0.23, Infinity],
];

/** Smooth step from 0 (v ≤ a) to 1 (v ≥ b). */
export function ease(a, b, v) {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Light shares for opening time `t` (0–1; 1 once open) and the night level
 * (0 = garage lights, 1 = lights down with the car's own lamps on).
 * panels, lines and deck are the room's glowing strips; the rest are lights.
 */
export function roomLight(t, night) {
  const bulbs = FLICKER.some(([a, b]) => t >= a && t < b);
  const room = (0.12 + 0.88 * ease(0.22, 0.6, t)) * (1 - 0.82 * night);
  return {
    panels: (bulbs ? 1 : 0.04) * (1 - 0.8 * night),
    lines: ease(0.3, 0.55, t) * (1 - 0.85 * night),
    deck: ease(0.45, 0.7, t),
    env: Math.max(0.06, room * (bulbs ? 1 : 0.4)),
    hemi: room,
    key: room * (bulbs ? 1 : 0.3),
    fill: room,
    // Keeps the car's outline at night.
    rim: room * (1 + night),
  };
}
