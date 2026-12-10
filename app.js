(() => {
'use strict';

/* ==========================================================================
   长图 · 长微博排版引擎
   - 出版级微排版：连续全角标点挤压、行首引号视觉对齐、盘古之白、标题均衡断行、
     标题后首段顶格、轻字距、极细纸纹
   - 6 套极简版式：朱线 / 刊头 / 书页 / 信笺 / 边注 / 大字
   - 5 款纸色：素白 / 宣白 / 苔灰 / 月灰 / 夜墨
   - 4 套字体：黑体 / 宋体（思源宋体）/ 文楷（霞鹜文楷）/ 宋黑
   - 可选顶部题图（3:2 / 16:9 / 原比 + 图注）与眉标
   - 二分均衡分页 + 续页眉题 + 微博防压缩体积控制（1080×2240+ / ≤500KB）
   ========================================================================== */

const W = 1080;
const MIN_H = 2240;
const SAFE_BYTES = 500 * 1024;

const AIR = {
  tight: { lh: 1.76, para: 0.56, padX: 88,  padTop: 96,  padBottom: 98 },
  mid  : { lh: 1.90, para: 0.78, padX: 102, padTop: 118, padBottom: 122 },
  loose: { lh: 2.06, para: 1.04, padX: 118, padTop: 144, padBottom: 150 },
};

const SIZES = { s: 36, m: 41, l: 47 };

const FONT_FAMILIES = {
  song: '"Noto Serif SC","Songti SC","Source Han Serif SC","STSong","SimSun",serif',
  hei : '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Heiti SC",sans-serif',
  kai : '"LXGW WenKai Screen","LXGW WenKai","LXGW WenKai TC","STKaiti","Kaiti SC","BiauKai","KaiTi","STFangsong",serif',
};

const PAPERS = {
  white: { bg: '#FFFFFF', ink: '#151411', quote: '#4E4A42', sub: '#8F897F', hair: '#DDD8CE', rule: '#24221D', accent: '#B83B26', grain: 0 },
  warm : { bg: '#FAF7F0', ink: '#1D1A15', quote: '#544D42', sub: '#8C8476', hair: '#DFD8C8', rule: '#2A251D', accent: '#B83B26', grain: 0.020 },
  moss : { bg: '#EEF1EC', ink: '#19211D', quote: '#4B5751', sub: '#7C8781', hair: '#D2DBD4', rule: '#24302A', accent: '#A84832', grain: 0.018 },
  stone: { bg: '#F2F3F0', ink: '#171A19', quote: '#4B5250', sub: '#7F8683', hair: '#D4D9D5', rule: '#232826', accent: '#36586B', grain: 0.018 },
  ink  : { bg: '#161513', ink: '#EAE5DB', quote: '#B5AFA3', sub: '#7F796F', hair: '#2E2B26', rule: '#C8C2B6', accent: '#DF644C', grain: 0.026, dark: true },
};

const STYLE_DESCS = {
  redbar  : '题头上方一道红线，常规左对齐。',
  masthead: '报刊双横线题头，落款放在右上角。',
  book    : '标题和页码都居中，像书的内页。',
  letter  : '四周加一圈细框，落款旁带一枚小红点。',
  margin  : '左侧留出窄边栏，## 小标题自动落在左边。',
  oversize: '大号标题配一条横线，适合短标题。',
};

const NO_HEAD = new Set('，。、；：？！）】》」』〉％,.;:?!)]}·”’');
const NO_TAIL = new Set('（【《「『〈([{“‘');
const OPEN_PUNC = new Set('（【《「『〈“‘');
const CLOSE_PUNC = new Set('，。、；：？！）】》」』〉”’');
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const LATIN_RE = /[A-Za-z0-9]/;

const STORAGE_KEY = 'longpic';
const THEME_KEY = 'longpic.theme';

const state = {
  title: '',
  body: '',
  kicker: '',
  sign: '',
  font: 'mix',
  size: 'm',
  style: 'redbar',
  paper: 'warm',
  height: 4000,
  indent: 1,
  air: 'mid',
  coverRatio: '3:2',
  coverCaption: '',
};

// 题图只存在内存，不塞进 localStorage 避免超限
const cover = { img: null, url: null };

const $ = (sel, root = document) => root.querySelector(sel);

const el = {
  title: $('#title'),
  body: $('#body'),
  kicker: $('#kicker'),
  sign: $('#sign'),
  coverInput: $('#cover-input'),
  coverDrop: $('#cover-drop'),
  coverBox: $('#cover-box'),
  coverThumb: $('#cover-thumb'),
  coverRatio: $('#cover-ratio'),
  coverCaption: $('#cover-caption'),
  coverRemove: $('#cover-remove'),
  sheets: $('#sheets'),
  hint: $('#hint'),
  count: $('#count'),
  pages: $('#pages'),
  draftStatus: $('#draft-status'),
  styleDesc: $('#style-desc'),
  save: $('#save'),
  demo: $('#demo'),
  clear: $('#clear'),
  tabs: $('#tabs'),
  panelWrite: $('#panel-write'),
  panelSet: $('#panel-set'),
  themeSwitch: $('#theme-switch'),
  lightbox: $('#lightbox'),
  lbTitle: $('#lb-title'),
  lbInfo: $('#lb-info'),
  lbBody: $('#lb-body'),
  lbCopy: $('#lb-copy'),
  lbSave: $('#lb-save'),
  lbClose: $('#lb-close'),
  toast: $('#toast'),
  toastMsg: $('#toast-msg'),
  toastAction: $('#toast-action'),
};

const measurer = document.createElement('canvas').getContext('2d');
const graphemeSegmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter('zh-Hans', { granularity: 'grapheme' })
  : null;

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let currentCanvases = [];
let encodedResults = [];
let prevSheetCount = 0;
let lightboxIndex = -1;
let lightboxUrl = null;
let sizeJob = 0;

/* ── 确定性纸纹贴片（无闪烁、极轻量） ────────────────────────────── */

const grainCache = new Map();

function getGrainPattern(ctx, dark) {
  const key = dark ? 'dark' : 'light';
  let tile = grainCache.get(key);
  if (!tile) {
    const s = 160;
    tile = document.createElement('canvas');
    tile.width = s;
    tile.height = s;
    const tctx = tile.getContext('2d');
    const img = tctx.createImageData(s, s);
    const data = img.data;
    // 轻量 LCG 伪随机，保证每次重绘纸纹固定不抖动
    let seed = dark ? 9137 : 4219;
    for (let i = 0; i < data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const v = (seed >>> 24);
      const tone = dark ? (v > 128 ? 255 : 0) : (v > 140 ? 110 : 30);
      data[i] = tone;
      data[i + 1] = tone;
      data[i + 2] = tone;
      data[i + 3] = Math.round((v / 255) * 255);
    }
    tctx.putImageData(img, 0, 0);
    grainCache.set(key, tile);
  }
  return ctx.createPattern(tile, 'repeat');
}

/* ── 工具函数 ──────────────────────────────────────────────────────── */

function countChars(text) {
  const cleaned = text
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*]{3,}$/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\s+/g, '');
  if (!cleaned) return 0;
  if (graphemeSegmenter) {
    let n = 0;
    for (const _ of graphemeSegmenter.segment(cleaned)) n++;
    return n;
  }
  return Array.from(cleaned).length;
}

