/**
 * Festival effects engine — sparks, the flying lamp, badge pop, fireworks.
 *
 * Loaded ONLY by dynamic import, after the page is interactive and only while a
 * festival is live, so it costs nothing on first load and nothing all year.
 * Plain canvas + Web Animations, no library.
 *
 * Safety rules baked in:
 *  - every overlay is `pointer-events: none` and aria-hidden — it can never
 *    swallow a tap or be read out by a screen reader;
 *  - the canvas exists only while something is animating (no idle rAF loop);
 *  - particle counts scale down on phones and low-end devices.
 * Callers are responsible for not loading this under prefers-reduced-motion.
 */

export interface EngineOptions {
  colors: string[];
  lamp: string;
  glow: string;
  /** 0–1 particle budget multiplier; see computeQuality(). */
  quality: number;
  /** What the cursor sheds: twinkling sparks (default) or falling snowflakes (Christmas). */
  trailStyle?: 'spark' | 'snow';
}

interface Particle {
  x: number; y: number; vx: number; vy: number;
  life: number; maxLife: number;
  size: number; color: string;
  gravity: number; drag: number;
  /** Rockets explode into a burst when they run out of life. */
  rocket?: boolean;
  /** Drawn as a twinkling four-point star instead of a dot (cursor trail). */
  star?: boolean;
  /** Shed by the cursor trail (counted against MAX_TRAIL). */
  trail?: boolean;
  /** Phase for the star's twinkle. */
  spin?: number;
  /** Drawn as a snowflake that sways as it falls (Christmas cursor trail). */
  flake?: boolean;
}

/**
 * The cursor trail's own cap. Trail sparks are only ever added while this many
 * or fewer are alive, so a frantic mouse can never grow the particle list (or
 * the frame cost) without bound — and bursts/fireworks still get their full count.
 */
const MAX_TRAIL = 90;
/** The staff panels' trail stays this small, however fast the mouse moves. */
const MAX_GENTLE_TRAIL = 10;

const Z_INDEX = '9990';
const MAX_DPR = 2;

/** Fewer particles on small screens and weak hardware. */
export function computeQuality(): number {
  if (typeof window === 'undefined') return 0.5;
  let q = 1;
  if (window.innerWidth < 640) q *= 0.55;
  const nav = navigator as Navigator & { deviceMemory?: number };
  if ((nav.hardwareConcurrency && nav.hardwareConcurrency <= 4) || (nav.deviceMemory && nav.deviceMemory <= 4)) q *= 0.6;
  return Math.max(0.25, q);
}

/** The cart button that is actually on screen (desktop and phone headers differ). */
function findVisible(selector: string): HTMLElement | null {
  const els = Array.from(document.querySelectorAll<HTMLElement>(selector));
  return els.find((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }) ?? null;
}

/** A small wrapped present (red box, gold ribbon and bow), drawn — no download. */
const GIFT_SVG =
  '<svg viewBox="0 0 26 26" width="100%" height="100%" aria-hidden="true">' +
  '<rect x="3" y="11" width="20" height="13" rx="2" fill="#d4142b"/>' +
  '<rect x="1.5" y="7.5" width="23" height="5" rx="1.5" fill="#ef2b3f"/>' +
  '<rect x="11.5" y="7.5" width="3" height="16.5" fill="#f4c752"/>' +
  '<path d="M13 7.5c-2-4-7-5-7-1.8 0 2 3.5 1.8 7 1.8zM13 7.5c2-4 7-5 7-1.8 0 2-3.5 1.8-7 1.8z" fill="#f4c752" stroke="#c99a2e" stroke-width=".6"/>' +
  '</svg>';

/** A four-point sparkle, radius `r`, centred on (x, y). */
function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const k = r * 0.28;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + k, y - k, x + r, y);
  ctx.quadraticCurveTo(x + k, y + k, x, y + r);
  ctx.quadraticCurveTo(x - k, y + k, x - r, y);
  ctx.quadraticCurveTo(x - k, y - k, x, y - r);
  ctx.fill();
}

