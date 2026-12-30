(() => {
'use strict';

/* ==========================================================================
   长图 · Craft Engine
   整合：
   - @paper-design/shaders  低噪慢速网格纸光氛围层（尊重 reduced-motion 与后台省电）
   - chroma-js              OKLCH 感知色彩和谐推导 + 题图「随图取色」+ WCAG 对比度校验
   - motion (Motion)        可打断弹簧滑块（Emil Kowalski 交互动效规范）
   - gsap (GSAP Skills)     matchMedia + context 编排首屏入场（仅 GPU transform + autoAlpha）
   所有外部 ESM 均异步懒加载，离线或弱网时静默回退，零报错不阻塞核心排版。
   ========================================================================== */

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const isDarkUI = () => {
  const th = document.documentElement.getAttribute('data-theme');
  if (th === 'dark') return true;
  if (th === 'light') return false;
  return matchMedia('(prefers-color-scheme: dark)').matches;
};

let chromaLib = null;
let motionLib = null;
let gsapLib = null;
let shadersLib = null;
let shaderMount = null;
let lastPaletteInfo = null;
let studioCtx = null;

const libsReady = Promise.allSettled([
  import('https://cdn.jsdelivr.net/npm/chroma-js@2/+esm').then((m) => { chromaLib = m.default || m; }),
  import('https://cdn.jsdelivr.net/npm/motion@12/+esm').then((m) => { motionLib = m; }),
  import('https://cdn.jsdelivr.net/npm/gsap@3/+esm').then((m) => { gsapLib = m.gsap || m.default || m; }),
  import('https://esm.sh/@paper-design/shaders').then((m) => { shadersLib = m; }),
]);

/* ── 1. Chroma.js OKLCH 色彩引擎与「随图取色」 ─────────────────────── */

function hexToRgba01(hex) {
  if (chromaLib) {
    try { return chromaLib(hex).gl(); } catch {}
  }
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
}

function buildShaderColors(paletteInfo) {
  const dark = isDarkUI();
  const baseBg = dark ? '#141311' : '#F4F1EA';
  const accent = paletteInfo?.accent || (dark ? '#DF654F' : '#B83B26');
  const paperBg = paletteInfo?.bg || baseBg;

  if (chromaLib) {
    try {
      const cBase = chromaLib(baseBg);
      const cAcc = chromaLib(accent);
      const cPaper = chromaLib(paperBg);
      const c1 = cBase.hex();
      const c2 = chromaLib.mix(cBase, cPaper, dark ? 0.22 : 0.65, 'oklch').hex();
      const c3 = chromaLib.mix(cBase, cAcc, dark ? 0.24 : 0.14, 'oklch').hex();
      const c4 = chromaLib.mix(cBase, cAcc.set('oklch.h', '+28'), dark ? 0.16 : 0.09, 'oklch').hex();
      return [c1, c2, c3, c4];
    } catch {}
  }

  return dark
    ? ['#141311', '#1D1B18', '#291C19', '#1B1A17']
    : ['#F4F1EA', '#FAF7F0', '#F2E5DF', '#ECE8DF'];
}

function sampleDominantRgb(img) {
  const cv = document.createElement('canvas');
  const size = 32;
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;

  let rSum = 0, gSum = 0, bSum = 0, wSum = 0;
  let rAll = 0, gAll = 0, bAll = 0, nAll = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 180) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    rAll += r; gAll += g; bAll += b; nAll++;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = (max + min) / 510;
    const sat = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255) || 1);
    // 偏好中明度、带色彩倾向的像素，避开死黑和纯白背景
    if (lum > 0.12 && lum < 0.88 && sat > 0.14) {
      const weight = 0.5 + sat * 2;
      rSum += r * weight;
      gSum += g * weight;
      bSum += b * weight;
      wSum += weight;
    }
  }

  if (wSum > 0) return [Math.round(rSum / wSum), Math.round(gSum / wSum), Math.round(bSum / wSum)];
  if (nAll > 0) return [Math.round(rAll / nAll), Math.round(gAll / nAll), Math.round(bAll / nAll)];
  return [184, 59, 38];
}

