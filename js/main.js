// Health1st — page interactions.
const html = document.documentElement;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
const isNarrow = () => window.innerWidth < 860;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/* ---------- Smooth scroll (Lenis + ScrollTrigger) ---------- */
let lenis = null;
if (!reduceMotion && window.Lenis) {
  lenis = new window.Lenis({ duration: 1.15, easing: (t) => 1 - Math.pow(1 - t, 4) });
  if (window.gsap && window.ScrollTrigger) {
    gsap.registerPlugin(ScrollTrigger);
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add((t) => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
  } else {
    const loop = (t) => { lenis.raf(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
}
$$('a[href^="#"]').forEach((a) => {
  a.addEventListener('click', (e) => {
    const id = a.getAttribute('href');
    const target = id === '#top' ? document.body : $(id);
    if (!target) return;
    e.preventDefault();
    if (lenis) lenis.scrollTo(id === '#top' ? 0 : target, { offset: -72 });
    else (id === '#top' ? window.scrollTo({ top: 0 }) : target.scrollIntoView());
    history.replaceState(null, '', id);
  });
});

/* ---------- Particle world ---------- */
let world = null;
const canvas = $('#world');
function hasWebGL() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); }
  catch { return false; }
}
if (reduceMotion || !hasWebGL()) {
  html.classList.add('no-webgl');
} else {
  import('./scene.js')
    .then(({ initScene }) => {
      world = initScene(canvas, { mobile: isNarrow() });
      applyScene(currentSceneEl || $('[data-scene]'));
    })
    .catch((err) => { console.warn('3D scene unavailable:', err); html.classList.add('no-webgl'); });
}

let currentSceneEl = null;
function applyScene(el) {
  if (!el) return;
  currentSceneEl = el;
  if (!world) return;
  const side = el.dataset.side || 'center';
  const narrow = isNarrow();
  const x = narrow ? 0 : side === 'right' ? 1.75 : side === 'left' ? -1.75 : 0;
  let opacity = parseFloat(el.dataset.dim || '1');
  if (narrow) opacity = Math.min(opacity, 0.5);
  world.set({
    morph: parseFloat(el.dataset.scene || '0'),
    x,
    opacity,
    scale: (narrow ? 0.72 : 1) * (side === 'center' ? 1.15 : 1),
  });
}
// whichever section crosses the middle of the viewport drives the scene
const sceneIO = new IntersectionObserver((entries) => {
  entries.forEach((e) => { if (e.isIntersecting) applyScene(e.target); });
}, { rootMargin: '-50% 0px -50% 0px' });
$$('[data-scene]').forEach((el) => sceneIO.observe(el));
window.addEventListener('resize', () => applyScene(currentSceneEl));

/* ---------- Word-split headlines ---------- */
$$('[data-split]').forEach((el) => {
  let i = 0;
  const walk = (node) => {
    [...node.childNodes].forEach((n) => {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach((part) => {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.append(' '); return; }
          const w = document.createElement('span');
          w.className = 'w';
          const wi = document.createElement('span');
          wi.className = 'wi';
          wi.style.setProperty('--i', i++);
          wi.textContent = part;
          w.append(wi);
          frag.append(w);
        });
        n.replaceWith(frag);
      } else if (n.nodeType === 1 && n.tagName !== 'BR') {
        walk(n);
      }
    });
  };
  walk(el);
});