function runTransition(update) {
  if (typeof document.startViewTransition === 'function' && !reduceMotion()) {
    document.startViewTransition(update);
  } else {
    update();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const toBlob = (cv, type, q) => new Promise((r) => cv.toBlob(r, type, q));

/* ── 出版字体按需预热 ─────────────────────────────────────────────── */

function warmFonts(fontChoice) {
  if (!document.fonts?.load) return;
  const targets = [];
  if (fontChoice === 'song' || fontChoice === 'mix') {
    targets.push('400 41px "Noto Serif SC"', '600 64px "Noto Serif SC"');
  }
  if (fontChoice === 'kai') {
    targets.push('400 41px "LXGW WenKai Screen"');
  }
  if (!targets.length) return;
  Promise.all(targets.map((f) => document.fonts.load(f).catch(() => {}))).then(() => {
    render();
  });
}

if (document.fonts) {
  document.fonts.ready.then(() => render());
  document.fonts.addEventListener?.('loadingdone', () => render());
}

/* ── 原生 Popover API 提示条 ──────────────────────────────────────── */

let toastTimer = null;
let toastHandler = null;

function hideToast() {
  clearTimeout(toastTimer);
  toastHandler = null;
  if (typeof el.toast.hidePopover === 'function') {
    try { el.toast.hidePopover(); } catch {}
  } else {
    el.toast.hidden = true;
  }
}

function showToast(message, { actionLabel = '', onAction = null, duration = 2600 } = {}) {
  clearTimeout(toastTimer);
  el.toastMsg.textContent = message;

  if (actionLabel && onAction) {
    el.toastAction.textContent = actionLabel;
    el.toastAction.hidden = false;
    toastHandler = onAction;
  } else {
    el.toastAction.hidden = true;
    toastHandler = null;
  }

  if (typeof el.toast.showPopover === 'function') {
    try { el.toast.showPopover(); } catch {}
  } else {
    el.toast.hidden = false;
  }

  toastTimer = setTimeout(hideToast, duration);
}

el.toastAction.addEventListener('click', () => {
  const fn = toastHandler;
  hideToast();
  fn?.();
});

/* ── 界面明暗切换 ──────────────────────────────────────────────────── */

function applyTheme(theme) {
  const valid = theme === 'light' || theme === 'dark' ? theme : 'auto';
  if (valid === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', valid);

  el.themeSwitch.querySelectorAll('button').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.theme === valid));
  });

  try { localStorage.setItem(THEME_KEY, valid); } catch {}
}

el.themeSwitch.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-theme]');
  if (!btn) return;
  runTransition(() => applyTheme(btn.dataset.theme));
});

/* ── 题图载入（选择 / 拖拽 / 直接粘贴） ───────────────────────────── */

function loadCoverFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    showToast('请选一张图片文件');
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    if (cover.url) URL.revokeObjectURL(cover.url);
    cover.img = img;
    cover.url = url;
    el.coverThumb.src = url;
    el.coverDrop.hidden = true;
    el.coverBox.hidden = false;
    render();
    showToast('题图已加上');
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    showToast('这张图读不出来，换一张试试');
  };
  img.src = url;
}

function removeCover() {
  if (cover.url) URL.revokeObjectURL(cover.url);
  cover.img = null;
  cover.url = null;
  el.coverThumb.removeAttribute('src');
  el.coverInput.value = '';
  el.coverBox.hidden = true;
  el.coverDrop.hidden = false;
  render();
}

el.coverDrop.addEventListener('click', () => el.coverInput.click());
el.coverDrop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    el.coverInput.click();
  }
});
el.coverInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) loadCoverFile(file);
});
el.coverRemove.addEventListener('click', () => {
  removeCover();
  showToast('已移除题图');
});

for (const ev of ['dragenter', 'dragover']) {
  el.coverDrop.addEventListener(ev, (e) => {
    e.preventDefault();
    el.coverDrop.classList.add('is-over');
  });
}
for (const ev of ['dragleave', 'drop']) {
  el.coverDrop.addEventListener(ev, (e) => {
    e.preventDefault();
    el.coverDrop.classList.remove('is-over');
  });
}
el.coverDrop.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) loadCoverFile(file);
});

// 支持直接 ⌘V / Ctrl+V 粘贴截图作为题图
document.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        loadCoverFile(file);
        return;
      }
    }
  }
});

/* ── 微排版：分词、标点挤压、盘古之白、轻字距与均衡断行 ──────────── */

function parseRuns(text) {
  const runs = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index), bold: false });
    runs.push({ text: m[1], bold: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), bold: false });
  return runs;
}

