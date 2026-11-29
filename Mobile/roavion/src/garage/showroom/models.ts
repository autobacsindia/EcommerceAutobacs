/**
 * Real 3D car models shipped inside the app, by car slug (slots.ts).
 *
 * The .glb files live in `assets/models/` (see CREDITS.md there). Metro bundles
 * them as assets (metro.config.js adds 'glb'), so they work offline and ship
 * with each app build. How the scene stands each model is in scene.src.js MODELS.
 *
 * NOT pure (uses require for assets): keep it out of node --test files.
 */

export interface ShowroomModel {
  /** Metro asset module for the .glb. */
  asset: number;
  /** Licence credit shown on the showroom screen (CC BY needs it). */
  credit: string;
}

const MODELS: Record<string, ShowroomModel> = {
  'toyota-hilux': {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    asset: require('../../../assets/models/toyota-hilux.glb'),
    // The file also carries the part models (scripts/build-showroom-model.mjs); CREDITS.md has every source.
    // The scoop's licence (Sketchfab Standard) needs no credit, so the line stays short.
    credit: '3D models (CC BY 4.0, adapted): BHP3D, T-FLEX CAD ST, billymodeler, UltraPatcher, CN Entertainment',
  },
};

export function showroomModel(slug: string): ShowroomModel | null {
  return MODELS[slug] ?? null;
}