/* ---------- Reveals ---------- */
$$('[data-reveal-group]').forEach((g) => {
  [...g.children].forEach((c, i) => c.style.setProperty('--d', `${i * 90}ms`));
});
const revealIO = new IntersectionObserver((entries) => {
  entries.forEach((e) => {
    if (!e.isIntersecting) return;
    e.target.classList.add('is-in');
    revealIO.unobserve(e.target);
  });
}, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
$$('[data-reveal], [data-split], [data-reveal-group] > *').forEach((el) => revealIO.observe(el));
html.classList.add('reveal-ready');

/* ---------- Hero exit on scroll ---------- */
if (!reduceMotion && window.gsap && window.ScrollTrigger) {
  gsap.registerPlugin(ScrollTrigger);
  gsap.to('.hero-inner', {
    yPercent: -14, opacity: 0, ease: 'none',
    scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom 15%', scrub: true },
  });
  gsap.fromTo('.wordmark', { yPercent: 40 }, {
    yPercent: 14, ease: 'none',
    scrollTrigger: { trigger: '.footer', start: 'top bottom', end: 'bottom bottom', scrub: true },
  });
}

/* ---------- ECG line ---------- */
(function buildECG() {
  let d = 'M0 60';
  for (let x0 = 0; x0 < 1200; x0 += 300) {
    d += ` L${x0 + 90} 60 L${x0 + 105} 52 L${x0 + 118} 60 L${x0 + 134} 60 L${x0 + 142} 70 L${x0 + 154} 8 L${x0 + 167} 100 L${x0 + 177} 60 L${x0 + 205} 60 L${x0 + 225} 46 L${x0 + 248} 60 L${x0 + 300} 60`;
  }
  $$('.ecg path').forEach((p) => p.setAttribute('d', d));
})();

/* ---------- Nav state ---------- */
const nav = $('#nav');
const onScroll = () => nav.classList.toggle('is-scrolled', window.scrollY > 24);
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

/* ---------- Custom cursor ---------- */
(function cursor() {
  if (!finePointer || reduceMotion) return;
  html.classList.add('has-cursor');
  const dot = $('.cursor-dot');
  const ring = $('.cursor-ring');
  let mx = -100, my = -100, rx = -100, ry = -100;
  const place = (el, x, y) => { el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`; };

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    mx = e.clientX; my = e.clientY;
    if (rx < -50) { rx = mx; ry = my; }
    place(dot, mx, my);
    dot.classList.remove('is-hidden'); ring.classList.remove('is-hidden');
  }, { passive: true });
  html.addEventListener('pointerleave', () => { dot.classList.add('is-hidden'); ring.classList.add('is-hidden'); });
  window.addEventListener('pointerdown', () => ring.classList.add('is-down'));
  window.addEventListener('pointerup', () => ring.classList.remove('is-down'));

  const setState = (state) => {
    ['is-hover', 'is-cta', 'is-text'].forEach((c) => { ring.classList.toggle(c, c === state); dot.classList.toggle(c, c === state); });
  };
  document.addEventListener('pointerover', (e) => {
    if (e.target.closest('[data-cursor="cta"]')) return setState('is-cta');
    if (e.target.closest('input:not([type="checkbox"]), textarea')) return setState('is-text');
    if (e.target.closest('a, button, summary, select, [role="tab"], .card')) return setState('is-hover');
    setState(null);
  });

  (function follow() {
    rx += (mx - rx) * 0.2;
    ry += (my - ry) * 0.2;
    place(ring, rx, ry);
    requestAnimationFrame(follow);
  })();
})();

/* ---------- Magnetic buttons ---------- */
if (finePointer && !reduceMotion) {
  $$('[data-magnetic]').forEach((el) => {
    el.addEventListener('pointermove', (e) => {
      // measure from the button's resting position, not where the pull has already moved it
      const r = el.getBoundingClientRect();
      const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      const dx = e.clientX - (r.left - m.m41 + r.width / 2);
      const dy = e.clientY - (r.top - m.m42 + r.height / 2);
      el.style.transform = `translate(${dx * 0.12}px, ${dy * 0.2}px)`;
    });
    el.addEventListener('pointerleave', () => { el.style.transform = ''; });
  });
}

/* ---------- Card spotlight ---------- */
$$('.card').forEach((card) => {
  card.addEventListener('pointermove', (e) => {
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${e.clientX - r.left}px`);
    card.style.setProperty('--my', `${e.clientY - r.top}px`);
  });
});

/* ---------- How it works: active step ---------- */
(function steps() {
  const steps = $$('.step');
  const num = $('.how-num');
  const rail = $('.how-rail i');
  const stepIO = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      const idx = +e.target.dataset.step;
      steps.forEach((s, i) => s.classList.toggle('is-active', i === idx));
      if (num) num.textContent = String(idx + 1).padStart(2, '0');
      if (rail) rail.style.transform = `scaleX(${(idx + 1) / steps.length})`;
    });
  }, { rootMargin: '-45% 0px -45% 0px' });
  steps.forEach((s) => stepIO.observe(s));
  steps[0]?.classList.add('is-active');
})();

