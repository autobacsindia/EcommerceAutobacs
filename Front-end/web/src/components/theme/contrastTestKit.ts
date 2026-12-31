/** Test-only: reads colour tokens out of the stylesheets and measures WCAG contrast. */
import fs from 'fs';
import path from 'path';

const SRC = path.join(__dirname, '..', '..');

type Rgb = [number, number, number]; // linear light

function oklch(l: number, c: number, h: number): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const [x, y, z] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3);
  return [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ].map((v) => Math.min(1, Math.max(0, v))) as Rgb;
}

/** `#rgb`, `#rrggbb` or `oklch(L% C H)` → linear RGB. */
function parse(value: string): Rgb {
  const ok = value.match(/^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/);
  if (ok) return oklch(Number(ok[1]) / 100, Number(ok[2]), Number(ok[3]));
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (!hex) throw new Error(`Cannot read colour "${value}"`);
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb;
}

const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(parse(a)), luminance(parse(b))].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

/** The custom properties a rule sets. `selector` must be the last one before `{`. */
export function tokens(file: string, selector: string): Record<string, string> {
  const css = fs.readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} not found in ${file}`);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

/** Every (ink, surface) pair under its minimum, as readable lines. */
export function failures(t: Record<string, string>, pairs: [ink: string, surface: string, min: number][]): string[] {
  return pairs.flatMap(([ink, surface, min]) => {
    const value = (k: string) => t[k] ?? t[`color-${k}`] ?? (k.startsWith('#') ? k : `missing ${k}`);
    const r = contrast(value(ink), value(surface));
    return r >= min ? [] : [`${ink} on ${surface}: ${r.toFixed(2)}:1, needs ${min}:1`];
  });
}