function tokenizeStyled(text) {
  const out = [];
  const atomicRe = /——|……|[A-Za-z0-9]+(?:['’\-.][A-Za-z0-9]+)*/g;
  for (const run of parseRuns(text)) {
    let last = 0;
    let m;
    atomicRe.lastIndex = 0;
    while ((m = atomicRe.exec(run.text))) {
      for (const ch of run.text.slice(last, m.index)) {
        out.push({ text: ch, bold: run.bold });
      }
      out.push({ text: m[0], bold: run.bold });
      last = m.index + m[0].length;
    }
    for (const ch of run.text.slice(last)) {
      out.push({ text: ch, bold: run.bold });
    }
  }
  return out;
}

function pairGap(prevText, currText, size, track) {
  if (!prevText || !currText) return 0;

  // 连续全角标点挤压，消除中文标点相邻产生的白洞
  if (prevText.length === 1 && currText.length === 1) {
    if (CLOSE_PUNC.has(prevText) && CLOSE_PUNC.has(currText)) {
      return -Math.round(size * 0.36);
    }
    if (CLOSE_PUNC.has(prevText) && OPEN_PUNC.has(currText)) {
      return -Math.round(size * 0.30);
    }
    if (OPEN_PUNC.has(prevText) && OPEN_PUNC.has(currText)) {
      return -Math.round(size * 0.34);
    }
  }

  // 盘古之白：中西文与数字之间自动留出 0.16em 呼吸间隙
  const a = prevText[prevText.length - 1];
  const b = currText[0];
  if ((CJK_RE.test(a) && LATIN_RE.test(b)) || (LATIN_RE.test(a) && CJK_RE.test(b))) {
    return Math.round(size * 0.16);
  }

  // 正常字符间加极轻微字距，避免 41px 汉字黏在一起
  return track;
}

function setFont(ctx, weight, size, family) {
  ctx.font = `${weight} ${size}px ${family}`;
}

function wrap(text, maxW, indentW, size, family, {
  baseWeight = 400,
  boldWeight = 600,
  track = 0,
  availOverride = null,
} = {}) {
  const rawTokens = tokenizeStyled(text);
  const lines = [];
  let toks = [];
  let w = 0;
  let avail = maxW - indentW;
  let indent = indentW;

  const measureTok = (tok) => {
    setFont(measurer, tok.bold ? boldWeight : baseWeight, size, family);
    return measurer.measureText(tok.text).width;
  };

  const flush = () => {
    const finalAvail = availOverride != null ? availOverride - indent : avail;
    lines.push({ toks, w, indent, avail: finalAvail, last: false });
    toks = [];
    w = 0;
    indent = 0;
    avail = maxW;
  };

  for (const raw of rawTokens) {
    const tw = measureTok(raw);
    const prev = toks.length ? toks[toks.length - 1] : null;
    const preGap = prev ? pairGap(prev.text, raw.text, size, track) : 0;

    if (w + preGap + tw <= avail || toks.length === 0) {
      toks.push({ ...raw, w: tw, preGap });
      w += preGap + tw;
      continue;
    }

    // 标点悬挂：句读不落到下一行开头
    if (raw.text.length === 1 && NO_HEAD.has(raw.text)) {
      const pGap = prev ? Math.min(0, pairGap(prev.text, raw.text, size, 0)) : 0;
      toks.push({ ...raw, w: tw, preGap: pGap });
      w += pGap + tw;
      continue;
    }

    // 开引号、开括号不留在行尾
    let carry = null;
    const tail = toks[toks.length - 1];
    if (toks.length > 1 && tail.text.length === 1 && NO_TAIL.has(tail.text)) {
      carry = toks.pop();
      w -= carry.w + carry.preGap;
    }
    flush();

    if (carry) {
      toks.push({ ...carry, preGap: 0 });
      w += carry.w;
      const gapAfterCarry = pairGap(carry.text, raw.text, size, track);
      toks.push({ ...raw, w: tw, preGap: gapAfterCarry });
      w += gapAfterCarry + tw;
    } else {
      toks.push({ ...raw, w: tw, preGap: 0 });
      w += tw;
    }
  }

  if (toks.length) flush();
  if (lines.length) lines[lines.length - 1].last = true;
  return lines;
}

// 标题均衡断行（类似 CSS text-wrap: balance），避免第二行孤零零掉两个字
function wrapBalanced(text, maxW, size, family, opts) {
  const base = wrap(text, maxW, 0, size, family, opts);
  if (base.length <= 1) return base;

  const target = base.length;
  let lo = Math.round(maxW * 0.52);
  let hi = maxW;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (wrap(text, mid, 0, size, family, opts).length <= target) hi = mid;
    else lo = mid + 1;
  }
  return wrap(text, hi, 0, size, family, { ...opts, availOverride: maxW });
}

/* ── 版面度量、轻语法解析与分页 ────────────────────────────────────── */

function metrics() {
  const size = SIZES[state.size] || SIZES.m;
  const st = state.style;
  const air = AIR[state.air] || AIR.mid;
  const palette = PAPERS[state.paper] || PAPERS.white;

  let bodyFont = FONT_FAMILIES.hei;
  let titleFont = FONT_FAMILIES.hei;
  if (state.font === 'song') {
    bodyFont = FONT_FAMILIES.song;
    titleFont = FONT_FAMILIES.song;
  } else if (state.font === 'kai') {
    bodyFont = FONT_FAMILIES.kai;
    titleFont = FONT_FAMILIES.kai;
  } else if (state.font === 'mix') {
    bodyFont = FONT_FAMILIES.hei;
    titleFont = FONT_FAMILIES.song;
  }

  const frameInset = st === 'letter' ? 42 : 0;
  const extraPad = st === 'letter' ? 28 : 0;

  const padX = air.padX + extraPad;
  const padTop = air.padTop + (st === 'book' ? 30 : extraPad);
  const padBottom = air.padBottom + extraPad;
  const maxW = W - padX * 2;

  // 边注版：左窄栏放小标题/眉标，右主栏排正文
  const isMargin = st === 'margin';
  const railW = isMargin ? 190 : 0;
  const railGap = isMargin ? 38 : 0;
  const bodyX = isMargin ? padX + railW + railGap : padX;
  const bodyW = isMargin ? maxW - railW - railGap : maxW;

  const m = {
    st, size, bodyFont, titleFont, palette, frameInset,
    padX, padTop, padBottom, maxW,
    isMargin, railW, railGap, bodyX, bodyW,
    track: Math.max(1, Math.round(size * 0.032)),
    titleTrack: st === 'book' ? Math.round(size * 0.095) : Math.round(size * 0.042),
    lh: Math.round(size * air.lh),
    qSize: Math.round(size * 0.93),
    qLh: Math.round(size * 0.93 * Math.max(1.70, air.lh - 0.08)),
    qIndent: Math.round(size * 0.92),
    subSize: isMargin ? Math.round(size * 0.78) : Math.round(size * 1.16),
    subLh: isMargin ? Math.round(size * 0.78 * 1.52) : Math.round(size * 1.16 * 1.48),
    fSize: Math.round(size * 0.54),
    gap: Math.round(size * (state.indent ? air.para * 0.56 : air.para)),
    indentW: state.indent ? size * 2 : 0,
  };

  m.footH = m.fSize + 52;
  m.runHeadH = state.title.trim() ? m.fSize + 44 : 0;

  if (st === 'oversize') {
    m.tSize = Math.round(size * 2.12);
    m.tLh = Math.round(m.tSize * 1.28);
  } else if (st === 'book') {
    m.tSize = Math.round(size * 1.60);
    m.tLh = Math.round(m.tSize * 1.48);
  } else if (st === 'margin') {
    m.tSize = Math.round(size * 1.48);
    m.tLh = Math.round(m.tSize * 1.42);
  } else {
    m.tSize = Math.round(size * 1.52);
    m.tLh = Math.round(m.tSize * 1.44);
  }

  return m;
}

function calcCoverHeight(m) {
  if (!cover.img) return 0;
  const imgW = m.maxW;
  let imgH;
  if (state.coverRatio === '16:9') {
    imgH = Math.round(imgW * 9 / 16);
  } else if (state.coverRatio === 'auto') {
    const natRatio = cover.img.naturalHeight / Math.max(1, cover.img.naturalWidth);
    imgH = Math.round(imgW * Math.min(1.15, Math.max(0.42, natRatio)));
  } else {
    imgH = Math.round(imgW * 2 / 3);
  }
  const cap = state.coverCaption.trim();
  const capH = cap ? m.fSize + 22 : 0;
  return { imgW, imgH, cap, capH, totalH: imgH + capH + Math.round(m.size * 1.15) };
}

function buildBlocks(m) {
  const blocks = [];
  const title = state.title.trim();
  const kicker = state.kicker.trim();
  const sign = state.sign.trim();

  if (cover.img) {
    const cvMeta = calcCoverHeight(m);
    blocks.push({ kind: 'cover', ...cvMeta, h: cvMeta.totalH });
  }

  if (title) {
    const titleMaxW = m.isMargin ? m.bodyW : m.maxW;
    const lines = wrapBalanced(title, titleMaxW, m.tSize, m.titleFont, {
      baseWeight: 600,
      boldWeight: 700,
      track: m.titleTrack,
    });
    let above = 0;
    let below = Math.round(m.size * 1.5);

    if (m.st === 'redbar') {
      above = kicker ? m.fSize + Math.round(m.size * 1.05) : Math.round(m.size * 0.92);
      below = Math.round(m.size * 1.5);
    } else if (m.st === 'masthead') {
      above = (sign || kicker) ? m.fSize + 38 : 24;
      below = Math.round(m.size * 1.5);
    } else if (m.st === 'book') {
      above = kicker ? m.fSize + Math.round(m.size * 0.95) : Math.round(m.size * 0.45);
      below = sign ? Math.round(m.size * 2.5) : Math.round(m.size * 1.95);
    } else if (m.st === 'letter') {
      above = kicker ? m.fSize + Math.round(m.size * 0.72) : Math.round(m.size * 0.25);
      below = Math.round(m.size * 1.6);
    } else if (m.st === 'margin') {
      above = Math.round(m.size * 0.2);
      below = Math.round(m.size * 1.55);
    } else if (m.st === 'oversize') {
      above = kicker ? m.fSize + Math.round(m.size * 0.7) : 0;
      below = Math.round(m.size * 1.9);
    }

    blocks.push({
      kind: 'title',
      style: m.st,
      lines,
      above,
      below,
      h: above + lines.length * m.tLh + below,
    });
  }

  // 解析正文：支持 ## 小标题、> 引文、--- 分隔线、**加粗**
  // 出版惯例：标题 / 小标题 / 分隔线后的第一段顶格排，从第二段才首行缩进
  const rawLines = state.body.split('\n');
  let quoteBuf = [];
  let afterHeading = Boolean(title);

  const flushQuote = () => {
    if (!quoteBuf.length) return;
    const text = quoteBuf.join(' ');
    const lines = wrap(text, m.bodyW - m.qIndent - 12, 0, m.qSize, m.bodyFont, { track: m.track });
    blocks.push({ kind: 'quote', lines });
    quoteBuf = [];
    afterHeading = false;
  };

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      flushQuote();
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      const content = trimmed.replace(/^>\s?/, '').trim();
      if (content) quoteBuf.push(content);
      continue;
    }

    flushQuote();

    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push({ kind: 'hr', h: Math.round(m.lh * 1.35) });
      afterHeading = true;
      continue;
    }

    const headMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
    if (headMatch) {
      const subMaxW = m.isMargin ? m.railW : m.bodyW;
      const lines = wrap(headMatch[1].trim(), subMaxW, 0, m.subSize, m.titleFont, {
        baseWeight: 600,
        boldWeight: 700,
        track: m.isMargin ? 1 : Math.round(m.size * 0.03),
      });
      blocks.push({ kind: 'subhead', lines });
      afterHeading = true;
      continue;
    }

    const useIndent = afterHeading ? 0 : m.indentW;
    blocks.push({
      kind: 'para',
      lines: wrap(trimmed, m.bodyW, useIndent, m.size, m.bodyFont, { track: m.track }),
    });
    afterHeading = false;
  }

  flushQuote();
  return blocks;
}

