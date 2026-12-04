// 픽셀 보정 — ctx.filter 미사용(사파리 호환)

// ─── LUT 빌더 (old/src/core/adjustments.js에서 직접 이식) ────────────────

const _LUT_CACHE_MAX = 64;
const _levelsLutCache = new Map();
const _curvesLutCache = new Map();

function _evict(cache) {
  if (cache.size >= _LUT_CACHE_MAX) cache.delete(cache.keys().next().value);
}

// [[inVal, outVal], ...] 배열로 256-entry Uint8Array LUT 생성
export function buildLut(points) {
  const lut = new Uint8Array(256);
  if (!points || points.length === 0) {
    for (let i = 0; i < 256; i++) lut[i] = i;
    return lut;
  }
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < 256; i++) {
    if (i <= sorted[0][0]) { lut[i] = sorted[0][1]; continue; }
    if (i >= sorted[sorted.length - 1][0]) { lut[i] = sorted[sorted.length - 1][1]; continue; }
    let lo = sorted[0], hi = sorted[sorted.length - 1];
    for (let j = 0; j < sorted.length - 1; j++) {
      if (sorted[j][0] <= i && sorted[j + 1][0] >= i) { lo = sorted[j]; hi = sorted[j + 1]; break; }
    }
    const t = (i - lo[0]) / (hi[0] - lo[0]);
    lut[i] = Math.round(lo[1] + t * (hi[1] - lo[1]));
  }
  return lut;
}

// 레벨 보정 — inBlack/inWhite/gamma/outBlack/outWhite
export function applyLevels(data, levels) {
  const { inBlack=0, inWhite=255, gamma=1.0, outBlack=0, outWhite=255 } = levels;
  const key = `${inBlack}:${inWhite}:${gamma}:${outBlack}:${outWhite}`;
  let lut = _levelsLutCache.get(key);
  if (!lut) {
    lut = new Uint8Array(256);
    const inRange  = Math.max(1, inWhite - inBlack);
    const outRange = outWhite - outBlack;
    const gInv     = gamma > 0 ? 1 / gamma : 1;
    for (let i = 0; i < 256; i++) {
      let v = (i - inBlack) / inRange;
      v = Math.max(0, Math.min(1, v));
      v = Math.pow(v, gInv);
      lut[i] = Math.round(outBlack + v * outRange);
    }
    _evict(_levelsLutCache);
    _levelsLutCache.set(key, lut);
  }
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    data[i]     = lut[data[i]];
    data[i + 1] = lut[data[i + 1]];
    data[i + 2] = lut[data[i + 2]];
  }
}