function derivePaperFromImage(img) {
  const [r, g, b] = sampleDominantRgb(img);

  if (chromaLib) {
    try {
      const seed = chromaLib(r, g, b);
      const [, seedC, seedH] = seed.oklch();
      const hue = Number.isFinite(seedH) ? seedH : 42;
      const subtleC = Math.min(0.020, Math.max(0.008, (seedC || 0.04) * 0.22));

      // 极淡藏书纸底 + 同色相深炭墨 + WCAG >= 4.5 校验强调色
      const bg = chromaLib.oklch(0.966, subtleC, hue).hex();
      let ink = chromaLib.oklch(0.19, Math.min(0.014, subtleC), hue).hex();
      if (chromaLib.contrast(bg, ink) < 12) ink = '#171511';

      const quote = chromaLib.mix(ink, bg, 0.28, 'oklch').hex();
      const sub = chromaLib.mix(ink, bg, 0.50, 'oklch').hex();
      const hair = chromaLib.mix(ink, bg, 0.84, 'oklch').hex();
      const rule = chromaLib.mix(ink, bg, 0.12, 'oklch').hex();

      let accent = chromaLib.oklch(0.46, Math.min(0.14, Math.max(0.08, seedC || 0.11)), hue);
      let tries = 0;
      while (chromaLib.contrast(bg, accent) < 4.8 && tries++ < 8) {
        accent = accent.darken(0.25);
      }

      return {
        bg,
        ink,
        quote,
        sub,
        hair,
        rule,
        accent: accent.hex(),
        swatch: chromaLib.oklch(0.84, Math.min(0.06, Math.max(0.02, subtleC * 2.4)), hue).hex(),
        grain: 0.020,
      };
    } catch {}
  }

  // 离线兜底：温和调和色
  const mix = (c, base, t) => Math.round(base + (c - base) * t);
  const toHex = (rr, gg, bb) => '#' + [rr, gg, bb].map((x) => Math.max(0, Math.min(255, x)).toString(16).padStart(2, '0')).join('');
  const bg = toHex(mix(r, 248, 0.07), mix(g, 246, 0.07), mix(b, 241, 0.07));
  const accent = toHex(Math.round(r * 0.65), Math.round(g * 0.65), Math.round(b * 0.65));
  return {
    bg,
    ink: '#1A1815',
    quote: '#4E4A43',
    sub: '#898278',
    hair: '#DDD7CC',
    rule: '#26231E',
    accent,
    swatch: toHex(mix(r, 224, 0.35), mix(g, 220, 0.35), mix(b, 212, 0.35)),
    grain: 0.020,
  };
}

/* ── 2. @paper-design/shaders 氛围纸光层 ──────────────────────────── */

function mountShader(container, paletteInfo) {
  if (!container || !shadersLib || reduceMotion()) return;
  if (shaderMount) {
    updateAmbientShader(paletteInfo);
    return;
  }

  const hexColors = buildShaderColors(paletteInfo);
  const colorFn = shadersLib.getShaderColorFromString || hexToRgba01;

  try {
    shaderMount = new shadersLib.ShaderMount(
      container,
      shadersLib.meshGradientFragmentShader,
      {
        u_colors: hexColors.map(colorFn),
        u_colorsCount: hexColors.length,
        u_distortion: 0.55,
        u_swirl: 0.16,
        u_grainMixer: 0.14,
        u_grainOverlay: 0.07,
        u_fit: shadersLib.ShaderFitOptions?.cover ?? 2,
        u_scale: 1.05,
        u_rotation: 0,
        u_offsetX: 0,
        u_offsetY: 0,
        u_originX: 0.5,
        u_originY: 0.5,
        u_worldWidth: 0,
        u_worldHeight: 0,
      },
      undefined,
      0.14,
    );
    container.classList.add('is-ready');
  } catch {
    shaderMount = null;
  }
}

function updateAmbientShader(paletteInfo) {
  if (paletteInfo) lastPaletteInfo = paletteInfo;
  if (!shaderMount || !shadersLib) return;
  const hexColors = buildShaderColors(lastPaletteInfo);
  const colorFn = shadersLib.getShaderColorFromString || hexToRgba01;
  try {
    shaderMount.setUniforms({
      u_colors: hexColors.map(colorFn),
      u_colorsCount: hexColors.length,
    });
  } catch {}
}

document.addEventListener('visibilitychange', () => {
  if (!shaderMount) return;
  try {
    shaderMount.setSpeed(document.hidden || reduceMotion() ? 0 : 0.14);
  } catch {}
});

