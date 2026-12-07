import { fenceSign, fenceText, formatDistance, nearestSite, DEFAULT_MAX_ACCURACY_M } from '../src/lib/geofence';
import { RECENTER_SCRIPT, VECTOR_STYLE_URL, scriptJson, setMeScript, siteMapFallbackHtml, siteMapHtml } from '../src/lib/mapHtml';
import type { WorkSite } from '../src/api/types';

// Kochi showroom. 0.001° latitude ≈ 111 m.
const office: WorkSite = { id: 'w1', name: 'Main showroom', lat: 9.9816, lng: 76.2999, radiusM: 150 };
const at = (dLat: number, accuracyM: number | null = 10, mocked = false) => ({ lat: office.lat + dLat, lng: office.lng, accuracyM, mocked });

describe('live inside/outside sign (mirrors the server fence)', () => {
  test('inside the circle → inside, with the distance from the centre', () => {
    const s = fenceSign(at(0.001), [office]);
    expect(s).toMatchObject({ kind: 'inside', site: office });
    expect(s.kind === 'inside' && s.distanceM).toBeGreaterThan(100);
    expect(fenceText(s)).toMatchObject({ title: 'Inside Main showroom', tone: 'ok' });
  });

  test('exactly on the edge counts as inside (server uses <=)', () => {
    const s = fenceSign(at(0.001), [office]);
    const d = s.kind === 'inside' ? s.distanceM : -1;
    expect(fenceSign(at(0.001), [{ ...office, radiusM: d }]).kind).toBe('inside');
    expect(fenceSign(at(0.001), [{ ...office, radiusM: d - 1 }]).kind).toBe('outside');
  });

  test('outside → how far past the edge, and the words say move closer', () => {
    const s = fenceSign(at(0.003), [office]); // ~333 m from centre
    expect(s.kind).toBe('outside');
    if (s.kind !== 'outside') return;
    expect(s.awayM).toBe(s.distanceM - 150);
    expect(s.awayM).toBeGreaterThan(150);
    const w = fenceText(s);
    expect(w.tone).toBe('bad');
    expect(w.title).toBe('Outside Main showroom');
    expect(w.detail).toMatch(/^\d+ m outside the allowed area · move closer to clock in$/);
  });

  test('rough GPS → "imprecise", never a wrong inside/outside (server refuses it too)', () => {
    expect(fenceSign(at(0, 250), [office])).toEqual({ kind: 'imprecise', accuracyM: 250, maxAccuracyM: DEFAULT_MAX_ACCURACY_M });
    expect(fenceSign(at(0, null), [office]).kind).toBe('imprecise');
    expect(fenceSign(at(0, 60), [office], { maxAccuracyM: 50 }).kind).toBe('imprecise');
    expect(fenceSign(at(0, 60), [office], { maxAccuracyM: 80 }).kind).toBe('inside');
    expect(fenceText(fenceSign(at(0, 250), [office])).detail).toMatch(/Accurate to 250 m — needs 100 m/);
  });

  test('fake location, anywhere-allowed, no site', () => {
    expect(fenceSign(at(0, 5, true), [office]).kind).toBe('mocked');
    expect(fenceSign(at(5), [office], { anywhereAllowed: true }).kind).toBe('anywhere');
    expect(fenceSign(at(0), []).kind).toBe('no_site');
  });

  test('nearest site is by distance to the EDGE, like the server', () => {
    const big: WorkSite = { id: 'big', name: 'Warehouse', lat: office.lat + 0.004, lng: office.lng, radiusM: 500 };
    const small: WorkSite = { id: 'small', name: 'Kiosk', lat: office.lat, lng: office.lng, radiusM: 20 };
    // 222 m from the kiosk centre (202 m past its edge), 222 m from the warehouse centre (inside it).
    const fix = { lat: office.lat + 0.002, lng: office.lng };
    expect(nearestSite(fix, [small, big])?.site.id).toBe('big');
    expect(fenceSign({ ...fix, accuracyM: 10 }, [small, big])).toMatchObject({ kind: 'inside', site: { id: 'big' } });
  });

  test('distances read naturally', () => {
    expect(formatDistance(42.4)).toBe('42 m');
    expect(formatDistance(1400)).toBe('1.4 km');
    expect(formatDistance(23_600)).toBe('24 km');
  });
});

