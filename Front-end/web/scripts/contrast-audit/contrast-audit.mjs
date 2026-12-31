#!/usr/bin/env node
/**
 * Contrast audit of the customer website: every page × light/dark × phone/tablet/desktop ×
 * normal/hover/focus/pressed, measured from real pixels (see page-probe.js).
 *
 *   node scripts/contrast-audit/contrast-audit.mjs --base http://localhost:3000 --out /tmp/audit
 *     --engine chromium|firefox|webkit   states other than "normal" need chromium
 *     --only home,product   --themes dark   --sizes phone,desktop   --states normal,hover   --shots
 *     --set public|opened|account        account pages are local-only, with made-up data
 *
 * Read-only by design: anything but a GET, and every tracking host, is blocked.
 * Targets (WCAG AA): text 4.5, large text 3, icons and field edges 3. Disabled text is exempt in
 * WCAG; we hold it to 3 so it can still be read.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { PUBLIC, OPENED } from './routes.mjs';

const require = createRequire(import.meta.url);
const pw = require('@playwright/test');
const sharp = require('sharp');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const has = (k) => process.argv.includes(`--${k}`);
const BASE = arg('base', 'http://localhost:3000').replace(/\/$/, '');
const OUT = arg('out', '/tmp/contrast-audit');
const ENGINE = arg('engine', 'chromium');
const THEMES = arg('themes', 'dark,light').split(',');
const SIZES = arg('sizes', 'phone,tablet,desktop').split(',');
const STATES = ENGINE === 'chromium' ? arg('states', 'normal,hover,focus,active').split(',') : ['normal'];
const ONLY = arg('only', '')?.split(',').filter(Boolean);
const WORKERS = +arg('workers', 2);
const VIEW = { phone: [390, 844], tablet: [820, 1180], desktop: [1366, 850] };
const PROBE = fs.readFileSync(path.join(HERE, 'page-probe.js'), 'utf8');
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(BASE);
fs.mkdirSync(OUT, { recursive: true });

let routes = [];
const set = arg('set', 'public');
if (set.includes('public')) routes.push(...PUBLIC);
if (set.includes('opened')) routes.push(...OPENED);
if (set.includes('account')) {
  if (!LOCAL) { console.error('Account pages are audited on a local copy only.'); process.exit(2); }
  routes.push(...(await import('./account-routes.mjs')).ACCOUNT);
}
if (ONLY.length) routes = routes.filter((r) => ONLY.includes(r.name));

const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const over = ([r, g, b, a], bg) => [r, g, b].map((v, i) => v * a + bg[i] * (1 - a));
const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** Contrast of one item against the pixels behind it: the 10th-percentile (near-worst) pixel. */
function measure(item, img) {
  const { data, info } = img; const seen = [];
  const at = (x, y) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= info.width || y >= info.height) return null; const i = (y * info.width + x) * info.channels; return [data[i], data[i + 1], data[i + 2]]; };
  if (item.kind === 'field-edge') {
    // Border (or fill when borderless) against the page just outside it.
    const [l, t, r, b] = item.boxes[0]; const outside = [at(l - 3, (t + b) / 2), at((l + r) / 2, t - 3), at((l + r) / 2, b + 3)].filter(Boolean);
    if (!outside.length) return null;
    return outside.map((bg) => { const fill = over(item.fill, bg); return { c: Math.max(ratio(over(item.color, bg), bg), ratio(fill, bg)), bg }; }).sort((a, b2) => a.c - b2.c)[0];
  }
  for (const [l, t, r, b] of item.boxes) for (let i = 0; i < 12; i++) for (let j = 0; j < 4; j++) {
    const bg = at(l + ((r - l) * (i + 0.5)) / 12, t + ((b - t) * (j + 0.5)) / 4); if (bg) seen.push({ c: ratio(over(item.color, bg), bg), bg });
  }
  if (!seen.length) return null;
  seen.sort((a, b) => a.c - b.c); return seen[Math.floor(seen.length * 0.1)];
}
const target = (i) => (i.disabled ? 3 : i.kind === 'icon' || i.kind === 'field-edge' || i.large ? 3 : 4.5);

const HIDE = `*:not(option), *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; caret-color: transparent !important; }
  *::placeholder { color: transparent !important; } a svg, button svg, [role] svg, summary svg, label svg { visibility: hidden !important; }`;
const STILL = `nextjs-portal { display: none !important; } *, *::before, *::after { transition: none !important; animation-play-state: paused !important; animation-delay: -10s !important; animation-duration: .01s !important; animation-iteration-count: 1 !important; animation-fill-mode: both !important; scroll-behavior: auto !important; }`;

const exe = process.env.CHROMIUM_PATH;
const browser = await pw[ENGINE].launch(ENGINE === 'chromium' && exe ? { executablePath: exe } : {});
const findings = []; const pages = []; let measured = 0;