// HSL 보정 — hueShift(-180~180), saturation(-100~200), lightness(-100~100)
// R39: 계산식·순서는 그대로 두고(결과 바이트 동일), 픽셀마다 배열을 만들지 않게 펼쳤다. 같은 색은 작은 기억표로 다시 쓴다.
export function applyHSL(data, hsl) {
  const { hueShift=0, saturation=0, lightness=0 } = hsl;
  const hShift = hueShift / 360;
  const sFact  = 1 + saturation / 100;
  const lShift = lightness  / 100;
  const memo = _memo(`hsl:${hShift}:${sFact}:${lShift}`);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const R = data[i], G = data[i + 1], B = data[i + 2];
    const key = (R << 16) | (G << 8) | B;
    const slot = Math.imul(key, 0x9E3779B1) >>> _MEMO_SHIFT;
    if (memo.keys[slot] === key) { const v = memo.vals[slot]; data[i] = v >>> 16; data[i + 1] = (v >>> 8) & 255; data[i + 2] = v & 255; continue; }
    const r = R / 255, g = G / 255, b = B / 255;
    // _rgbToHsl 펼침
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h, s;
    if (max === min) { h = 0; s = 0; }
    else {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if      (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else                h = (r - g) / d + 4;
      h = h / 6;
    }
    const nh = ((h + hShift) % 1 + 1) % 1;
    const ns = Math.max(0, Math.min(1, s * sFact));
    const nl = Math.max(0, Math.min(1, l + lShift));
    // _hslToRgb 펼침
    let or, og, ob;
    if (ns === 0) { or = og = ob = nl; }
    else {
      const q = nl < 0.5 ? nl * (1 + ns) : nl + ns - nl * ns;
      const p = 2 * nl - q;
      or = _hue2rgb(p, q, nh + 1 / 3); og = _hue2rgb(p, q, nh); ob = _hue2rgb(p, q, nh - 1 / 3);
    }
    const o0 = Math.round(or * 255), o1 = Math.round(og * 255), o2 = Math.round(ob * 255);
    // Uint8ClampedArray 에 넣을 때와 같은 값으로 자른다(기억표에 넣는 값 = 실제 쓰인 값)
    const c0 = o0 < 0 ? 0 : o0 > 255 ? 255 : o0, c1 = o1 < 0 ? 0 : o1 > 255 ? 255 : o1, c2 = o2 < 0 ? 0 : o2 > 255 ? 255 : o2;
    data[i] = c0; data[i + 1] = c1; data[i + 2] = c2;
    memo.keys[slot] = key; memo.vals[slot] = (c0 << 16) | (c1 << 8) | c2;
  }
}

// 커브 보정 — curves.rgb/r/g/b 각각 [[in,out]] 배열
export function applyCurves(data, curves) {
  const key = JSON.stringify([curves.rgb ?? null, curves.r ?? null, curves.g ?? null, curves.b ?? null]);
  let cached = _curvesLutCache.get(key);
  if (!cached) {
    cached = {
      rgbLut: buildLut(curves.rgb ?? null),
      rLut:   buildLut(curves.r   ?? null),
      gLut:   buildLut(curves.g   ?? null),
      bLut:   buildLut(curves.b   ?? null),
    };
    _evict(_curvesLutCache);
    _curvesLutCache.set(key, cached);
  }
  const { rgbLut, rLut, gLut, bLut } = cached;
  const useRgb = !!(curves.rgb?.length);
  const useR   = !!(curves.r?.length);
  const useG   = !!(curves.g?.length);
  const useB   = !!(curves.b?.length);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    let r = data[i], g = data[i + 1], b = data[i + 2];
    if (useRgb) { r = rgbLut[r]; g = rgbLut[g]; b = rgbLut[b]; }
    if (useR) r = rLut[r];
    if (useG) g = gLut[g];
    if (useB) b = bLut[b];
    data[i] = r; data[i + 1] = g; data[i + 2] = b;
  }
}