/* ---------- Tabs ---------- */
(function tabs() {
  const list = $('[role="tablist"]');
  if (!list) return;
  const tabs = $$('[role="tab"]', list);
  const ink = $('.tab-ink', list);
  const moveInk = (t) => {
    ink.style.width = `${t.offsetWidth}px`;
    ink.style.transform = `translateX(${t.offsetLeft}px)`;
  };
  const select = (t, focus) => {
    tabs.forEach((x) => {
      const on = x === t;
      x.setAttribute('aria-selected', on);
      x.tabIndex = on ? 0 : -1;
      $('#' + x.getAttribute('aria-controls')).hidden = !on;
    });
    moveInk(t);
    if (focus) t.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t));
    t.addEventListener('keydown', (e) => {
      const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      select(tabs[(i + dir + tabs.length) % tabs.length], true);
    });
  });
  // Links elsewhere on the page can open a tab, e.g. the hero's note for patients.
  $$('a[data-tab]').forEach((a) => a.addEventListener('click', () => {
    const tab = $('#' + a.dataset.tab);
    if (tab) select(tab);
  }));
  const init = () => moveInk(tabs.find((t) => t.getAttribute('aria-selected') === 'true'));
  window.addEventListener('resize', init);
  document.fonts?.ready.then(init);
  init();
})();

/* ---------- Count-up numbers ---------- */
(function counters() {
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      io.unobserve(e.target);
      const el = e.target;
      const end = +el.dataset.count;
      if (reduceMotion) { el.textContent = end; return; }
      const dur = 1600, t0 = performance.now();
      const step = (now) => {
        const p = Math.min((now - t0) / dur, 1);
        const eased = 1 - Math.pow(2, -10 * p);
        el.textContent = Math.round(end * (p === 1 ? 1 : eased));
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }, { threshold: 0.6 });
  $$('[data-count]').forEach((el) => io.observe(el));
})();

/* ---------- Risk dial demo ---------- */
(function riskDial() {
  const card = $('.dial-card');
  if (!card) return;
  const arc = $('.dial-arc', card);
  const val = $('.dial-val', card);
  const goals = $$('.goals li', card);
  const C = 2 * Math.PI * 84;
  const MAX = 25;
  const levels = [18, 15.2, 12.6, 10.4, 9.1];
  const coral = [255, 92, 122], cyan = [79, 243, 210];
  arc.style.strokeDasharray = C;
  let value = levels[0], running = false, timer = 0, raf = 0;

  const render = (v) => {
    arc.style.strokeDashoffset = C * (1 - v / MAX);
    const k = Math.min(Math.max((levels[0] - v) / (levels[0] - levels[4]), 0), 1);
    const col = coral.map((c, i) => Math.round(c + (cyan[i] - c) * k));
    arc.style.stroke = `rgb(${col})`;
    arc.style.color = `rgb(${col})`;
    val.textContent = `${v.toFixed(1)}%`;
  };
  const tweenTo = (to, dur = 1100) => {
    cancelAnimationFrame(raf);
    const from = value, t0 = performance.now();
    const step = (now) => {
      const p = Math.min((now - t0) / dur, 1);
      value = from + (to - from) * (1 - Math.pow(1 - p, 3));
      render(value);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };
  let stage = 0;
  const next = () => {
    if (!running) return;
    if (stage < goals.length) {
      goals[stage].classList.add('done');
      stage++;
      tweenTo(levels[stage]);
      timer = setTimeout(next, 1500);
    } else {
      timer = setTimeout(() => {
        goals.forEach((g) => g.classList.remove('done'));
        stage = 0;
        tweenTo(levels[0], 900);
        timer = setTimeout(next, 1400);
      }, 2600);
    }
  };
  render(value);
  if (reduceMotion) { goals.forEach((g) => g.classList.add('done')); value = levels[4]; render(value); return; }
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting && !running) { running = true; timer = setTimeout(next, 700); }
    else if (!e.isIntersecting && running) { running = false; clearTimeout(timer); }
  }, { threshold: 0.4 }).observe(card);
})();

/* ---------- Marquees: duplicate content for a seamless loop ---------- */
$$('.marquee-track').forEach((track) => {
  [...track.children].forEach((c) => {
    const clone = c.cloneNode(true);
    clone.setAttribute('aria-hidden', 'true');
    track.append(clone);
  });
});

/* ---------- Footer year ---------- */
$('#year').textContent = new Date().getFullYear();
