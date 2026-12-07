/**
 * PageFlip — Vanilla JS port of Kokonut UI PageFlip (@dorianbaffier, MIT License)
 * Exact polygon fold clipping, mirrored back flap, corner peek, drag & tap physics.
 */
(function (global) {
  const SINGLE_BELOW = 520;
  const PEEK_ZONE = 64;
  const PEEK_MAX = 34;
  const DRAG_SLOP = 4;
  const TURN_MS = 600;
  const SETTLE_MS = 320;
  const HIDDEN = Symbol('hidden');

  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const dot = (a, b) => a.x * b.x + a.y * b.y;
  const len = (a) => Math.hypot(a.x, a.y);
  const lerp = (a, b, t) => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });

  function cubicBezier(p1x, p1y, p2x, p2y) {
    return function (t) {
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      let u = t;
      for (let i = 0; i < 6; i++) {
        const x = 3 * (1 - u) * (1 - u) * u * p1x + 3 * (1 - u) * u * u * p2x + u * u * u - t;
        const dx = 3 * (1 - u) * (1 - u) * p1x + 6 * (1 - u) * u * (p2x - p1x) + 3 * u * u * (1 - p2x);
        if (Math.abs(dx) < 1e-6) break;
        u = Math.max(0, Math.min(1, u - x / dx));
      }
      return 3 * (1 - u) * (1 - u) * u * p1y + 3 * (1 - u) * u * u * p2y + u * u * u;
    };
  }

  const easeTurn = cubicBezier(0.32, 0.72, 0, 1);
  const easeSettle = cubicBezier(0.23, 1, 0.32, 1);

  function within(p, center, radius) {
    const d = sub(p, center);
    const l = len(d);
    if (l <= radius) return p;
    return { x: center.x + (d.x / l) * radius, y: center.y + (d.y / l) * radius };
  }

  function clipPolygon(poly, m, n, keepNegative) {
    const side = (p) => {
      const d = dot(sub(p, m), n);
      return keepNegative ? -d : d;
    };
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const da = side(a);
      const db = side(b);
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) {
        out.push(lerp(a, b, da / (da - db)));
      }
    }
    return out;
  }

  function polygonStr(points, dx) {
    return points.length
      ? `polygon(${points.map((p) => `${(p.x - dx).toFixed(2)}px ${p.y.toFixed(2)}px`).join(', ')})`
      : 'polygon(0 0)';
  }

  function foldStyles(turn, w, h) {
    const x0 = turn.dir === 1 ? w : 0;
    const page = [
      { x: x0, y: 0 },
      { x: x0 + w, y: 0 },
      { x: x0 + w, y: h },
      { x: x0, y: h },
    ];
    const d = sub(turn.at, turn.corner);
    const l = len(d);
    if (l < 0.5) return null;
    const n = { x: d.x / l, y: d.y / l };
    const m = lerp(turn.corner, turn.at, 0.5);
    const front = clipPolygon(page, m, n, false);
    const flap = clipPolygon(page, m, n, true);

    const a = 1 - 2 * n.x * n.x;
    const bc = -2 * n.x * n.y;
    const dd = 1 - 2 * n.y * n.y;
    const k = 2 * dot(m, n);
    const bx = k * n.x;
    const by = k * n.y;
    const e = a * x0 + bx - x0;
    const f = bc * x0 + by;

    return {
      frontClip: polygonStr(front, x0),
      flapClip: polygonStr(flap, x0),
      flapTransform: `matrix(${a}, ${bc}, ${bc}, ${dd}, ${e}, ${f})`,
      progress: Math.min(1, l / (2 * w)),
    };
  }

  function twoPages(pages, spread, dir) {
    const leftOf = (s) => (s > 0 ? pages[2 * s - 1] : undefined);
    const rightOf = (s) => pages[2 * s];
    if (!dir) return { left: leftOf(spread), right: rightOf(spread) };
    const target = spread + dir;
    return dir === 1
      ? { left: leftOf(spread), right: rightOf(target), turning: rightOf(spread), back: leftOf(target) }
      : { left: leftOf(target), right: rightOf(spread), turning: leftOf(spread), back: rightOf(target) };
  }

  function onePage(pages, page, dir) {
    if (dir === 1) return { right: pages[page + 1], turning: pages[page], back: null };
    if (dir === -1) return { right: pages[page], back: pages[page - 1] ?? HIDDEN };
    return { right: pages[page] };
  }

  function centerShift({ left, right }) {
    if (left === undefined) return -0.25;
    return right === undefined ? 0.25 : 0;
  }

  function makePaper(side, htmlContent, back = false, extraStyle = null) {
    const paper = document.createElement('div');
    paper.className = `pf-paper pf-side-${side}${back ? ' pf-back' : ''}`;
    if (extraStyle) Object.assign(paper.style, extraStyle);

    const innerWrap = document.createElement('div');
    innerWrap.className = back ? 'pf-inner pf-flipped' : 'pf-inner';
    const content = document.createElement('div');
    content.className = 'pf-content';
    if (typeof htmlContent === 'string') {
      content.innerHTML = htmlContent;
    } else if (htmlContent instanceof Node) {
      content.appendChild(htmlContent.cloneNode(true));
    }
    innerWrap.appendChild(content);
    paper.appendChild(innerWrap);

    const gutter = document.createElement('span');
    gutter.className = `pf-gutter pf-gutter-${side}`;
    gutter.setAttribute('aria-hidden', 'true');
    paper.appendChild(gutter);

    return paper;
  }

  function mountPageFlip(container, pages, options = {}) {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    container.innerHTML = `
      <div class="pf-frame">
        <div class="pf-slider">
          <div class="pf-book"></div>
        </div>
        <div class="pf-nav">
          <button type="button" class="pf-nav-btn pf-prev" aria-label="Previous page">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4 6 8l4 4"/></svg>
          </button>
          <span class="pf-indicator" aria-live="polite"></span>
          <button type="button" class="pf-nav-btn pf-next" aria-label="Next page">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 4 4 4-4 4"/></svg>
          </button>
        </div>
      </div>
    `;

    const frame = container.querySelector('.pf-frame');
    const slider = container.querySelector('.pf-slider');
    const book = container.querySelector('.pf-book');
    const prevBtn = container.querySelector('.pf-prev');
    const nextBtn = container.querySelector('.pf-next');
    const indicator = container.querySelector('.pf-indicator');

    let layoutMode = options.layoutMode || 'auto';
    let single = isNarrowLayout();
    const getSpreads = () => (single ? pages.length : Math.floor(pages.length / 2) + 1);
    let spread = Math.max(0, Math.min(getSpreads() - 1, options.initialSpread || 0));
    let turn = null;
    let heading = null;
    let size = { w: 0, h: 0 };
    let press = null;
    let rafId = null;
    let playing = false;
    let committing = false;

    const canTurn = (dir) => (dir === 1 ? spread < getSpreads() - 1 : spread > 0);
    const cornerFor = (dir, y) => ({ x: dir === 1 ? 2 * size.w : 0, y: y < size.h / 2 ? 0 : size.h });

    function reach(p, corner) {
      const { w, h } = size;
      const spineSame = { x: w, y: corner.y };
      const spineOther = { x: w, y: corner.y === 0 ? h : 0 };
      return within(within(p, spineSame, w), spineOther, Math.hypot(w, h));
    }

    function stopAnim() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      playing = false;
    }

    function render() {
      const spreads = getSpreads();
      const fold = turn && size.w ? foldStyles(turn, size.w, size.h) : null;
      const layers = single ? onePage(pages, spread, turn?.dir) : twoPages(pages, spread, turn?.dir);
      const shift = single ? 0 : centerShift(twoPages(pages, heading ?? spread));

      slider.classList.toggle('pf-single', single);
      slider.style.transform = `translateX(${single ? -50 : shift * 100}%)`;

      book.innerHTML = '';
      if (layers.left !== undefined) book.appendChild(makePaper('left', layers.left));
      if (layers.right !== undefined) book.appendChild(makePaper('right', layers.right));

      if (turn && layers.turning !== undefined) {
        const side = turn.dir === 1 ? 'right' : 'left';
        const style = fold ? { clipPath: fold.frontClip } : null;
        book.appendChild(makePaper(side, layers.turning, false, style));
      }

      if (turn && fold && layers.back !== undefined && layers.back !== HIDDEN) {
        const wrap = document.createElement('div');
        wrap.className = 'pf-shadow-wrap';
        wrap.style.filter = `drop-shadow(0 ${(2 + fold.progress * 6).toFixed(2)}px ${(6 + fold.progress * 10).toFixed(2)}px rgb(0 0 0 / ${(0.12 + (1 - fold.progress) * 0.1).toFixed(3)}))`;
        const side = turn.dir === 1 ? 'right' : 'left';
        wrap.appendChild(makePaper(side, layers.back, true, {
          clipPath: fold.flapClip,
          transform: fold.flapTransform,
        }));
        book.appendChild(wrap);
      }

      const first = single ? spread + 1 : Math.max(1, 2 * spread);
      const last = single ? spread + 1 : Math.min(pages.length, 2 * spread + 1);
      indicator.textContent = `${first === last ? first : `${first}-${last}`} of ${pages.length}`;

      prevBtn.setAttribute('aria-disabled', spread === 0 ? 'true' : 'false');
      nextBtn.setAttribute('aria-disabled', spread >= spreads - 1 ? 'true' : 'false');
    }

    function runAnim(from, to, complete) {
      stopAnim();
      const startPt = from.at;
      const lift = complete ? size.h * 0.14 * (from.corner.y === 0 ? 1 : -1) : 0;
      const duration = complete ? TURN_MS : SETTLE_MS;
      const ease = complete ? easeTurn : easeSettle;
      committing = complete;
      const nextSpread = spread + from.dir;
      if (complete) heading = nextSpread;
      playing = true;
      const t0 = performance.now();

      function tick(now) {
        const raw = Math.min(1, (now - t0) / duration);
        const t = ease(raw);
        const p = lerp(startPt, to, t);
        turn = { ...from, at: { x: p.x, y: p.y + Math.sin(Math.PI * raw) * lift } };
        render();
        if (raw < 1) {
          rafId = requestAnimationFrame(tick);
        } else {
          playing = false;
          committing = false;
          turn = null;
          heading = null;
          if (complete) {
            spread = nextSpread;
            options.onSpreadChange?.(spread);
          }
          render();
        }
      }
      rafId = requestAnimationFrame(tick);
    }

    function go(dir) {
      if (!canTurn(dir) || !size.w || committing) return;
      if (reduceMotion) {
        spread += dir;
        options.onSpreadChange?.(spread);
        render();
        return;
      }
      const corner = cornerFor(dir, size.h);
      runAnim(
        { dir, corner, at: { x: corner.x - dir * 1, y: corner.y - 1 } },
        { x: corner.x - dir * 2 * size.w, y: corner.y },
        true
      );
    }

    function localPt(e) {
      const rect = book.getBoundingClientRect();
      const k = book.offsetWidth ? rect.width / book.offsetWidth : 1;
      return { x: (e.clientX - rect.left) / k, y: (e.clientY - rect.top) / k };
    }

    function peek(p) {
      const dir = p.x >= size.w ? 1 : -1;
      const corner = cornerFor(dir, p.y);
      const near = canTurn(dir) && len(sub(p, corner)) < PEEK_ZONE;
      if (!near) {
        if (turn) runAnim(turn, turn.corner, false);
        return;
      }
      stopAnim();
      const toward = sub(p, corner);
      const l = Math.max(1, len(toward));
      const lift = Math.min(PEEK_MAX, l * 0.6 + 14);
      turn = {
        dir,
        corner,
        at: reach({ x: corner.x + (toward.x / l) * lift, y: corner.y + (toward.y / l) * lift }, corner),
      };
      render();
    }

    book.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !size.w || committing) return;
      if (e.target.closest('button, a')) return;
      const p = localPt(e);
      const isTouch = e.pointerType === 'touch' || e.pointerType === 'pen';
      const slop = isTouch ? 12 : DRAG_SLOP;
      const backZone = single && p.x < size.w * 1.3;
      const dir = p.x >= size.w && !backZone ? 1 : -1;
      if (!isTouch && !canTurn(dir)) return;
      if (reduceMotion) {
        if (canTurn(dir)) go(dir);
        return;
      }
      stopAnim();
      try { book.setPointerCapture(e.pointerId); } catch (_) {}
      if (single && dir === -1) {
        press = { start: p, last: p, dragging: false, back: true, slop };
        return;
      }
      if (!canTurn(dir)) {
        if (isTouch) press = { start: p, last: p, dragging: false, swipeOnly: true, slop };
        return;
      }
      press = { start: p, last: p, dragging: false, slop };
      const corner = turn?.dir === dir ? turn.corner : cornerFor(dir, p.y);
      turn = { dir, corner, at: turn?.dir === dir ? turn.at : corner };
      render();
    });

    book.addEventListener('pointermove', (e) => {
      const p = localPt(e);
      if (press) press.last = p;
      if (press?.back || press?.swipeOnly) {
        if (len(sub(p, press.start)) >= press.slop) press.dragging = true;
        return;
      }
      if (press && turn) {
        if (!press.dragging && len(sub(p, press.start)) < press.slop) return;
        press.dragging = true;
        turn = { ...turn, at: reach(p, turn.corner) };
        render();
        return;
      }
      if (e.pointerType === 'mouse' && !playing && !reduceMotion) {
        peek(p);
      }
    });

    function onUp(e) {
      const p = press;
      const cur = turn;
      press = null;
      if (!p) return;
      const isCancel = e && e.type === 'pointercancel';
      const dx = p.last.x - p.start.x;
      const swipeThreshold = Math.min(44, Math.max(24, size.w * 0.14));

      if (p.swipeOnly) {
        if (!isCancel && dx < -swipeThreshold && canTurn(1)) go(1);
        else if (!isCancel && dx > swipeThreshold && canTurn(-1)) go(-1);
        return;
      }

      if (p.back) {
        if (!isCancel) {
          if (!p.dragging) go(-1);
          else if (dx > swipeThreshold && canTurn(-1)) go(-1);
          else if (dx < -swipeThreshold && canTurn(1)) go(1);
        }
        return;
      }
      if (!cur) return;
      if (isCancel) {
        runAnim(cur, cur.corner, false);
        return;
      }
      if (p.dragging && ((cur.dir === 1 && dx > swipeThreshold && canTurn(-1)) ||
          (cur.dir === -1 && dx < -swipeThreshold && canTurn(1)))) {
        const swipeDir = dx > 0 ? -1 : 1;
        turn = null;
        render();
        go(swipeDir);
        return;
      }
      const crossed = cur.dir === 1
        ? (cur.at.x < size.w || dx < -swipeThreshold)
        : (cur.at.x > size.w || dx > swipeThreshold);
      const complete = p.dragging ? crossed : true;
      runAnim(
        cur,
        complete ? { x: cur.corner.x - cur.dir * 2 * size.w, y: cur.corner.y } : cur.corner,
        complete
      );
    }

    book.addEventListener('pointerup', onUp);
    book.addEventListener('pointercancel', onUp);
    book.addEventListener('pointerleave', () => {
      if (!press && turn && !playing) runAnim(turn, turn.corner, false);
    });

    prevBtn.addEventListener('click', () => { if (spread > 0) go(-1); });
    nextBtn.addEventListener('click', () => { if (spread < getSpreads() - 1) go(1); });

    const onKey = (e) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    };
    prevBtn.addEventListener('keydown', onKey);
    nextBtn.addEventListener('keydown', onKey);

    function isNarrowLayout() {
      const backdrop = frame.closest('.modal-backdrop');
      const vw = (backdrop && backdrop.clientWidth) || window.innerWidth;
      const vh = (backdrop && backdrop.clientHeight) || window.innerHeight;
      if (layoutMode === 'single') return true;
      if (layoutMode === 'spread') return vw < 480;
      return Math.min(vw, vh) < 500 || (vh > vw && vw < 900);
    }

    function measure() {
      const narrow = isNarrowLayout();
      if (narrow !== single) {
        single = narrow;
        spread = narrow ? Math.max(0, 2 * spread - 1) : Math.ceil(spread / 2);
        spread = Math.max(0, Math.min(spread, getSpreads() - 1));
      }
      if (typeof options.onModeChange === 'function') {
        options.onModeChange(single, frame.clientWidth);
      }
      size = { w: book.clientWidth / 2, h: book.clientHeight };
      render();
    }

    const ro = new ResizeObserver(measure);
    ro.observe(frame);
    ro.observe(book);
    const backdropEl = frame.closest('.modal-backdrop');
    if (backdropEl) ro.observe(backdropEl);
    requestAnimationFrame(measure);

    return {
      destroy() {
        stopAnim();
        ro.disconnect();
      },
      go,
      setMode(mode) {
        layoutMode = mode || 'auto';
        measure();
      },
      isSingle() {
        return single;
      },
      getSpread() {
        return spread;
      },
      getSpreads,
    };
  }

  global.mountPageFlip = mountPageFlip;
})(window);