// 기본 보정: brightness(%), contrast(%), saturation(%), hue(°) — 픽셀 수준 계산
// R39: 결과 바이트는 예전과 같다(tests/helpers/adjust-ref-r38.js 와 비교 테스트).
//   - 채도·색조가 없으면(밝기·대비만) 채널마다 독립이라 256칸 표를 같은 식으로 미리 만들어 쓴다.
//   - 채도·색조가 있으면 같은 식을 배열 없이 펼쳐 계산하고, 같은 색은 기억표로 다시 쓴다.
function _applyBasic(data, adjust) {
  const brightness = adjust.brightness ?? 100;
  const contrast   = adjust.contrast   ?? 100;
  const saturation = adjust.saturation ?? 100;
  const hue        = adjust.hue        ?? 0;

  const bFact = brightness / 100;
  const cFact = contrast   / 100;
  const sFact = saturation / 100;
  const hShift = hue / 360;

  const noB = bFact === 1, noC = cFact === 1, noS = sFact === 1, noH = hShift === 0;
  if (noB && noC && noS && noH) return;

  // 밝기·대비만: 채널 독립 → 표
  if (noS && noH) {
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
      let x = v / 255;
      if (!noB) x *= bFact;
      if (!noC) x = (x - 0.5) * cFact + 0.5;
      lut[v] = Math.round(Math.max(0, Math.min(255, x * 255)));
    }
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      data[i] = lut[data[i]]; data[i + 1] = lut[data[i + 1]]; data[i + 2] = lut[data[i + 2]];
    }
    return;
  }

  const memo = _memo(`basic:${bFact}:${cFact}:${sFact}:${hShift}`);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const R = data[i], G = data[i + 1], B = data[i + 2];
    const key = (R << 16) | (G << 8) | B;
    const slot = Math.imul(key, 0x9E3779B1) >>> _MEMO_SHIFT;
    if (memo.keys[slot] === key) { const v = memo.vals[slot]; data[i] = v >>> 16; data[i + 1] = (v >>> 8) & 255; data[i + 2] = v & 255; continue; }

    let r = R / 255, g = G / 255, b = B / 255;
    if (!noB) { r *= bFact; g *= bFact; b *= bFact; }
    if (!noC) {
      r = (r - 0.5) * cFact + 0.5;
      g = (g - 0.5) * cFact + 0.5;
      b = (b - 0.5) * cFact + 0.5;
    }
    // _rgbToHsl(clamp01(r), clamp01(g), clamp01(b)) 펼침
    const cr = Math.max(0, Math.min(1, r)), cg = Math.max(0, Math.min(1, g)), cb = Math.max(0, Math.min(1, b));
    const max = Math.max(cr, cg, cb), min = Math.min(cr, cg, cb);
    const l = (max + min) / 2;
    let h, s;
    if (max === min) { h = 0; s = 0; }
    else {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if      (max === cr) h = (cg - cb) / d + (cg < cb ? 6 : 0);
      else if (max === cg) h = (cb - cr) / d + 2;
      else                 h = (cr - cg) / d + 4;
      h = h / 6;
    }
    if (!noS) s = Math.max(0, Math.min(1, s * sFact));
    if (!noH) h = ((h + hShift) % 1 + 1) % 1;
    // _hslToRgb 펼침
    if (s === 0) { r = g = b = l; }
    else {
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      r = _hue2rgb(p, q, h + 1 / 3); g = _hue2rgb(p, q, h); b = _hue2rgb(p, q, h - 1 / 3);
    }
    const c0 = Math.round(Math.max(0, Math.min(255, r * 255)));
    const c1 = Math.round(Math.max(0, Math.min(255, g * 255)));
    const c2 = Math.round(Math.max(0, Math.min(255, b * 255)));
    data[i] = c0; data[i + 1] = c1; data[i + 2] = c2;
    memo.keys[slot] = key; memo.vals[slot] = (c0 << 16) | (c1 << 8) | c2;
  }
}

// R39: 색 기억표(직접 사상, 65536칸 = 512KB). 같은 RGB 는 같은 결과라 다시 계산하지 않는다.
//   같은 보정 설정이 이어지면(재생 중 매 프레임) 표를 그대로 두어 앞 프레임에서 계산한 색을 다시 쓴다. 설정이 바뀌면 비운다.
//   applyHSL·_applyBasic 은 서로 다른 설정 열쇠를 쓰므로 표를 공유해도 섞이지 않는다(열쇠가 바뀌면 비움).
const _MEMO_BITS = 16;
const _MEMO_SHIFT = 32 - _MEMO_BITS;
const _memoKeys = new Int32Array(1 << _MEMO_BITS).fill(-1);
const _memoVals = new Int32Array(1 << _MEMO_BITS);
let _memoSig = null;
function _memo(sig) {
  if (sig !== _memoSig) { _memoKeys.fill(-1); _memoSig = sig; }
  return { keys: _memoKeys, vals: _memoVals };
}