function paginate(blocks, m, bottom) {
  const pages = [];
  let page = [];
  let pageIndex = 0;
  let y = m.padTop;
  let pendingSideNote = null;

  const startNextPage = () => {
    if (page.length) pages.push(page);
    page = [];
    pageIndex++;
    y = m.padTop + (pageIndex > 0 ? m.runHeadH : 0);
  };

  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi];

    if (b.kind === 'cover') {
      page.push({ ...b, y });
      y += b.h;
      continue;
    }

    if (b.kind === 'title') {
      if (bottom - y < b.h + m.lh && page.length && page.some((it) => it.kind !== 'cover')) {
        startNextPage();
      }
      page.push({ ...b, y });
      y += b.h;
      continue;
    }

    if (b.kind === 'hr') {
      if (pendingSideNote) {
        page.push({ kind: 'subhead', lines: pendingSideNote.lines, y, h: pendingSideNote.h, inRail: true });
        y += pendingSideNote.h + m.gap;
        pendingSideNote = null;
      }
      if (page.length) y += Math.round(m.gap * 0.5);
      if (bottom - y < b.h + m.lh && page.length) startNextPage();
      page.push({ kind: 'hr', y, h: b.h });
      y += b.h;
      continue;
    }

    if (b.kind === 'subhead') {
      const subH = b.lines.length * m.subLh + Math.round(m.size * 0.36);

      // 边注版：把小标题挂在下一段首行对应的左侧边栏里
      if (m.isMargin) {
        const next = blocks[bi + 1];
        if (next && (next.kind === 'para' || next.kind === 'quote')) {
          pendingSideNote = { lines: b.lines, h: subH };
          continue;
        }
      }

      const topSpace = page.length ? Math.round(m.lh * 0.72) : 0;
      if (bottom - (y + topSpace) < subH + m.lh * 1.4 && page.length) {
        startNextPage();
      } else {
        y += topSpace;
      }
      page.push({ kind: 'subhead', lines: b.lines, y, h: subH, inRail: m.isMargin });
      y += subH;
      continue;
    }

    if (b.kind === 'quote') {
      const topSpace = page.length ? Math.round(m.gap * (pendingSideNote ? 1.45 : 1.05)) : 0;
      const padV = Math.round(m.qSize * 0.32);
      const qH = b.lines.length * m.qLh + padV * 2;
      const needH = Math.max(Math.min(qH, m.qLh * 2 + padV), pendingSideNote ? pendingSideNote.h : 0);

      if (bottom - (y + topSpace) < needH && page.length) {
        startNextPage();
      } else {
        y += topSpace;
      }

      if (pendingSideNote) {
        page.push({ kind: 'subhead', lines: pendingSideNote.lines, y: y + padV, h: pendingSideNote.h, inRail: true });
        pendingSideNote = null;
      }

      if (bottom - y >= qH) {
        page.push({ kind: 'quote', lines: b.lines, y, h: qH, padV });
        y += qH + Math.round(m.gap * 0.45);
      } else {
        let seg = [];
        let segStartY = y;
        const commitSeg = () => {
          if (!seg.length) return;
          const sh = seg.length * m.qLh + padV * 2;
          page.push({ kind: 'quote', lines: seg, y: segStartY, h: sh, padV });
          y = segStartY + sh;
          seg = [];
        };
        for (const ln of b.lines) {
          const nextH = (seg.length + 1) * m.qLh + padV * 2;
          if (bottom - segStartY < nextH && (seg.length || page.length)) {
            commitSeg();
            startNextPage();
            segStartY = y;
          }
          seg.push(ln);
        }
        commitSeg();
        y += Math.round(m.gap * 0.45);
      }
      continue;
    }

    // 普通段落
    const extraBreak = pendingSideNote && page.length ? Math.round(m.lh * 0.55) : 0;
    if (page.length) y += m.gap + extraBreak;

    const n = b.lines.length;
    for (let i = 0; i < n; i++) {
      let need = ((i === 0 && n > 1) || i === n - 2) ? m.lh * 2 : m.lh;
      if (i === 0 && pendingSideNote) need = Math.max(need, pendingSideNote.h);
      if (bottom - y < need && page.length) startNextPage();

      if (i === 0 && pendingSideNote) {
        page.push({ kind: 'subhead', lines: pendingSideNote.lines, y, h: pendingSideNote.h, inRail: true });
        pendingSideNote = null;
      }

      page.push({ kind: 'line', line: b.lines[i], y });
      y += m.lh;
    }
  }

  if (pendingSideNote) {
    if (bottom - y < pendingSideNote.h && page.length) startNextPage();
    page.push({ kind: 'subhead', lines: pendingSideNote.lines, y, h: pendingSideNote.h, inRail: true });
  }

  if (page.length) pages.push(page);
  return pages;
}

function contentBottom(items, m) {
  let end = m.padTop;
  for (const it of items) {
    if (it.kind === 'title') end = Math.max(end, it.y + it.h - Math.round(m.size * 0.7));
    else if (it.kind === 'cover' || it.kind === 'quote' || it.kind === 'subhead' || it.kind === 'hr') {
      end = Math.max(end, it.y + it.h);
    } else {
      end = Math.max(end, it.y + m.lh);
    }
  }
  return end;
}

function layout() {
  const m = metrics();
  const blocks = buildBlocks(m);
  if (!blocks.length) return { pages: [], m };

  const chrome = m.footH + m.padBottom;
  const roomMax = Math.max(MIN_H, state.height) - chrome;
  const n = paginate(blocks, m, roomMax).length;

  let lo = m.padTop + m.lh;
  let hi = roomMax;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (paginate(blocks, m, mid).length <= n) hi = mid;
    else lo = mid + 1;
  }

  let sheets = paginate(blocks, m, hi);
  if (sheets.length > n) sheets = paginate(blocks, m, roomMax);

  const H = Math.max(MIN_H, hi + chrome);
  const pages = sheets.map((items) => ({ items, h: H }));

  const tail = pages[pages.length - 1];
  const markY = contentBottom(tail.items, m) + Math.round(m.size * 1.45);
  if (markY + Math.round(m.size * 0.7) + chrome <= H) {
    tail.items.push({ kind: 'mark', y: markY });
  }

  return { pages, m };
}

