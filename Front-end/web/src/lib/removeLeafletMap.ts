import type { Map as LeafletMap } from 'leaflet';

/**
 * Take a Leaflet map down when its page goes away.
 *
 * After a flick, Leaflet waits one animation frame and then glides the map
 * (`requestAnimFrame(() => map.panBy(…))` in its drag handler). `map.remove()` does
 * not cancel that frame, so leaving the page straight after a flick ran the glide on
 * a map whose element was already gone: "undefined is not an object (evaluating
 * 't.classList')" on the Website errors page. A removed map has nothing to move, so
 * its glide does nothing.
 */
export function removeLeafletMap(map: LeafletMap): void {
  map.remove();
  map.panBy = () => map;
}