async function shot(page, opts) {
  const buf = await page.screenshot({ animations: 'disabled', caret: 'hide', timeout: 60000, scale: 'css', ...opts });
  return sharp(buf, { limitInputPixels: false }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
}

async function visit(route, size, theme) {
  if (route.only && route.only !== size) return;
  const [width, height] = VIEW[size];
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', serviceWorkers: 'block', bypassCSP: true });
  const page = await ctx.newPage(); const label = `${route.name} ${size} ${theme}`;
  try {
    await page.addInitScript(([t]) => { try { localStorage.setItem('roavion-theme', t); } catch { /* blocked storage */ } }, [theme]);
    await page.route('**/*', (r) => {
      const q = r.request(); const u = new URL(q.url());
      if (!['GET', 'HEAD', 'OPTIONS'].includes(q.method())) return r.abort();
      if (/google|gtm|doubleclick|facebook|clarity|sentry|posthog|logrocket|lr-in|hotjar|run\.app|on\.aws/.test(u.hostname) && !/fonts\./.test(u.hostname)) return r.abort();
      return r.fallback();
    });
    if (route.setup) await route.setup(page, ctx, BASE);
    const res = await page.goto(BASE + route.path, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.evaluate(async () => { for (let y = 0; y < Math.min(document.body.scrollHeight, 16000); y += 700) { scrollTo(0, y); await new Promise((d) => setTimeout(d, 60)); } scrollTo(0, 0); });
    await page.waitForTimeout(700);
    if (route.open) { await route.open(page); await page.evaluate(() => scrollTo(0, 0)); await page.mouse.move(0, 0); await page.waitForTimeout(250); }
    await page.addStyleTag({ content: STILL });
    await page.evaluate(PROBE);
    const info = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, h: document.documentElement.scrollHeight, over: document.documentElement.scrollWidth - innerWidth, url: location.pathname }));
    pages.push({ route: route.name, size, theme, status: res?.status(), landed: info.url, gotTheme: info.theme, sideways: info.over });
    if (has('shots')) await page.screenshot({ path: `${OUT}/${route.name}-${size}-${theme}.png`, fullPage: !route.open && info.h < 16000, animations: 'disabled' });

    let force = null;
    if (STATES.some((s) => s !== 'normal') && size !== 'tablet') {
      await page.evaluate(() => window.__probe.markStates());
      const cdp = await ctx.newCDPSession(page); await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
      const pick = async (selector) => (await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector })).nodeIds;
      const all = await pick('[data-ca]'); const focusable = new Set(await pick('[data-ca=focusable]'));
      force = (cls) => Promise.all(all.filter((n) => !cls.includes('focus') || focusable.has(n)).map((nodeId) => cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: cls }).catch(() => {})));
    }
    const CLASSES = { normal: [], hover: ['hover'], focus: ['focus', 'focus-visible'], active: ['hover', 'active'] };
    for (const state of STATES) {
      if (state !== 'normal') { if (!force) continue; await force([]); await force(CLASSES[state]); await page.waitForTimeout(120); }
      for (const fixed of route.open ? [true, false] : [false, true]) {
        const items = await page.evaluate((o) => window.__probe.collect(o), { fixed, interactiveOnly: state !== 'normal' });
        if (!items.length) continue;
        const tag = await page.addStyleTag({ content: HIDE });
        // Page content is measured with the floating layer out of the way, and the reverse on the first screen.
        const undo = fixed ? null : await page.evaluateHandle(() => { const f = [...document.querySelectorAll('body *')].filter((e) => getComputedStyle(e).position === 'fixed'); f.forEach((e) => e.style.setProperty('display', 'none', 'important')); return f; });
        const img = await shot(page, { fullPage: !fixed });
        await tag.evaluate((n) => n.remove()); if (undo) await undo.evaluate((f) => f.forEach((e) => e.style.removeProperty('display')));
        for (const it of items) {
          const m = measure(it, img); if (!m) continue; measured++;
          const need = target(it);
          if (m.c < need - 0.04) findings.push({ route: route.name, size, theme, state, kind: it.kind, c: +m.c.toFixed(2), need, fg: hex(it.color), a: it.color[3], bg: hex(m.bg), disabled: it.disabled, alone: it.alone, text: it.text, sig: it.sig, at: it.boxes[0].slice(0, 2) });
        }
      }
    }
    console.log(`ok   ${label}  (${findings.filter((f) => f.route === route.name && f.size === size && f.theme === theme).length})`);
  } catch (e) { console.log(`FAIL ${label}: ${String(e.message).split('\n')[0]}`); pages.push({ route: route.name, size, theme, error: String(e.message).split('\n')[0] }); }
  await ctx.close();
}

const jobs = routes.flatMap((r) => SIZES.flatMap((s) => THEMES.map((t) => () => visit(r, s, t))));
await Promise.all(Array.from({ length: WORKERS }, async () => { while (jobs.length) await jobs.shift()(); }));
await browser.close();
fs.writeFileSync(`${OUT}/findings.json`, JSON.stringify({ base: BASE, engine: ENGINE, measured, pages, findings }));
const { summarise } = await import('./summarise.mjs'); console.log(summarise(`${OUT}/findings.json`, 25));