/* ── Canvas 精细绘制 ───────────────────────────────────────────────── */

function drawStyledLine(ctx, line, x0, y, size, family, {
  baseWeight = 400,
  boldWeight = 600,
  justify = true,
  align = 'left',
} = {}) {
  const gapW = line.avail - line.w;
  const canJustify = justify && !line.last && line.toks.length > 1 && gapW > 0.5 && gapW < line.avail * 0.22;
  const extra = canJustify ? gapW / (line.toks.length - 1) : 0;

  // 行首是开引号/书名号时做轻微视觉悬挂，保证左侧文字边缘笔直
  const firstTok = line.toks[0]?.text;
  const opticalShift = (align === 'left' && line.indent === 0 && firstTok?.length === 1 && OPEN_PUNC.has(firstTok))
    ? -Math.round(size * 0.22)
    : 0;

  let cx = x0 + line.indent + opticalShift;
  if (align === 'center') {
    cx = x0 + (line.avail - line.w) / 2;
  }

  for (let i = 0; i < line.toks.length; i++) {
    const tok = line.toks[i];
    if (i > 0) cx += tok.preGap;
    setFont(ctx, tok.bold ? boldWeight : baseWeight, size, family);
    ctx.fillText(tok.text, cx, y);
    cx += tok.w + (i < line.toks.length - 1 ? extra : 0);
  }
}

function drawCover(ctx, it, m) {
  const { palette } = m;
  const img = cover.img;
  if (!img) return;

  const dx = m.padX;
  const dy = it.y;
  const dw = it.imgW;
  const dh = it.imgH;

  // 居中裁切（object-fit: cover）
  const srcRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const dstRatio = dw / Math.max(1, dh);
  let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
  if (srcRatio > dstRatio) {
    sw = img.naturalHeight * dstRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / dstRatio;
    sy = (img.naturalHeight - sh) / 2;
  }

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  // 极细 1px 内边线，避免浅色边缘照片融进白纸里
  ctx.strokeStyle = palette.dark ? 'rgba(255,255,255,0.12)' : 'rgba(20,18,14,0.09)';
  ctx.lineWidth = 1;
  ctx.strokeRect(dx + 0.5, dy + 0.5, dw - 1, dh - 1);
  ctx.restore();

  if (it.cap) {
    setFont(ctx, 400, Math.round(m.fSize * 0.94), FONT_FAMILIES.hei);
    ctx.fillStyle = palette.sub;
    const capY = dy + dh + m.fSize + 10;
    if (m.st === 'book') {
      const cw = ctx.measureText(it.cap).width;
      ctx.fillText(it.cap, (W - cw) / 2, capY);
    } else {
      ctx.fillText(it.cap, dx, capY);
    }
  }
}

function drawTitle(ctx, it, m) {
  const { palette } = m;
  const sign = state.sign.trim();
  const kicker = state.kicker.trim();
  const top = it.y + it.above;

  if (it.style === 'redbar') {
    ctx.fillStyle = palette.accent;
    ctx.fillRect(m.padX, it.y + 2, Math.round(m.size * 2.0), 4);
    if (kicker) {
      setFont(ctx, 400, m.fSize, FONT_FAMILIES.hei);
      ctx.fillStyle = palette.sub;
      ctx.fillText(kicker, m.padX, it.y + m.fSize + 24);
    }
  }

  if (it.style === 'masthead') {
    setFont(ctx, 400, m.fSize, FONT_FAMILIES.hei);
    ctx.fillStyle = palette.sub;
    if (kicker) ctx.fillText(kicker, m.padX, top - 24);
    if (sign) {
      const w = ctx.measureText(sign).width;
      ctx.fillText(sign, m.padX + m.maxW - w, top - 24);
    }
    ctx.fillStyle = palette.rule;
    ctx.fillRect(m.padX, top - 11, m.maxW, 2.5);
    ctx.fillStyle = palette.hair;
    ctx.fillRect(m.padX, top - 3.5, m.maxW, 1);
  }

  if (it.style === 'book' && kicker) {
    setFont(ctx, 400, m.fSize, m.titleFont);
    ctx.fillStyle = palette.sub;
    const kw = ctx.measureText(kicker).width;
    ctx.fillText(kicker, (W - kw) / 2, it.y + m.fSize + 4);
  }

  if ((it.style === 'letter' || it.style === 'oversize') && kicker) {
    setFont(ctx, 400, m.fSize, FONT_FAMILIES.hei);
    ctx.fillStyle = palette.sub;
    ctx.fillText(kicker, m.padX, it.y + m.fSize + 2);
  }

  if (it.style === 'margin' && kicker) {
    setFont(ctx, 400, m.fSize, FONT_FAMILIES.hei);
    ctx.fillStyle = palette.sub;
    const kLines = wrap(kicker, m.railW, 0, m.fSize, FONT_FAMILIES.hei);
    kLines.forEach((ln, i) => {
      drawStyledLine(ctx, ln, m.padX, top + Math.round(m.tLh * 0.56) + i * Math.round(m.fSize * 1.5), m.fSize, FONT_FAMILIES.hei, {
        justify: false,
      });
    });
  }

  // 绘制标题文字
  ctx.fillStyle = palette.ink;
  const isCentered = it.style === 'book';
  const titleX = it.style === 'margin' ? m.bodyX : m.padX;
  it.lines.forEach((ln, i) => {
    drawStyledLine(ctx, ln, titleX, top + m.tLh * (i + 0.8), m.tSize, m.titleFont, {
      baseWeight: 600,
      boldWeight: 700,
      justify: false,
      align: isCentered ? 'center' : 'left',
    });
  });

  const titleBottomY = top + it.lines.length * m.tLh;

  if (it.style === 'book') {
    if (sign) {
      setFont(ctx, 400, m.fSize, m.titleFont);
      ctx.fillStyle = palette.sub;
      const sw = ctx.measureText(sign).width;
      const sy = titleBottomY + Math.round(m.size * 0.92);
      const cx = W / 2;
      ctx.fillText(sign, cx - sw / 2, sy);
      const ruleW = 28;
      const ruleY = sy - Math.round(m.fSize * 0.34);
      ctx.fillStyle = palette.hair;
      ctx.fillRect(cx - sw / 2 - 18 - ruleW, ruleY, ruleW, 1);
      ctx.fillRect(cx + sw / 2 + 18, ruleY, ruleW, 1);
    } else {
      ctx.fillStyle = palette.hair;
      ctx.fillRect(W / 2 - 36, titleBottomY + Math.round(m.size * 0.85), 72, 1.5);
    }
  }

  if (it.style === 'letter') {
    ctx.fillStyle = palette.hair;
    ctx.fillRect(m.padX, titleBottomY + Math.round(m.size * 0.62), m.maxW, 1);
  }

  if (it.style === 'margin') {
    ctx.fillStyle = palette.rule;
    ctx.fillRect(m.padX, titleBottomY + Math.round(m.size * 0.68), m.maxW, 1.5);
  }

  if (it.style === 'oversize') {
    ctx.fillStyle = palette.rule;
    ctx.fillRect(m.padX, titleBottomY + Math.round(m.size * 0.72), m.maxW, 1.5);
  }
}