// 3회 박스 블러(가우시안 근사) — ctx.filter 대신 픽셀 직접 계산
export function applyBlur(imageData, radius) {
  if (radius <= 0) return;
  const r = Math.round(radius);
  const tmp = new Uint8ClampedArray(imageData.data.length);
  for (let pass = 0; pass < 3; pass++) {
    _boxBlurH(imageData.data, tmp, imageData.width, imageData.height, r);
    _boxBlurV(tmp, imageData.data, imageData.width, imageData.height, r);
  }
}

// 가로 박스 블러 src→dst (sliding window, O(W*H))
function _boxBlurH(src, dst, w, h, r) {
  for (let y = 0; y < h; y++) {
    const base = y * w;
    let sr = 0, sg = 0, sb = 0, sa = 0;
    // 초기 윈도우 [-r, r] clamped
    for (let dx = -r; dx <= r; dx++) {
      const xi = Math.max(0, Math.min(w - 1, dx));
      const idx = (base + xi) * 4;
      sr += src[idx]; sg += src[idx+1]; sb += src[idx+2]; sa += src[idx+3];
    }
    const diam = 2 * r + 1;
    for (let x = 0; x < w; x++) {
      const idx = (base + x) * 4;
      dst[idx]   = sr / diam; dst[idx+1] = sg / diam;
      dst[idx+2] = sb / diam; dst[idx+3] = sa / diam;
      // 슬라이드: 왼쪽 클램핑 픽셀 빼기, 오른쪽 클램핑 픽셀 더하기
      const ox = Math.max(0, x - r), nx = Math.min(w - 1, x + r + 1);
      const oi = (base + ox) * 4, ni = (base + nx) * 4;
      sr += src[ni] - src[oi]; sg += src[ni+1] - src[oi+1];
      sb += src[ni+2] - src[oi+2]; sa += src[ni+3] - src[oi+3];
    }
  }
}

function _boxBlurV(src, dst, w, h, r) {
  for (let x = 0; x < w; x++) {
    let sr = 0, sg = 0, sb = 0, sa = 0;
    for (let dy = -r; dy <= r; dy++) {
      const yi = Math.max(0, Math.min(h - 1, dy));
      const idx = (yi * w + x) * 4;
      sr += src[idx]; sg += src[idx+1]; sb += src[idx+2]; sa += src[idx+3];
    }
    const diam = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      const idx = (y * w + x) * 4;
      dst[idx]   = sr / diam; dst[idx+1] = sg / diam;
      dst[idx+2] = sb / diam; dst[idx+3] = sa / diam;
      const oy = Math.max(0, y - r), ny = Math.min(h - 1, y + r + 1);
      const oi = (oy * w + x) * 4, ni = (ny * w + x) * 4;
      sr += src[ni] - src[oi]; sg += src[ni+1] - src[oi+1];
      sb += src[ni+2] - src[oi+2]; sa += src[ni+3] - src[oi+3];
    }
  }
}

// levels → hsl → curves → basic → (blur 별도) 순서로 적용
export function applyAdjust(imageData, adjust) {
  if (!adjust) return;
  const d = imageData.data;
  if (adjust.levels) applyLevels(d, adjust.levels);
  if (adjust.hsl)    applyHSL(d,    adjust.hsl);
  if (adjust.curves) applyCurves(d, adjust.curves);
  _applyBasic(d, adjust);
}

export function hasAdjust(adjust) {
  if (!adjust) return false;
  const { brightness=100, contrast=100, saturation=100, hue=0, blur=0 } = adjust;
  return !!(brightness !== 100 || contrast !== 100 || saturation !== 100 || hue !== 0 || blur > 0
    || adjust.levels || adjust.hsl || adjust.curves);
}

// ─── 내부 HSL 변환 ────────────────────────────────────────────────────────

function _rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if      (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else                h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function _hue2rgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function _hslToRgb(h, s, l) {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [_hue2rgb(p, q, h + 1 / 3), _hue2rgb(p, q, h), _hue2rgb(p, q, h - 1 / 3)];
}