describe('site map page', () => {
  test('pins Leaflet with integrity hashes and uses OpenStreetMap tiles (no key)', () => {
    const html = siteMapFallbackHtml([office]);
    expect(html).toMatch(/leaflet@1\.9\.4\/dist\/leaflet\.js" integrity="sha256-/);
    expect(html).toMatch(/leaflet@1\.9\.4\/dist\/leaflet\.css" integrity="sha256-/);
    expect(html).toContain('https://tile.openstreetmap.org/{z}/{x}/{y}.png');
    expect(html).toContain('OpenStreetMap');
    expect(html).not.toMatch(/key=|apikey|access_token/i);
  });

  test('a site name cannot break out of the script or inject HTML', () => {
    const evil: WorkSite = { ...office, name: '</script><img src=x onerror=alert(1)> ' };
    for (const html of [siteMapHtml([evil]), siteMapFallbackHtml([evil])]) {
      expect(html.match(/<\/script>/g)?.length).toBe(2); // only the library's tag and ours
      expect(html).not.toContain('<img');
      expect(html).toContain('label.textContent = s.name');
    }
    expect(JSON.parse(scriptJson(evil.name))).toBe(evil.name); // same text once parsed
  });

  test('setMe passes numbers only', () => {
    expect(setMeScript(9.98, 76.3, 12)).toBe('window.setMe && window.setMe(9.98, 76.3, 12); true;');
    expect(setMeScript(9.98, 76.3, null)).toContain('(9.98, 76.3, 0)');
    expect(setMeScript(Number.NaN, 76.3, 5)).toContain('(0, 76.3, 5)');
  });

  test('the map page offers recentre, and stops the pulse under Reduce Motion', () => {
    for (const html of [siteMapHtml([office]), siteMapFallbackHtml([office])]) {
      expect(html).toContain('window.recenter = function');
      expect(html).toMatch(/prefers-reduced-motion: reduce\) \{ \.me b \{ animation: none/);
    }
    expect(RECENTER_SCRIPT).toBe('window.recenter && window.recenter(); true;');
  });

  test('the page is plain script: no template leftovers, and it parses', () => {
    const two = [office, { ...office, id: 'w2', name: "O'Brien & Sons" }];
    for (const html of [siteMapHtml(two), siteMapFallbackHtml(two)]) {
      expect(html).not.toContain('${');
      expect(html).not.toContain('undefined');
      const js = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
      expect(() => new Function(js)).not.toThrow();
    }
  });

  test('the branded map: pinned library with integrity, keyless tiles, one verdict', () => {
    const html = siteMapHtml([office]);
    expect(html).toMatch(/maplibre-gl@4\.7\.1\/dist\/maplibre-gl\.js" integrity="sha384-/);
    expect(html).toMatch(/maplibre-gl@4\.7\.1\/dist\/maplibre-gl\.css" integrity="sha384-/);
    expect(VECTOR_STYLE_URL).toBe('https://tiles.openfreemap.org/styles/positron');
    expect(html).toContain(VECTOR_STYLE_URL);
    expect(html).not.toMatch(/key=|apikey|access_token/i);
    // Every way it can fail to start reports 'error', so SiteMap can switch to the backup map.
    expect(html.match(/settle\('error'\)/g)?.length).toBeGreaterThanOrEqual(5);
    expect(html.match(/settle\('ready'\)/g)?.length).toBe(1);
    // It never sends where the person is: the position only goes into setMe.
    expect(html).not.toMatch(/geolocation|sendBeacon|XMLHttpRequest/);
  });
});
