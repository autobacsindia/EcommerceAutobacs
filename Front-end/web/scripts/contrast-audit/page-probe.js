/* eslint-disable */
/**
 * Runs INSIDE the page (contrast-audit.mjs injects it as window.__probe).
 *
 * collect() lists everything a shopper has to see — text, placeholders, icons,
 * field borders — with the colour it is drawn in and where it sits. The colour
 * BEHIND it is not worked out from CSS: hide() makes the text and icons
 * invisible, the runner takes a screenshot, and the real pixels are read. That
 * is what makes photos, gradients and stacked layers measurable.
 */
(() => {
  const INTERACTIVE = 'a[href],button,[role=button],[role=tab],[role=option],[role=menuitem],summary,label,input,select,textarea';
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const memo = new Map();
  /** Any CSS colour (oklch, color-mix…) → [r,g,b,a]. */
  const rgba = (c) => {
    if (memo.has(c)) return memo.get(c);
    cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data; const v = [d[0], d[1], d[2], d[3] / 255];
    memo.set(c, v); return v;
  };
  const alphaOf = (el) => { let a = 1; for (let e = el; e; e = e.parentElement) a *= +getComputedStyle(e).opacity; return a; };
  const fixedRoot = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { if (getComputedStyle(e).position === 'fixed') return e; } return null; };
  /** Under an open menu or list: `top` sits in a raised layer that does not hold `el`. */
  const raisedOver = (top, el) => { for (let e = top; e && !e.contains(el); e = e.parentElement) if (+getComputedStyle(e).zIndex >= 20) return true; return false; };
  const visible = (el, r) => {
    if (r.width < 2 || r.height < 2 || r.bottom + scrollY < 0 || r.right <= 0 || r.left >= innerWidth) return false;
    if (el.checkVisibility && !el.checkVisibility()) return false; // inside a closed <details>
    const s = getComputedStyle(el);
    return s.visibility === 'visible' && s.display !== 'none' && !(s.clip === 'rect(0px, 0px, 0px, 0px)' || s.clipPath === 'inset(50%)');
  };
  /** Cut a box to what its scrolling / clipping ancestors actually show. */
  const clip = (el, r) => {
    let b = { l: r.left, t: r.top, r: r.right, b: r.bottom };
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
        const q = e.getBoundingClientRect();
        b = { l: Math.max(b.l, q.left), t: Math.max(b.t, q.top), r: Math.min(b.r, q.right), b: Math.min(b.b, q.bottom) };
      }
      if (s.position === 'fixed') break;
    }
    b.l = Math.max(b.l, 0); b.r = Math.min(b.r, innerWidth);
    return b.r - b.l > 2 && b.b - b.t > 2 ? b : null;
  };
  /** A tilted label's box is bigger than the label: only its middle is really behind the text. */
  const tilted = (el) => { for (let e = el, i = 0; e && i < 4; e = e.parentElement, i++) { const m = getComputedStyle(e).transform.match(/^matrix\(([^,]+), ([^,]+)/); if (m && Math.abs(+m[2]) > 0.05) return true; } return false; };
  const sig = (el) => {
    const one = (e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).slice(0, 14).join('.') : '');
    return one(el) + (el.parentElement ? ' < ' + one(el.parentElement).slice(0, 90) : '');
  };
  const isDisabled = (el) => !!el.closest(':disabled,[aria-disabled=true]');

  window.__probe = {
    markStates() {
      const near = document.querySelectorAll(INTERACTIVE + ',[class*="hover:"],[class*="group"],article,li,tr,[class*="card"]');
      near.forEach((e) => e.setAttribute('data-ca', e.matches(INTERACTIVE + ',[tabindex]') && !e.matches('label,[tabindex="-1"]') ? 'focusable' : ''));
      return near.length;
    },
    collect({ fixed, interactiveOnly }) {
      const out = [];
      const push = (el, kind, color, rects, extra = {}) => {
        const root = fixedRoot(el);
        if (!!root !== !!fixed) return;
        // A floating control under an open popup is not what the shopper is looking at.
        if (root && rects[0]) { const q = rects[0]; const top = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2); if (top && !root.contains(top) && fixedRoot(top)) return; }
        if (!root && rects[0]) { const q = rects[0]; const top = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2); if (top && !el.contains(top) && raisedOver(top, el)) return; }
        const [r, g, b, a] = rgba(color); const alpha = a * alphaOf(el);
        if (alpha < 0.02) return;
        if (tilted(el)) rects = rects.map((q) => new DOMRect(q.x + q.width * 0.4, q.y + q.height * 0.4, Math.max(3, q.width * 0.2), Math.max(3, q.height * 0.2)));
        const boxes = rects.map((q) => clip(el, q)).filter(Boolean).slice(0, 4)
          .map((q) => [q.l, q.t + (fixed ? 0 : scrollY), q.r, q.b + (fixed ? 0 : scrollY)].map(Math.round));
        if (!boxes.length) return;
        out.push({ kind, color: [r, g, b, +alpha.toFixed(3)], boxes, sig: sig(el), disabled: isDisabled(el), hot: !!el.closest(INTERACTIVE), ...extra });
      };
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n; (n = walk.nextNode());) {
        const t = n.nodeValue.trim(); const el = n.parentElement;
        if (t.length < 1 || !el || /^(SCRIPT|STYLE|NOSCRIPT|OPTION|TITLE|TEXTAREA)$/.test(el.tagName) || el.closest('svg')) continue;
        // Emoji and separators draw themselves / carry nothing.
        if (!/[\p{L}\p{N}]/u.test(t)) continue;
        if (interactiveOnly && !el.closest('[data-ca]')) continue;
        const range = document.createRange(); range.selectNodeContents(n);
        const rects = [...range.getClientRects()].filter((r) => visible(el, r)); if (!rects.length) continue;
        const s = getComputedStyle(el); const size = parseFloat(s.fontSize); const bold = +s.fontWeight >= 700;
        const clipText = (s.webkitBackgroundClip || s.backgroundClip) === 'text';
        if (clipText) continue;
        const fill = s.webkitTextFillColor && s.webkitTextFillColor !== s.color ? s.webkitTextFillColor : s.color;
        push(el, 'text', fill, rects, { text: t.slice(0, 40), large: size >= 24 || (bold && size >= 18.66) });
      }
      document.querySelectorAll('input,select,textarea').forEach((el) => {
        const r = el.getBoundingClientRect(); if (!visible(el, r) || /^(hidden|checkbox|radio|file|range)$/.test(el.type)) return;
        const s = getComputedStyle(el);
        const inner = new DOMRect(r.left + 4, r.top + 4, Math.max(3, r.width * 0.6), Math.max(3, r.height - 8));
        const ph = !el.value && el.placeholder;
        push(el, ph ? 'placeholder' : 'field-text', ph ? getComputedStyle(el, '::placeholder').color : s.color, [inner], { text: (ph || el.value || el.options?.[el.selectedIndex]?.text || '').slice(0, 40), large: false });
        // A field must be findable: its border, or its fill, against what is around it.
        if (parseFloat(s.borderTopWidth) > 0 || rgba(s.backgroundColor)[3] > 0) {
          push(el, 'field-edge', parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none' ? s.borderTopColor : s.backgroundColor, [r], { fill: rgba(s.backgroundColor), text: el.name || el.id || '' });
        }
      });
      document.querySelectorAll('svg').forEach((el) => {
        const r = el.getBoundingClientRect(); if (r.width > 64 || r.height > 64 || !visible(el, r)) return;
        const host = el.closest(INTERACTIVE); if (!host || (interactiveOnly && !el.closest('[data-ca]'))) return;
        // An icon beside a written label is decoration; one on its own is the label.
        const shape = el.querySelector('path,circle,rect,line,polyline,polygon,use') || el; const s = getComputedStyle(shape);
        const paint = s.stroke !== 'none' && rgba(s.stroke)[3] > 0 ? s.stroke : s.fill; if (!paint || paint === 'none' || paint.startsWith('url')) return;
        push(el, 'icon', paint, [r], { alone: !(host.innerText || '').trim() && !host.querySelector('img[alt]:not([alt=""])'), text: (host.getAttribute('aria-label') || host.innerText || '').trim().slice(0, 40) });
      });
      return out;
    },
  };
})();