function drawRunningHeader(ctx, m) {
  const title = state.title.trim();
  if (!title) return;

  const { palette } = m;
  const hy = m.padTop + Math.round(m.fSize * 0.3);
  const shortTitle = title.length > 22 ? `${title.slice(0, 22)}…` : title;

  setFont(ctx, 400, Math.round(m.fSize * 0.92), m.titleFont);
  ctx.fillStyle = palette.sub;

  if (m.st === 'book') {
    const tw = ctx.measureText(shortTitle).width;
    ctx.fillText(shortTitle, (W - tw) / 2, hy);
  } else {
    ctx.fillText(shortTitle, m.padX, hy);
  }

  ctx.fillStyle = palette.hair;
  ctx.fillRect(m.padX, hy + 16, m.maxW, 1);
}

function drawFooter(ctx, pg, idx, total, m) {
  const { palette } = m;
  const sign = state.sign.trim();
  const footRuleY = pg.h - m.padBottom - Math.round(m.fSize * 0.95);
  const fy = pg.h - m.padBottom + Math.round(m.fSize * 0.45);

  if (m.st !== 'book' && (sign || total > 1)) {
    ctx.fillStyle = palette.hair;
    ctx.fillRect(m.padX, footRuleY, m.maxW, 1);
  }

  setFont(ctx, 400, m.fSize, m.st === 'book' ? m.titleFont : FONT_FAMILIES.hei);
  ctx.fillStyle = palette.sub;

  if (m.st === 'book') {
    if (total > 1) {
      const label = `—  ${String(idx + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}  —`;
      const lw = ctx.measureText(label).width;
      ctx.fillText(label, (W - lw) / 2, fy);
    }
    return;
  }

  if (sign && m.st !== 'masthead') {
    let sx = m.isMargin ? m.bodyX : m.padX;
    if (m.st === 'letter') {
      const seal = Math.round(m.fSize * 0.46);
      ctx.fillStyle = palette.accent;
      ctx.fillRect(sx, fy - seal - Math.round(m.fSize * 0.14), seal, seal);
      sx += seal + 12;
      ctx.fillStyle = palette.sub;
    }
    ctx.fillText(sign, sx, fy);
  }

  if (total > 1) {
    const label = m.st === 'oversize' || m.st === 'margin'
      ? `${String(idx + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`
      : `${idx + 1} / ${total}`;
    ctx.fillText(label, W - m.padX - ctx.measureText(label).width, fy);
  }
}