/* ── 3. Motion + Emil 弹簧滑块（分段选择与页签） ─────────────────── */

const segUpdaters = [];

function attachSlidingIndicator(container, { activeAttr = 'aria-pressed', activeVal = 'true', kind = 'pill' } = {}) {
  if (!container) return () => {};
  container.classList.add(kind === 'underline' ? 'has-underline' : 'has-slider');

  const thumb = document.createElement('span');
  thumb.className = kind === 'underline' ? 'tab-slider' : 'seg-slider';
  thumb.setAttribute('aria-hidden', 'true');
  container.prepend(thumb);

  let hasPlaced = false;
  let activeAnim = null;

  const sync = (instant = false) => {
    const activeBtn = container.querySelector(`button[${activeAttr}="${activeVal}"]:not([hidden])`);
    if (!activeBtn || container.offsetParent === null) {
      thumb.style.opacity = '0';
      return;
    }

    const x = activeBtn.offsetLeft;
    const y = activeBtn.offsetTop;
    const w = activeBtn.offsetWidth;
    const h = activeBtn.offsetHeight;
    if (w <= 0 || h <= 0) return;

    thumb.style.opacity = '1';

    const target = kind === 'underline'
      ? { transform: `translate3d(${x}px, 0, 0)`, width: `${w}px` }
      : { transform: `translate3d(${x}px, ${y}px, 0)`, width: `${w}px`, height: `${h}px` };

    if (instant || !hasPlaced || reduceMotion()) {
      activeAnim?.stop?.();
      Object.assign(thumb.style, target);
      hasPlaced = true;
      return;
    }

    if (motionLib?.animate) {
      activeAnim?.stop?.();
      activeAnim = motionLib.animate(thumb, target, {
        type: 'spring',
        stiffness: 520,
        damping: 38,
        mass: 0.65,
      });
    } else {
      Object.assign(thumb.style, target);
    }
    hasPlaced = true;
  };

  container.addEventListener('click', () => requestAnimationFrame(() => sync(false)));
  container.addEventListener('keydown', () => requestAnimationFrame(() => sync(false)));

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => sync(true));
    ro.observe(container);
  }

  requestAnimationFrame(() => sync(true));
  segUpdaters.push(sync);
  return sync;
}

function syncAllSliders(instant = true) {
  requestAnimationFrame(() => {
    segUpdaters.forEach((fn) => fn(instant));
  });
}

function springPop(el, { y = 8, scale = 0.96 } = {}) {
  if (!el || reduceMotion() || !motionLib?.animate) return;
  motionLib.animate(
    el,
    { opacity: [0, 1], transform: [`translateY(${y}px) scale(${scale})`, 'translateY(0px) scale(1)'] },
    { type: 'spring', stiffness: 460, damping: 34, mass: 0.7 },
  );
}

/* ── 4. GSAP Skills 首屏克制编排（matchMedia + context） ──────────── */

function animateStudioEntrance() {
  if (!gsapLib || reduceMotion()) return;
  const mm = gsapLib.matchMedia();
  mm.add('(prefers-reduced-motion: no-preference)', () => {
    studioCtx?.revert();
    studioCtx = gsapLib.context(() => {
      const tl = gsapLib.timeline({ defaults: { ease: 'power3.out', duration: 0.28 } });
      tl.from('.top', { autoAlpha: 0, y: -6, clearProps: 'transform,opacity,visibility' })
        .from('.studio', { autoAlpha: 0, y: 10, clearProps: 'transform,opacity,visibility' }, '-=0.18')
        .from('.preview', { autoAlpha: 0, y: 10, clearProps: 'transform,opacity,visibility' }, '-=0.20');
    });
    return () => studioCtx?.revert();
  });
}

/* ── 对外接口 ──────────────────────────────────────────────────────── */

window.__longpicCraft = {
  ready: libsReady,
  initAmbientShader(container, paletteInfo) {
    lastPaletteInfo = paletteInfo;
    libsReady.then(() => mountShader(container, lastPaletteInfo));
  },
  updateAmbientShader,
  derivePaperFromImage,
  attachSlidingIndicator,
  syncAllSliders,
  springPop,
  initEntrance() {
    libsReady.then(() => animateStudioEntrance());
  },
};
})();
