/**
 * Real Leaflet, real drag handler: a flick followed at once by leaving the page.
 */
import type * as Leaflet from 'leaflet';
import { removeLeafletMap } from './removeLeafletMap';

type DragHandler = { _onDragEnd: (e: { noInertia: boolean }) => void; _positions: Leaflet.Point[]; _times: number[]; _lastTime: number; _lastPos: Leaflet.Point };

// Leaflet keeps its own reference to requestAnimationFrame from the moment it loads,
// so the stand-in has to be there first.
const frames: FrameRequestCallback[] = [];
let L: typeof Leaflet;
const realRaf = window.requestAnimationFrame;
beforeAll(async () => {
  window.requestAnimationFrame = (cb) => frames.push(cb);
  const mod = await import('leaflet');
  L = (mod as unknown as { default?: typeof Leaflet }).default ?? mod;
});
afterAll(() => { window.requestAnimationFrame = realRaf; });

/** Flick the map, take it down with `remove`, then run the frame Leaflet had booked. */
function flickThenLeave(remove: (map: Leaflet.Map) => void): () => void {
  const map = L.map(document.createElement('div'), { center: [20, 78], zoom: 5, inertia: true });
  const drag = map.dragging as unknown as DragHandler;
  const now = Date.now();
  drag._positions = [L.point(0, 0), L.point(200, 0)];
  drag._times = [now - 40, now];
  drag._lastTime = now;
  drag._lastPos = L.point(200, 0);
  frames.length = 0;
  drag._onDragEnd({ noInertia: false });
  expect(frames).toHaveLength(1); // the glide is booked
  remove(map);
  return () => frames[0](0);
}

describe('removeLeafletMap', () => {
  it('plain map.remove() crashes on the booked glide (the reported error)', () => {
    expect(flickThenLeave((m) => { m.remove(); })).toThrow(/classList/);
  });

  it('leaving the page straight after a flick is quiet', () => {
    expect(flickThenLeave(removeLeafletMap)).not.toThrow();
  });
});