/** A small six-armed snowflake, radius `r`, centred on (x, y). Strokes only — cheap. */
function drawFlake(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, turn: number) {
  ctx.beginPath();
  for (let k = 0; k < 3; k++) {
    const a = turn + (k * Math.PI) / 3;
    const dx = Math.cos(a) * r;
    const dy = Math.sin(a) * r;
    ctx.moveTo(x - dx, y - dy);
    ctx.lineTo(x + dx, y + dy);
  }
  ctx.stroke();
}

export function createEngine(opts: EngineOptions) {
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let particles: Particle[] = [];
  let raf = 0;
  let last = 0;
  let launchUntil = 0;
  let nextLaunch = 0;
  const nodes = new Set<HTMLElement>();

  const pick = () => opts.colors[Math.floor(Math.random() * opts.colors.length)];
  const n = (base: number) => Math.max(3, Math.round(base * opts.quality));

  const ensureCanvas = () => {
    if (canvas && ctx) return;
    canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.dataset.festivalFx = 'canvas';
    Object.assign(canvas.style, {
      position: 'fixed', inset: '0', width: '100vw', height: '100vh',
      pointerEvents: 'none', zIndex: Z_INDEX,
    });
    document.body.appendChild(canvas);
    ctx = canvas.getContext('2d');
    resize();
    window.addEventListener('resize', resize);
  };

  const resize = () => {
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const removeCanvas = () => {
    window.removeEventListener('resize', resize);
    canvas?.remove();
    canvas = null;
    ctx = null;
  };

  const spray = (x: number, y: number, count: number, speed: number, life: number, size: number) => {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.8);
      particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        life, maxLife: life, size: size * (0.6 + Math.random() * 0.8),
        color: pick(), gravity: 0.06, drag: 0.96,
      });
    }
  };

  const launch = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    particles.push({
      x: w * (0.15 + Math.random() * 0.7), y: h + 4,
      vx: (Math.random() - 0.5) * 1.2, vy: -(h / 70) * (0.8 + Math.random() * 0.35),
      life: 48 + Math.random() * 14, maxLife: 60, size: 2.4,
      color: '#fff3b0', gravity: 0.12, drag: 0.995, rocket: true,
    });
  };

  const frame = (t: number) => {
    if (!ctx) return;
    const dt = Math.min(3, last ? (t - last) / 16.67 : 1);
    last = t;

    if (t < launchUntil && t >= nextLaunch) {
      launch();
      nextLaunch = t + 260 / Math.max(0.4, opts.quality);
    }

    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const next: Particle[] = [];
    for (const p of particles) {
      p.vx *= p.drag ** dt;
      p.vy = p.vy * p.drag ** dt + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) {
        if (p.rocket) spray(p.x, p.y, n(64), 5.2, 60, 2.8);
        continue;
      }
      const alpha = Math.max(0, Math.min(1, p.life / (p.maxLife * 0.5)));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      if (p.flake) {
        // Sway sideways as it falls; a soft halo, then the flake (or a plain dot when tiny).
        p.spin = (p.spin ?? 0) + 0.05 * dt;
        p.x += Math.sin(p.spin * 2) * 0.35 * dt;
        ctx.globalAlpha = alpha * 0.25;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 1.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha;
        if (p.size >= 3) {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 1.1;
          drawFlake(ctx, p.x, p.y, p.size, p.spin);
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 0.7, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (p.star) {
        p.spin = (p.spin ?? 0) + 0.18 * dt;
        const r = p.size * (0.75 + 0.35 * Math.sin(p.spin));
        // Soft halo first (a plain translucent disc — far cheaper than shadowBlur).
        ctx.globalAlpha = alpha * 0.22;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 1.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha;
        drawStar(ctx, p.x, p.y, r);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      next.push(p);
    }
    ctx.globalAlpha = 1;
    particles = next;

    if (particles.length || t < launchUntil) {
      raf = requestAnimationFrame(frame);
    } else {
      raf = 0;
      last = 0;
      removeCanvas();
    }
  };

  const run = () => {
    ensureCanvas();
    if (!raf) raf = requestAnimationFrame(frame);
  };

  const addNode = (el: HTMLElement) => {
    el.setAttribute('aria-hidden', 'true');
    el.style.pointerEvents = 'none';
    el.style.position = 'fixed';
    el.style.zIndex = Z_INDEX;
    document.body.appendChild(el);
    nodes.add(el);
    return () => { el.remove(); nodes.delete(el); };
  };

  return {
    /** Small spark burst, e.g. from the add-to-cart button. */
    burst(x: number, y: number) {
      spray(x, y, n(22), 3.4, 34, 2.4);
      run();
    },

    /** 0.5s tap sparkle on primary buttons. */
    sparkle(x: number, y: number) {
      spray(x, y, n(10), 2.2, 26, 1.8);
      run();
    },

    /**
     * A few sparks shed behind the moving mouse: twinkling gold stars and
     * embers that drift down and fade in well under a second. Bounded by
     * MAX_TRAIL; the canvas still goes away as soon as the last one fades.
     */
    trail(x: number, y: number, options?: { gentle?: boolean }) {
      let trailing = 0;
      for (const p of particles) if (p.trail) trailing++;
      if (options?.gentle) {
        // Staff panels: one small star, gone in about a third of a second.
        if (trailing >= MAX_GENTLE_TRAIL) return;
        const life = 14 + Math.random() * 8;
        particles.push({
          x: x + 6 + Math.random() * 6,
          y: y + 6 + Math.random() * 6,
          vx: (Math.random() - 0.5) * 0.4,
          vy: 0.1 + Math.random() * 0.3,
          life, maxLife: life,
          size: 1.8 + Math.random() * 1.4,
          color: pick(), gravity: 0.01, drag: 0.97,
          star: true, trail: true, spin: Math.random() * Math.PI * 2,
        });
        run();
        return;
      }
      if (trailing >= MAX_TRAIL * opts.quality) return;
      if (opts.trailStyle === 'snow') {
        // Snow: one or two flakes drift down from the pointer and melt away in ~1.3s.
        const flakes = Math.random() < 0.55 ? 1 : 2;
        for (let i = 0; i < flakes; i++) {
          const life = 50 + Math.random() * 30;
          particles.push({
            x: x + (Math.random() - 0.5) * 14,
            y: y + 4 + Math.random() * 6,
            vx: (Math.random() - 0.5) * 0.5,
            vy: 0.5 + Math.random() * 0.8,
            life, maxLife: life,
            size: 1.8 + Math.random() * 3.4,
            color: pick(), gravity: 0.012, drag: 0.985,
            flake: true, trail: true, spin: Math.random() * Math.PI * 2,
          });
        }
        run();
        return;
      }
      const count = Math.random() < 0.6 ? 2 : 3;
      for (let i = 0; i < count; i++) {
        const star = Math.random() < 0.6;
        const life = 30 + Math.random() * 24;
        particles.push({
          x: x + (Math.random() - 0.5) * 8,
          y: y + (Math.random() - 0.5) * 8,
          vx: (Math.random() - 0.5) * 0.9,
          vy: -0.2 + Math.random() * 0.7,
          life, maxLife: life,
          size: star ? 3.6 + Math.random() * 3.4 : 1.2 + Math.random() * 1.4,
          color: pick(), gravity: 0.025, drag: 0.97,
          star, trail: true, spin: Math.random() * Math.PI * 2,
        });
      }
      run();
    },

    /**
     * The glowing lamp arcs from (x, y) to the cart; the badge pops on landing.
     * `gift` (Christmas): a small wrapped present instead of the lamp, a little
     * spin on the way, and the badge bounces rather than pops.
     */
    flyToCart(x: number, y: number, flight: { gift?: boolean } = {}): Promise<void> {
      const cart = findVisible('.sh-cart, [data-cart-icon]');
      if (!cart || typeof document.body.animate !== 'function') return Promise.resolve();
      const r = cart.getBoundingClientRect();
      const tx = r.left + r.width / 2;
      // Phones scroll the header away: aim at the top edge it sits behind
      // instead of flying off into the void.
      const ty = Math.max(16, Math.min(window.innerHeight - 16, r.top + r.height / 2));

      const lamp = document.createElement('span');
      if (flight.gift) {
        lamp.innerHTML = GIFT_SVG;
        lamp.dataset.festivalFx = 'gift';
      } else {
        lamp.textContent = opts.lamp;
      }
      // The gift is drawn bigger than the emoji lamp so it reads on the dark header.
      const size = flight.gift ? 40 : 26;
      const half = size / 2;
      Object.assign(lamp.style, {
        left: '0', top: '0', fontSize: '26px', lineHeight: '1', width: `${size}px`, height: `${size}px`,
        filter: `drop-shadow(0 0 8px ${opts.glow}) drop-shadow(0 0 16px ${opts.glow})`,
        willChange: 'transform, opacity',
      });
      const remove = addNode(lamp);

      const midX = (x + tx) / 2;
      // The arc peaks above both ends, but never above the top of the screen.
      const midY = Math.max(40, Math.min(y, ty) - 80);
      const spin = flight.gift ? 1 : 0;
      const at = (px: number, py: number, s: number, deg = 0) =>
        `translate(${px - half}px, ${py - half}px) scale(${s}) rotate(${deg * spin}deg)`;
      const anim = lamp.animate(
        [
          { transform: at(x, y, 0.6, -12), opacity: 0 },
          { transform: at(x, y, 1.15, -8), opacity: 1, offset: 0.12 },
          { transform: at(midX, midY, 1, 14), opacity: 1, offset: 0.55 },
          { transform: at(tx, ty, 0.45, 0), opacity: 0.9 },
        ],
        { duration: flight.gift ? 820 : 720, easing: 'cubic-bezier(.45,.05,.55,.95)' },
      );
      return anim.finished.then(
        () => {
          remove();
          if (flight.gift) this.bounceBadge();
          else this.popBadge();
          this.sparkle(tx, ty);
        },
        () => remove(),
      );
    },

    /** Scale-pop the cart count. The number itself is React's, untouched here. */
    popBadge() {
      const badge = findVisible('.sh-cart-count, [data-cart-count]');
      if (!badge || typeof badge.animate !== 'function') return;
      badge.animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.5)' }, { transform: 'scale(1)' }],
        { duration: 420, easing: 'ease-out' },
      );
    },

    /** Christmas: the count hops twice and settles (transform only — no layout). */
    bounceBadge() {
      const badge = findVisible('.sh-cart-count, [data-cart-count]');
      if (!badge || typeof badge.animate !== 'function') return;
      badge.animate(
        [
          { transform: 'translateY(0) scale(1)' },
          { transform: 'translateY(-9px) scale(1.35)', offset: 0.3 },
          { transform: 'translateY(0) scale(0.92)', offset: 0.55 },
          { transform: 'translateY(-4px) scale(1.12)', offset: 0.75 },
          { transform: 'translateY(0) scale(1)' },
        ],
        { duration: 620, easing: 'ease-out' },
      );
    },

    /** Rockets for `durationMs`; particles then fade out on their own. */
    fireworks(durationMs = 3000) {
      const now = performance.now();
      launchUntil = now + durationMs;
      nextLaunch = now;
      run();
    },

    destroy() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      particles = [];
      launchUntil = 0;
      removeCanvas();
      nodes.forEach((el) => el.remove());
      nodes.clear();
    },
  };
}

export type FestivalEngine = ReturnType<typeof createEngine>;