function drawColophon(ctx, y, m) {
  const { palette } = m;
  const cx = m.isMargin ? m.bodyX + 12 : W / 2;

  if (m.st === 'book') {
    ctx.fillStyle = palette.hair;
    ctx.fillRect(cx - 56, y - 0.5, 36, 1);
    ctx.fillRect(cx + 20, y - 0.5, 36, 1);
    ctx.save();
    ctx.translate(cx, y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = palette.sub;
    const d = Math.round(m.size * 0.14);
    ctx.fillRect(-d, -d, d * 2, d * 2);
    ctx.restore();
    return;
  }

  if (m.st === 'letter' || m.st === 'margin') {
    ctx.fillStyle = palette.accent;
    const s = Math.round(m.size * 0.22);
    ctx.fillRect(cx - s / 2, y - s / 2, s, s);
    return;
  }

  ctx.save();
  ctx.translate(cx, y);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = palette.hair;
  const d = Math.round(m.size * 0.18);
  ctx.fillRect(-d, -d, d * 2, d * 2);
  ctx.restore();
}

function render() {
  const { pages, m } = layout();
  const total = pages.length;
  const { palette } = m;
  const out = [];

  pages.forEach((pg, idx) => {
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = pg.h;
    const ctx = cv.getContext('2d');
    ctx.textBaseline = 'alphabetic';

    // 纸面底色 + 极细纸张颗粒
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, W, pg.h);
    if (palette.grain > 0) {
      ctx.save();
      ctx.globalAlpha = palette.grain;
      ctx.fillStyle = getGrainPattern(ctx, Boolean(palette.dark));
      ctx.fillRect(0, 0, W, pg.h);
      ctx.restore();
    }

    // 信笺版细线外框
    if (m.st === 'letter') {
      const ins = m.frameInset;
      ctx.strokeStyle = palette.hair;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(ins + 0.5, ins + 0.5, W - ins * 2 - 1, pg.h - ins * 2 - 1);
    }

    // 续页眉题（第 2 张起）
    if (idx > 0 && m.runHeadH > 0) {
      drawRunningHeader(ctx, m);
    }

    for (const it of pg.items) {
      if (it.kind === 'cover') {
        drawCover(ctx, it, m);
      } else if (it.kind === 'title') {
        drawTitle(ctx, it, m);
      } else if (it.kind === 'subhead') {
        if (it.inRail) {
          // 边注版：小标题基线与右侧正文首行齐平，短红线利落落在字顶上方
          const baseY = it.y + Math.round(m.lh * 0.76);
          ctx.fillStyle = palette.accent;
          ctx.fillRect(m.padX, baseY - m.subSize - 12, 22, 2.5);
          ctx.fillStyle = palette.ink;
          it.lines.forEach((ln, i) => {
            drawStyledLine(ctx, ln, m.padX, baseY + i * m.subLh, m.subSize, m.titleFont, {
              baseWeight: state.font === 'kai' ? 400 : 600,
              boldWeight: 700,
              justify: false,
            });
          });
        } else {
          ctx.fillStyle = palette.ink;
          it.lines.forEach((ln, i) => {
            drawStyledLine(ctx, ln, m.bodyX, it.y + m.subLh * (i + 0.78), m.subSize, m.titleFont, {
              baseWeight: 600,
              boldWeight: 700,
              justify: false,
              align: m.st === 'book' ? 'center' : 'left',
            });
          });
        }
      } else if (it.kind === 'quote') {
        ctx.fillStyle = (m.st === 'redbar' || m.st === 'letter' || m.st === 'margin') ? palette.accent : palette.hair;
        ctx.fillRect(m.bodyX + 2, it.y + it.padV * 0.4, 3, it.h - it.padV * 0.8);
        ctx.fillStyle = palette.quote;
        it.lines.forEach((ln, i) => {
          drawStyledLine(ctx, ln, m.bodyX + m.qIndent, it.y + it.padV + m.qLh * (i + 0.76), m.qSize, m.bodyFont);
        });
      } else if (it.kind === 'hr') {
        const cy = it.y + Math.round(it.h * 0.52);
        const cx = m.isMargin ? m.bodyX + m.bodyW / 2 : W / 2;
        ctx.fillStyle = palette.sub;
        for (const dx of [-24, 0, 24]) {
          ctx.beginPath();
          ctx.arc(cx + dx, cy, 2.6, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (it.kind === 'mark') {
        drawColophon(ctx, it.y, m);
      } else {
        ctx.fillStyle = palette.ink;
        drawStyledLine(ctx, it.line, m.bodyX, it.y + m.lh * 0.76, m.size, m.bodyFont);
      }
    }

    drawFooter(ctx, pg, idx, total, m);
    out.push(cv);
  });

  currentCanvases = out;
  encodedResults = new Array(out.length).fill(null);
  paint(out);
  return out;
}

/* ── 预览渲染与体积检测 ────────────────────────────────────────────── */

function updateActionLabels(n) {
  el.save.disabled = n === 0;
  el.save.textContent = n > 1 ? `下载全部（${n} 张）` : '下载';
  const hasContent = Boolean(state.title.trim() || state.body.trim() || cover.img);
  el.clear.hidden = !hasContent;
}

function paint(canvases) {
  const wasEmpty = prevSheetCount === 0;
  const oldCount = prevSheetCount;
  prevSheetCount = canvases.length;

  el.sheets.replaceChildren();

  canvases.forEach((cv, i) => {
    const idxLabel = String(i + 1).padStart(2, '0');

    const fig = document.createElement('figure');
    fig.className = 'sheet';
    if (wasEmpty || i >= oldCount) {
      fig.classList.add('is-entering');
      fig.style.animationDelay = `${Math.min(i * 40, 140)}ms`;
    }

    const bar = document.createElement('figcaption');
    bar.className = 'sheet-bar';

    const tag = document.createElement('div');
    tag.className = 'tag';

    const num = document.createElement('b');
    num.textContent = idxLabel;

    const pill = document.createElement('span');
    pill.className = 'size-pill';
    pill.textContent = '算体积中…';

    tag.append(num, pill);

    const acts = document.createElement('div');
    acts.className = 'sheet-acts';

    const btnZoom = document.createElement('button');
    btnZoom.type = 'button';
    btnZoom.className = 'sheet-act';
    btnZoom.textContent = '放大';
    btnZoom.setAttribute('aria-label', `放大第 ${i + 1} 张`);
    btnZoom.addEventListener('click', () => openLightbox(i));

    const btnCopy = document.createElement('button');
    btnCopy.type = 'button';
    btnCopy.className = 'sheet-act';
    btnCopy.textContent = '复制';
    btnCopy.setAttribute('aria-label', `复制第 ${i + 1} 张`);
    btnCopy.addEventListener('click', () => copySheet(i));

    const btnSave = document.createElement('button');
    btnSave.type = 'button';
    btnSave.className = 'sheet-act';
    btnSave.textContent = '保存';
    btnSave.setAttribute('aria-label', `保存第 ${i + 1} 张`);
    btnSave.addEventListener('click', () => downloadSingle(i));

    acts.append(btnZoom, btnCopy, btnSave);
    bar.append(tag, acts);

    const frame = document.createElement('button');
    frame.type = 'button';
    frame.className = 'sheet-frame';
    frame.setAttribute('aria-label', `查看第 ${i + 1} 张大图`);
    frame.addEventListener('click', () => openLightbox(i));
    frame.append(cv);

    fig.append(bar, frame);
    el.sheets.append(fig);
  });

  const n = canvases.length;
  el.count.textContent = `${countChars(state.body)} 字`;
  el.pages.textContent = `${n} 张`;
  el.hint.hidden = n > 0;
  updateActionLabels(n);

  const job = ++sizeJob;
  if (!n) return;

  setTimeout(async () => {
    for (let i = 0; i < canvases.length; i++) {
      const res = await encode(canvases[i]);
      if (job !== sizeJob) return;
      encodedResults[i] = res;

      const sheetEl = el.sheets.children[i];
      if (!sheetEl) return;
      const tag = sheetEl.querySelector('.tag');
      const pill = tag?.querySelector('.size-pill');
      if (!pill) return;

      const kb = Math.round(res.blob.size / 1024);
      pill.textContent = `${kb} KB · ${res.ext.toUpperCase()} · ${canvases[i].width}×${canvases[i].height}`;

      if (res.blob.size > SAFE_BYTES && !tag.querySelector('.warn-note')) {
        const warn = document.createElement('span');
        warn.className = 'warn-note';
        warn.textContent = '超 500 KB，调短长度会更清晰';
        tag.append(warn);
      }
    }
  }, 320);
}

/* ── 编码、单张复制与导出 ─────────────────────────────────────────── */

async function encode(cv) {
  const png = await toBlob(cv, 'image/png');
  if (png.size <= SAFE_BYTES) return { blob: png, ext: 'png' };
  for (const q of [0.94, 0.88, 0.82, 0.74, 0.68]) {
    const jpg = await toBlob(cv, 'image/jpeg', q);
    if (jpg.size <= SAFE_BYTES) return { blob: jpg, ext: 'jpg' };
  }
  const jpg = await toBlob(cv, 'image/jpeg', 0.68);
  return jpg.size < png.size ? { blob: jpg, ext: 'jpg' } : { blob: png, ext: 'png' };
}

async function getEncoded(index) {
  if (encodedResults[index]) return encodedResults[index];
  const cv = currentCanvases[index];
  if (!cv) return null;
  const res = await encode(cv);
  encodedResults[index] = res;
  return res;
}

function fileBaseName() {
  return (state.title.trim() || '长图').replace(/[\\/:*?"<>|]/g, '').slice(0, 24);
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function downloadSingle(index) {
  const res = await getEncoded(index);
  if (!res) return;
  const base = fileBaseName();
  const name = currentCanvases.length > 1
    ? `${base}-${String(index + 1).padStart(2, '0')}.${res.ext}`
    : `${base}.${res.ext}`;
  triggerDownload(res.blob, name);
  showToast('已保存');
}

async function copySheet(index) {
  const cv = currentCanvases[index];
  if (!cv) return;
  if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
    showToast('这个浏览器不支持直接复制，点保存吧');
    return;
  }
  try {
    const png = await toBlob(cv, 'image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    showToast('已复制，可以直接粘贴');
  } catch {
    showToast('没复制上，直接点保存吧');
  }
}

async function downloadAll() {
  if (!currentCanvases.length) return;
  const total = currentCanvases.length;
  const base = fileBaseName();

  el.save.disabled = true;
  try {
    for (let i = 0; i < total; i++) {
      el.save.textContent = total > 1 ? `下载中（${i + 1}/${total}）…` : '下载中…';
      const res = await getEncoded(i);
      if (!res) continue;
      const name = total > 1
        ? `${base}-${String(i + 1).padStart(2, '0')}.${res.ext}`
        : `${base}.${res.ext}`;
      triggerDownload(res.blob, name);
      if (i < total - 1) await sleep(260);
    }
    showToast(total > 1 ? `已下载 ${total} 张` : '已下载');
  } finally {
    updateActionLabels(currentCanvases.length);
  }
}

/* ── 原生 <dialog> 大图预览 ────────────────────────────────────────── */

async function openLightbox(index) {
  const cv = currentCanvases[index];
  if (!cv) return;

  lightboxIndex = index;
  el.lbTitle.textContent = currentCanvases.length > 1
    ? `${String(index + 1).padStart(2, '0')} / ${String(currentCanvases.length).padStart(2, '0')}`
    : '01';
  el.lbInfo.textContent = `${cv.width} × ${cv.height}`;

  const res = await getEncoded(index);
  if (res) {
    const kb = Math.round(res.blob.size / 1024);
    el.lbInfo.textContent = `${kb} KB · ${res.ext.toUpperCase()} · ${cv.width}×${cv.height}`;
  }

  if (lightboxUrl) URL.revokeObjectURL(lightboxUrl);
  const blob = res?.blob || await toBlob(cv, 'image/png');
  lightboxUrl = URL.createObjectURL(blob);

  const img = document.createElement('img');
  img.src = lightboxUrl;
  img.alt = `第 ${index + 1} 张预览`;
  el.lbBody.replaceChildren(img);

  if (!el.lightbox.open) el.lightbox.showModal();
}

el.lbClose.addEventListener('click', () => el.lightbox.close());
el.lbCopy.addEventListener('click', () => { if (lightboxIndex >= 0) copySheet(lightboxIndex); });
el.lbSave.addEventListener('click', () => { if (lightboxIndex >= 0) downloadSingle(lightboxIndex); });

el.lightbox.addEventListener('click', (e) => {
  if (e.target === el.lightbox) el.lightbox.close();
});

el.lightbox.addEventListener('close', () => {
  lightboxIndex = -1;
  if (lightboxUrl) {
    URL.revokeObjectURL(lightboxUrl);
    lightboxUrl = null;
  }
  el.lbBody.replaceChildren();
});

/* ── 状态持久化与交互绑定 ─────────────────────────────────────────── */

let timer = null;

function store() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    el.draftStatus.textContent = '已存本机';
  } catch {
    el.draftStatus.textContent = '存不下了';
  }
}

function schedule() {
  el.draftStatus.textContent = '保存中';
  clearTimeout(timer);
  timer = setTimeout(() => {
    render();
    store();
  }, 150);
}

const OPTION_KEYS = [
  ['#style', 'style', String],
  ['#paper', 'paper', String],
  ['#font', 'font', String],
  ['#size', 'size', String],
  ['#air', 'air', String],
  ['#height', 'height', Number],
  ['#indent', 'indent', Number],
  ['#cover-ratio', 'coverRatio', String],
];

function syncStyleDesc() {
  el.styleDesc.textContent = STYLE_DESCS[state.style] || STYLE_DESCS.redbar;
}

function restore() {
  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    applyTheme(savedTheme || 'auto');
  } catch {
    applyTheme('auto');
  }

  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    Object.assign(state, saved);
  } catch {}

  el.title.value = state.title;
  el.body.value = state.body;
  el.kicker.value = state.kicker || '';
  el.sign.value = state.sign;
  el.coverCaption.value = state.coverCaption || '';

  for (const [sel, key, cast] of OPTION_KEYS) {
    const group = $(sel);
    if (!group) continue;
    const btns = [...group.querySelectorAll('button')];
    const fallback = btns.find((b) => b.getAttribute('aria-pressed') === 'true') || btns[0];
    const hit = btns.find((b) => b.dataset.v === String(state[key])) || fallback;
    state[key] = cast(hit.dataset.v);
    btns.forEach((b) => b.setAttribute('aria-pressed', String(b === hit)));
  }

  syncStyleDesc();
  warmFonts(state.font);
}

for (const [sel, key, cast] of OPTION_KEYS) {
  const group = $(sel);
  if (!group) continue;
  group.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    state[key] = cast(btn.dataset.v);
    group.querySelectorAll('button').forEach((x) => {
      x.setAttribute('aria-pressed', String(x === btn));
    });
    if (key === 'style') syncStyleDesc();
    if (key === 'font') warmFonts(state.font);
    schedule();
  });
}

el.title.addEventListener('input', (e) => { state.title = e.target.value; schedule(); });
el.body.addEventListener('input', (e) => { state.body = e.target.value; schedule(); });
el.kicker.addEventListener('input', (e) => { state.kicker = e.target.value; schedule(); });
el.sign.addEventListener('input', (e) => { state.sign = e.target.value; schedule(); });
el.coverCaption.addEventListener('input', (e) => { state.coverCaption = e.target.value; schedule(); });
el.save.addEventListener('click', downloadAll);

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (!el.save.disabled) downloadAll();
  }
});

/* ── ARIA Tabs 切换与键盘支持 ──────────────────────────────────────── */

function activateTab(tabName) {
  const tabs = [...el.tabs.querySelectorAll('[role="tab"]')];
  tabs.forEach((t) => {
    const active = t.dataset.tab === tabName;
    t.setAttribute('aria-selected', String(active));
    t.tabIndex = active ? 0 : -1;
  });
  el.panelWrite.hidden = tabName !== 'write';
  el.panelSet.hidden = tabName !== 'set';
}

el.tabs.addEventListener('click', (e) => {
  const btn = e.target.closest('[role="tab"]');
  if (!btn) return;
  activateTab(btn.dataset.tab);
});

el.tabs.addEventListener('keydown', (e) => {
  const tabs = [...el.tabs.querySelectorAll('[role="tab"]')];
  const idx = tabs.indexOf(document.activeElement);
  if (idx < 0) return;
  let next = idx;
  if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
  else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = tabs.length - 1;
  else return;

  e.preventDefault();
  tabs[next].focus();
  activateTab(tabs[next].dataset.tab);
});

/* ── 示例填入 & 可撤销清空 ─────────────────────────────────────────── */

const DEMO_TITLE = '生存，还是毁灭';
const DEMO_KICKER = 'No. 01 · 剧场手记';
const DEMO_SIGN = '《哈姆雷特》第三幕第一场';
const DEMO_BODY = [
  '> 生存，还是毁灭，问题就在这里。默默忍受命运的暴击，还是挺身而出，与无边的苦难对抗，把它们一举扫平——哪一样更高贵？',
  '## 独白',
  '死了；睡着了；就完了。要是睡一觉就能了结心头的创痛，了结这血肉之躯注定要承受的千百种煎熬，那正是求之不得的收场。',
  '死了；睡着了。睡着了也许还会做梦——难就难在这里。我们卸下这身皮囊之后，那一场长眠里会来些什么梦，不能不叫人踌躇。就是这一点顾虑，让苦难活得那样长久。',
  '否则谁愿意忍受人世的鞭挞与讥讽，压迫者的横暴，傲慢者的白眼，被轻慢的爱情的惨痛，法律的迁延，官吏的骄纵，还有小人一次次加在善良身上的欺凌？',
  '只消一把小刀，就可以把自己了结干净。谁愿意扛着这样的重担，在疲惫的生命里流汗呻吟——若不是怕死后还有些什么，怕那个**从没有一个旅人回来过的国土**。',
  '---',
  '## 致奥菲莉娅',
  '——且慢。美丽的奥菲莉娅！仙女，在你的祷告里，别忘了替我忏悔。',
  '你要是既贞洁又美丽，那么你的贞洁最好不要跟你的美丽来往。美貌能把贞洁变成淫荡，贞洁却未必能把美貌感化成清白。从前这是件难事，现在世道给它做了证。',
  '我从前爱过你。你不该信我的——我们这种人，纵然接上了德行的枝，也改不掉老根上的酸味。我并没有爱过你。',
].join('\n\n');

el.demo.addEventListener('click', () => {
  const prev = { title: state.title, body: state.body, kicker: state.kicker, sign: state.sign };
  const hadDraft = Boolean(prev.title.trim() || prev.body.trim());

  state.title = DEMO_TITLE;
  state.body = DEMO_BODY;
  if (!state.kicker.trim()) state.kicker = DEMO_KICKER;
  if (!state.sign.trim()) state.sign = DEMO_SIGN;
  el.title.value = state.title;
  el.body.value = state.body;
  el.kicker.value = state.kicker;
  el.sign.value = state.sign;
  activateTab('write');
  render();
  store();

  showToast('已填入示例', hadDraft ? {
    actionLabel: '恢复原稿',
    duration: 4500,
    onAction: () => {
      state.title = prev.title;
      state.body = prev.body;
      state.kicker = prev.kicker;
      state.sign = prev.sign;
      el.title.value = state.title;
      el.body.value = state.body;
      el.kicker.value = state.kicker;
      el.sign.value = state.sign;
      render();
      store();
      showToast('已恢复');
    },
  } : {});
});

el.clear.addEventListener('click', () => {
  const prev = { title: state.title, body: state.body, kicker: state.kicker, sign: state.sign };
  state.title = '';
  state.body = '';
  el.title.value = '';
  el.body.value = '';
  if (cover.img) removeCover();
  render();
  store();

  showToast('已清空', {
    actionLabel: '撤销',
    duration: 4500,
    onAction: () => {
      state.title = prev.title;
      state.body = prev.body;
      state.kicker = prev.kicker;
      state.sign = prev.sign;
      el.title.value = state.title;
      el.body.value = state.body;
      el.kicker.value = state.kicker;
      el.sign.value = state.sign;
      render();
      store();
      showToast('已恢复');
    },
  });
});

restore();
render();
})();
