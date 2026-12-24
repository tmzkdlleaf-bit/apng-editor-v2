// GPU 프레임(R41) — 한 프레임을 GPU 위에서 겹친다. 마지막에 한 번만 CPU 캔버스로 되가져온다.
//   - 이미지 그림(composite.js 의 draw)을 지금 판(FBO)에 바로 그린다.
//   - CPU 로 그린 판(투명 바탕에 그린 레이어들)을 올려 보통 겹치기 또는 섞기 모드로 겹친다.
//   - 보정 레이어(빠른 경로)를 셰이더로: levels·curves 는 CPU 코드를 0..255 줄에 돌려 만든 표, HSL·채도·색조는 같은 식.
//     CPU 처럼 단계마다 0..255 로 반올림하고, 미리 곱한 알파를 풀었다가 다시 곱한다.
//   - 그 밖의 레이어는 지금 판을 CPU 캔버스로 받아 CPU 로 그리고 다시 올린다(되가져오기 왕복).
//   좌표: 모든 판·텍스처는 "위쪽 줄 = 0번 줄"(캔버스 올리기와 같은 방향). 화면(기본 프레임버퍼)에 낼 때만 뒤집는다.
//   DOM 없음. 텍스처는 composite.js 의 풀에서 빌리고, 크기가 같으면 프레임 사이에 다시 쓴다.
import { createProgram } from './program.js';
import { applyLevels, applyCurves } from '../adjust.js';

const VS_FULL = `#version 300 es
layout(location=0) in vec2 aP;    // 0..1 사각형
uniform float uFlip;
out vec2 vUv;
void main() {
  vUv = aP;
  vec2 c = aP * 2.0 - 1.0;
  gl_Position = vec4(c.x, uFlip > 0.5 ? -c.y : c.y, 0.0, 1.0);
}`;

const FS_COPY = `#version 300 es
precision highp float;
in vec2 vUv; uniform sampler2D uSrc; out vec4 o;
void main() { o = texture(uSrc, vUv); }`;

// 보통 겹치기(source-over) — 2D 캔버스(크롬 Skia, CPU 메모리 캔버스)와 같은 정수 식: 결과 = 앞 + ((뒤 × (256 − 앞알파)) >> 8).
//   하드웨어 섞기(반올림)를 쓰면 반투명 효과가 겹칠 때마다 0.5 씩 밝게 치우쳐 평균 차이가 커진다(R41 측정).
const FS_OVER = `#version 300 es
precision highp float;
in vec2 vUv; uniform sampler2D uBack; uniform sampler2D uSrc; out vec4 o;
void main() {
  vec4 b = floor(texture(uBack, vUv) * 255.0 + 0.5), s = floor(texture(uSrc, vUv) * 255.0 + 0.5);
  o = min(s + floor(b * (256.0 - s.a) / 256.0), 255.0) / 255.0;
}`;

// 섞기 모드 — 2D 캔버스(크롬 Skia 의 8비트 정수 경로)와 같은 식. 값은 0..255 정수, div255(v) = (v + 255) >> 8.
//   multiply·screen 은 알파에도 같은 식, 나머지는 알파 = 보통 겹치기. (color-dodge·color-burn·soft-light 는
//   Skia 가 실수 경로로 계산해 작은 차이가 크게 번지므로 GPU 로 하지 않는다 — 되가져와 CPU 로.)
const FS_BLEND = `#version 300 es
precision highp float;
in vec2 vUv; uniform sampler2D uBack; uniform sampler2D uSrc; uniform int uMode; out vec4 o;
float dv(float v) { return floor((v + 255.0) / 256.0); }
float ch(float s, float d, float sa, float da) {
  if (uMode == 1) return dv(s * (255.0 - da) + d * (255.0 - sa) + s * d);                       // multiply
  if (uMode == 2) return s + d - dv(s * d);                                                     // screen
  if (uMode == 4) return s + d - dv(max(s * da, d * sa));                                       // darken
  if (uMode == 5) return s + d - dv(min(s * da, d * sa));                                       // lighten
  if (uMode == 10) return s + d - 2.0 * dv(min(s * da, d * sa));                                // difference
  if (uMode == 11) return s + d - 2.0 * dv(s * d);                                              // exclusion
  float base = s * (255.0 - da) + d * (255.0 - sa);
  float hi = sa * da - 2.0 * (sa - s) * (da - d);
  if (uMode == 8) return dv(base + (2.0 * s <= sa ? 2.0 * s * d : hi));                         // hard-light
  if (uMode == 3) return dv(base + (2.0 * d <= da ? 2.0 * s * d : hi));                         // overlay
  return s;
}
void main() {
  vec4 b = floor(texture(uBack, vUv) * 255.0 + 0.5), s = floor(texture(uSrc, vUv) * 255.0 + 0.5);
  vec4 r;
  r.r = ch(s.r, b.r, s.a, b.a); r.g = ch(s.g, b.g, s.a, b.a); r.b = ch(s.b, b.b, s.a, b.a);
  r.a = (uMode == 1 || uMode == 2) ? ch(s.a, b.a, s.a, b.a) : s.a + dv(b.a * (255.0 - s.a));
  o = clamp(r, 0.0, 255.0) / 255.0;
}`;

// R42 효과 카메라 후처리 — _fx-real.js camera() + effect.js 얹기를 한 번에(2D 캔버스 Skia 정수 식에 맞춤).
//   L = 효과 그림(재료 캔버스 크기), G = 입자감 무늬(128², 2배·줄마다 반 칸 어긋나게 깔림, source-atop),
//   Q = 빛 번짐 작은 사본(1/4, 4배로 늘려 더하기), 결과 C = L' 위에 덮기(Q 확대 × 번짐) → 불투명도로 화면에 겹친다.
const FS_POST = `#version 300 es
precision highp float;
uniform sampler2D uBack; uniform sampler2D uL; uniform sampler2D uQ; uniform sampler2D uG;
uniform ivec2 uOff; uniform ivec2 uLSize; uniform ivec2 uQSize;
uniform int uHasQ; uniform float uBloomA; uniform int uHasG; uniform float uGrainA; uniform int uT2;
uniform float uAlpha;
out vec4 o;
vec4 f8(vec4 v) { return floor(v * 255.0 + 0.5); }
vec4 qAt(ivec2 p) { return f8(texelFetch(uQ, clamp(p, ivec2(0), uQSize - 1), 0)); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 c = p + uOff;
  vec4 d = f8(texelFetch(uBack, p, 0));
  vec4 C = vec4(0.0);
  if (all(greaterThanEqual(c, ivec2(0))) && all(lessThan(c, uLSize))) {
    vec4 L = f8(texelFetch(uL, c, 0));
    if (uHasG == 1 && L.a > 0.0) {
      int half_ = uT2 / 2;
      int row = c.y / uT2;
      int tx0 = -(row - (row / 2) * 2) * half_;
      int lx = c.x - tx0; lx = lx - (lx / uT2) * uT2;
      int ly = c.y - row * uT2;
      vec4 g = f8(texelFetch(uG, ivec2(lx / 2, ly / 2), 0));
      vec4 gs = floor((g * uGrainA + 255.0) / 256.0);
      L.rgb = floor((gs.rgb * L.a + L.rgb * (255.0 - gs.a) + 255.0) / 256.0);   // source-atop: div255 = (v + 255) >> 8
    }
    vec4 B = vec4(0.0);
    if (uHasQ == 1) {
      vec2 u = (vec2(c) + 0.5) / 4.0 - 0.5;
      vec2 f0 = floor(u);
      vec2 fr = floor((u - f0) * 16.0);
      ivec2 i0 = ivec2(f0);
      vec4 a = qAt(i0), b = qAt(i0 + ivec2(1, 0)), cc = qAt(i0 + ivec2(0, 1)), dd = qAt(i0 + ivec2(1, 1));
      vec4 sm = (a * (16.0 - fr.x) + b * fr.x) * (16.0 - fr.y) + (cc * (16.0 - fr.x) + dd * fr.x) * fr.y;
      B = floor((sm + 128.0) / 256.0);                 // 쌍선형(1/16 가중치) 반올림
      B = floor((B * uBloomA + 255.0) / 256.0);         // 불투명도: Skia 8비트 경로 (v + 255) >> 8 (R42 에서 픽셀로 맞춤)
    }
    C = min(L + floor(B * (256.0 - L.a) / 256.0), 255.0);
  }
  vec4 r;
  if (uAlpha >= 255.0) r = C + floor(d * (256.0 - C.a) / 256.0);
  else { float ap = floor(C.a * (uAlpha + 1.0) / 255.0); r = floor((C * (uAlpha + 1.0) + d * (256.0 - ap)) / 256.0); }
  o = min(r, 255.0) / 255.0;
}`;

// R42 빛 번짐 1/4 사본: 입자감 얹은 L 을 2D 캔버스 'low' 축소와 같게(출력 픽셀마다 원본 (4x+1..4x+2)² 넷의 반올림 평균).
const FS_SMALL = `#version 300 es
precision highp float;
uniform sampler2D uL; uniform sampler2D uG;
uniform ivec2 uLSize; uniform int uHasG; uniform float uGrainA; uniform int uT2;
out vec4 o;
vec4 f8(vec4 v) { return floor(v * 255.0 + 0.5); }
vec4 Lg(ivec2 c) {
  c = clamp(c, ivec2(0), uLSize - 1);
  vec4 L = f8(texelFetch(uL, c, 0));
  if (uHasG == 1 && L.a > 0.0) {
    int half_ = uT2 / 2;
    int row = c.y / uT2;
    int tx0 = -(row - (row / 2) * 2) * half_;
    int lx = c.x - tx0; lx = lx - (lx / uT2) * uT2;
    int ly = c.y - row * uT2;
    vec4 g = f8(texelFetch(uG, ivec2(lx / 2, ly / 2), 0));
    vec4 gs = floor((g * uGrainA + 255.0) / 256.0);
    L.rgb = floor((gs.rgb * L.a + L.rgb * (255.0 - gs.a) + 255.0) / 256.0);
  }
  return L;
}
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy);
  ivec2 b = q * 4 + 1;
  vec4 s = (Lg(b) + Lg(b + ivec2(1, 0)) + Lg(b + ivec2(0, 1)) + Lg(b + ivec2(1, 1))) * 64.0;
  o = floor(s / 256.0) / 255.0;   // 2D 캔버스 축소: 네 값 합 / 4 를 버림(R42 에서 픽셀로 맞춤)
}`;

// R48 3D 레이어 원근 — persp.js CPU 샘플링과 같은 식을 출력 픽셀마다:
//   출력 픽셀 → 평평한 판 F 픽셀(동차 M), 카메라 앞인지(N 셋째 줄·깊이 줄), 네 점 쌍선형(곱하지 않은 색을 알파로 가중),
//   Uint8Clamped 처럼 짝수 반올림 → putImageData 의 미리 곱하기(Skia: (v + 128 + ((v + 128) >> 8)) >> 8) → 불투명도 얹기(R42 식).
//   F 는 곱하지 않은 값으로 올린다(getImageData 와 같은 값).
const FS_PERSP = `#version 300 es
precision highp float;
uniform sampler2D uBack; uniform sampler2D uF;
uniform ivec2 uFSize; uniform vec4 uR;
uniform vec3 uM0; uniform vec3 uM1; uniform vec3 uM2; uniform vec3 uN2; uniform vec3 uWr;
uniform vec2 uOf; uniform float uAlpha;
// R54 조명(lighting.js 와 같은 식). uLit: 0 없음, 1 점마다 같은 밝기(uLC), 2 점마다 계산.
uniform int uLit; uniform vec3 uLC;
uniform vec3 uNq0; uniform vec3 uNq1;                  // 출력 픽셀 → 판 위 점(동차 x, y 줄; z 는 uN2)
uniform vec3 uRX; uniform vec3 uRY; uniform vec3 uRZ;  // 받는 판: 판 위 점 → 세계 좌표
uniform vec3 uNrm; uniform vec3 uAmb; uniform int uLN;
uniform int uLK[8]; uniform vec3 uLrgb[8]; uniform vec3 uLpos[8]; uniform vec3 uLdir[8]; uniform vec4 uLp[8]; uniform int uLocc[8];
uniform int uCN; uniform highp sampler2DArray uSh; uniform ivec2 uShSize;
uniform vec3 uCc0[8]; uniform vec3 uCc1[8]; uniform vec3 uCc2[8]; uniform vec3 uCA0[8]; uniform vec3 uCA1[8]; uniform vec3 uCm[8];
out vec4 o;
vec4 f8(vec4 v) { return floor(v * 255.0 + 0.5); }
float shA(int j, int x, int y) {
  if (x < 0 || y < 0 || x >= uShSize.x || y >= uShSize.y) return 0.0;
  return floor(texelFetch(uSh, ivec3(x, y, j), 0).r * 255.0 + 0.5);
}
float alphaAt(int j, float x, float y) {
  float sx = x - 0.5, sy = y - 0.5;
  float x0f = floor(sx), y0f = floor(sy), tx = sx - x0f, ty = sy - y0f;
  int x0 = int(x0f), y0 = int(y0f);
  float v = (shA(j, x0, y0) * (1.0 - tx) + shA(j, x0 + 1, y0) * tx) * (1.0 - ty) + (shA(j, x0, y0 + 1) * (1.0 - tx) + shA(j, x0 + 1, y0 + 1) * tx) * ty;
  return v / 255.0;
}
float occl(int j, vec3 X, vec3 d, bool pointLight) {
  vec3 c1 = uCc1[j], c2 = uCc2[j];
  vec3 rhs = X - uCc0[j], nd = -d;
  float det = dot(c1, cross(c2, nd));
  if (abs(det) < 1e-12) return 0.0;
  float s = dot(c1, cross(c2, rhs)) / det;
  if (!(s > 1e-6) || (pointLight && !(s < 1.0 - 1e-6))) return 0.0;
  float qx = dot(rhs, cross(c2, nd)) / det;
  float qy = dot(c1, cross(rhs, nd)) / det;
  vec3 a0 = uCA0[j], a1 = uCA1[j], m = uCm[j];
  float ox = a0.x * qx + a0.y * qy + a0.z, oy = a1.x * qx + a1.y * qy + a1.z;
  return alphaAt(j, (ox - m.x) * m.z, (oy - m.y) * m.z);
}
vec3 lightAt(vec3 X) {
  vec3 r = uAmb;
  for (int i = 0; i < 8; i++) {
    if (i >= uLN) break;
    int kd = uLK[i];
    vec3 toL; float k;
    if (kd == 0) { toL = -uLdir[i]; k = max(0.0, dot(uNrm, toL)); }
    else {
      vec3 v = uLpos[i] - X;
      float len = length(v); if (len == 0.0) len = 1.0;
      vec3 u = v / len;
      k = max(0.0, dot(uNrm, u));
      if (kd == 2 && k > 0.0) {
        float c = -dot(u, uLdir[i]);
        vec4 P = uLp[i];
        if (c <= P.x) k = 0.0;
        else if (c < P.y) { float t = (c - P.x) / (P.y - P.x); k *= t * t * (3.0 - 2.0 * t); }
      }
      toL = v;
    }
    if (k <= 0.0) continue;
    int msk = uLocc[i];
    if (msk != 0) {
      float lit = 1.0;
      for (int j = 0; j < 8; j++) {
        if (j >= uCN) break;
        if (((msk >> j) & 1) == 0) continue;
        float a = occl(j, X, toL, kd != 0);
        if (a > 0.0) lit *= 1.0 - uLp[i].z * a;
        if (lit <= 0.0) break;
      }
      k *= lit;
    }
    r += uLrgb[i] * k;
  }
  return r;
}
void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec4 d = f8(texelFetch(uBack, ip, 0));
  o = d / 255.0;
  vec3 q = vec3(gl_FragCoord.xy, 1.0);
  float hz = dot(uM2, q), qz = dot(uN2, q), ww = dot(uWr, q);
  if (hz == 0.0 || qz == 0.0 || !(ww / qz > 1e-3)) return;
  // R50: 판 원점은 정수로만 뺀다(판 범위를 어떻게 잡아도 같은 값)
  float ax = dot(uM0, q) / hz - 0.5, ay = dot(uM1, q) / hz - 0.5;
  float fxa = floor(ax), fya = floor(ay), tx = ax - fxa, ty = ay - fya;
  float fw = float(uFSize.x), fh = float(uFSize.y);
  float x0 = fxa - uOf.x, y0 = fya - uOf.y;
  if (x0 < -1.0 || y0 < -1.0 || x0 >= fw || y0 >= fh) return;
  ivec2 i0 = ivec2(int(x0), int(y0));
  bool inX0 = x0 >= 0.0, inX1 = x0 + 1.0 < fw, inY0 = y0 >= 0.0, inY1 = y0 + 1.0 < fh;
  vec3 c = vec3(0.0); float sa = 0.0;
  if (inX0 && inY0) { vec4 t = f8(texelFetch(uF, i0, 0)); float a = t.a * (1.0 - tx) * (1.0 - ty); c += t.rgb * a; sa += a; }
  if (inX1 && inY0) { vec4 t = f8(texelFetch(uF, i0 + ivec2(1, 0), 0)); float a = t.a * tx * (1.0 - ty); c += t.rgb * a; sa += a; }
  if (inX0 && inY1) { vec4 t = f8(texelFetch(uF, i0 + ivec2(0, 1), 0)); float a = t.a * (1.0 - tx) * ty; c += t.rgb * a; sa += a; }
  if (inX1 && inY1) { vec4 t = f8(texelFetch(uF, i0 + ivec2(1, 1), 0)); float a = t.a * tx * ty; c += t.rgb * a; sa += a; }
  if (sa <= 0.0) return;
  vec3 u = roundEven(clamp(c / sa, 0.0, 255.0));
  if (uLit == 1) u = roundEven(clamp(u * uLC, 0.0, 255.0));
  else if (uLit == 2) {
    float qx = dot(uNq0, q) / qz, qy = dot(uNq1, q) / qz;
    vec3 X = vec3(dot(uRX, vec3(qx, qy, 1.0)), dot(uRY, vec3(qx, qy, 1.0)), dot(uRZ, vec3(qx, qy, 1.0)));
    u = roundEven(clamp(u * lightAt(X), 0.0, 255.0));
  }
  float a8 = roundEven(clamp(sa, 0.0, 255.0));
  if (a8 <= 0.0) return;
  vec3 pm = u * a8 + 128.0;
  vec4 C = vec4(floor((pm + floor(pm / 256.0)) / 256.0), a8);
  vec4 r;
  if (uAlpha >= 255.0) r = C + floor(d * (256.0 - C.a) / 256.0);
  else { float ap = floor(C.a * (uAlpha + 1.0) / 255.0); r = floor((C * (uAlpha + 1.0) + d * (256.0 - ap)) / 256.0); }
  o = min(r, 255.0) / 255.0;
}`;

const BLEND_ID = { multiply: 1, screen: 2, overlay: 3, darken: 4, lighten: 5, 'hard-light': 8, difference: 10, exclusion: 11 };
export function gpuBlendSupported(mode) { return !mode || mode === 'normal' || mode in BLEND_ID; }

// 보정(빠른 경로). uLut: 256×3 (0줄 levels, 1줄 curves, 2줄 밝기·대비 — 채도·색조가 없을 때만 씀)
const FS_ADJUST = `#version 300 es
precision highp float;
in vec2 vUv; uniform sampler2D uSrc; uniform sampler2D uLut;
uniform int uLev, uCur, uBC;          // 표 쓰기 여부
uniform int uHsl; uniform vec3 uHslP; // hShift, sFact, lShift
uniform int uBas; uniform vec4 uBasP; uniform ivec4 uBasOn;   // bFact, cFact, sFact, hShift / noB, noC, noS, noH
out vec4 o;
float r8(float x) { return floor(x + 0.5); }             // Math.round(양수)
vec3 cl8(vec3 x) { return clamp(x, 0.0, 255.0); }
vec3 lut(vec3 c, int row) {
  return vec3(texelFetch(uLut, ivec2(int(c.r), row), 0).r, texelFetch(uLut, ivec2(int(c.g), row), 0).g, texelFetch(uLut, ivec2(int(c.b), row), 0).b) * 255.0;
}
float h2r(float p, float q, float t) {
  if (t < 0.0) t += 1.0; if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
vec3 toHsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) / 2.0, h = 0.0, s = 0.0;
  if (mx != mn) {
    float d = mx - mn;
    s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
    if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
    h /= 6.0;
  }
  return vec3(h, s, l);
}
vec3 fromHsl(float h, float s, float l) {
  if (s == 0.0) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s, p = 2.0 * l - q;
  return vec3(h2r(p, q, h + 1.0 / 3.0), h2r(p, q, h), h2r(p, q, h - 1.0 / 3.0));
}
float wrap1(float x) { return mod(mod(x, 1.0) + 1.0, 1.0); }
void main() {
  vec4 p = texture(uSrc, vUv);
  float a8 = r8(p.a * 255.0);
  if (a8 == 0.0) { o = vec4(0.0); return; }
  vec3 pm8 = vec3(r8(p.r * 255.0), r8(p.g * 255.0), r8(p.b * 255.0));
  vec3 c = a8 >= 255.0 ? pm8 : cl8(vec3(r8(pm8.r * 255.0 / a8), r8(pm8.g * 255.0 / a8), r8(pm8.b * 255.0 / a8)));   // 알파 풀기(getImageData)
  if (uLev == 1) c = lut(c, 0);
  if (uHsl == 1) {
    vec3 hsl = toHsl(c / 255.0);
    float nh = wrap1(hsl.x + uHslP.x), ns = clamp(hsl.y * uHslP.y, 0.0, 1.0), nl = clamp(hsl.z + uHslP.z, 0.0, 1.0);
    vec3 rgb = fromHsl(nh, ns, nl);
    c = cl8(vec3(r8(rgb.r * 255.0), r8(rgb.g * 255.0), r8(rgb.b * 255.0)));
  }
  if (uCur == 1) c = lut(c, 1);
  if (uBC == 1) c = lut(c, 2);
  else if (uBas == 1) {
    vec3 x = c / 255.0;
    if (uBasOn.x == 0) x *= uBasP.x;
    if (uBasOn.y == 0) x = (x - 0.5) * uBasP.y + 0.5;
    vec3 hsl = toHsl(clamp(x, 0.0, 1.0));
    float s = hsl.y, h = hsl.x;
    if (uBasOn.z == 0) s = clamp(s * uBasP.z, 0.0, 1.0);
    if (uBasOn.w == 0) h = wrap1(h + uBasP.w);
    vec3 rgb = fromHsl(h, s, hsl.z);
    c = vec3(r8(clamp(rgb.r * 255.0, 0.0, 255.0)), r8(clamp(rgb.g * 255.0, 0.0, 255.0)), r8(clamp(rgb.b * 255.0, 0.0, 255.0)));
  }
  // 다시 곱하기(putImageData)
  vec3 back = a8 >= 255.0 ? c : vec3(r8(c.r * a8 / 255.0), r8(c.g * a8 / 255.0), r8(c.b * a8 / 255.0));
  o = vec4(back / 255.0, a8 / 255.0);
}`;


// 보정 빠른 경로를 GPU 로 할 수 있나(가리기·효과·흐림·불투명도<1·섞기 없음 — adjust-layer.js 빠른 경로와 같은 조건 + 흐림 0)
export function gpuAdjustOk(layer, totalAlpha, hasFx, hasMask) {
  return !hasFx && !hasMask && Math.abs(totalAlpha - 1) < 1e-6 && (!layer.blend || layer.blend === 'normal') && !((layer.adjust?.blur ?? 0) > 0);
}

export function createGpuFrame(gl, texPool, canvas) {
  let _ups = 0, _adj = 0, _blends = 0, _presents = 0, _posts = 0;
  const progCopy = createProgram(gl, VS_FULL, FS_COPY);
  const progBlend = createProgram(gl, VS_FULL, FS_BLEND);
  const progOver = createProgram(gl, VS_FULL, FS_OVER);
  const progPost = createProgram(gl, VS_FULL, FS_POST);
  const progSmall = createProgram(gl, VS_FULL, FS_SMALL);
  const _named = new Map();   // R42 효과 재료 텍스처(이름별, 크기가 같으면 다시 씀)
  const progAdj = createProgram(gl, VS_FULL, FS_ADJUST);
  const progPersp = createProgram(gl, VS_FULL, FS_PERSP);   // R48
  let _persps = 0;
  const loc = (p, n) => gl.getUniformLocation(p, n);
  const vao = gl.createVertexArray(), vbuf = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  let W = 0, H = 0, A = null, Bt = null, stage = null, stage2 = null, fbA = null, fbB = null;
  let lutTex = null;
  const lutData = new Uint8Array(256 * 3 * 4);
  let _lutSig = null;

  function _fb(t) { const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0); return fb; }
  function _ensure(w, h) {
    if (w === W && h === H && A) return;
    _free();
    W = w; H = h;
    A = texPool.borrow(W, H); Bt = texPool.borrow(W, H); stage = texPool.borrow(W, H); stage2 = texPool.borrow(W, H);
    for (const t of [A, Bt, stage, stage2]) { gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); }
    fbA = _fb(A); fbB = _fb(Bt);
  }
  function _free() {
    if (fbA) gl.deleteFramebuffer(fbA); if (fbB) gl.deleteFramebuffer(fbB);
    for (const t of [A, Bt, stage, stage2]) if (t) {   // 풀로 돌려줄 때 보간을 원래대로(이미지 소재가 다시 빌려 씀)
      gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      texPool.release(t);
    }
    A = Bt = stage = stage2 = fbA = fbB = null; W = H = 0;
  }
  let curIsA = true;
  let stale = 'full';   // 다른 판(other)이 지금 판과 다른 자리: 'full' | [x0,y0,x1,y1] | null
  const cur = () => (curIsA ? A : Bt), other = () => (curIsA ? Bt : A);
  const curFb = () => (curIsA ? fbA : fbB), otherFb = () => (curIsA ? fbB : fbA);

  function _quad(prog, flip) {
    gl.useProgram(prog);
    gl.uniform1f(loc(prog, 'uFlip'), flip ? 1 : 0);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  // 새 프레임: 지금 판을 투명하게
  function begin(w, h) {
    _ensure(Math.max(1, w | 0), Math.max(1, h | 0));
    curIsA = true; stale = 'full';
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbA);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  }
  // 이미지 그림(composite.js) 한 장: 다른 판을 지금 판과 같게 맞춘 뒤(달라진 자리만 복사), 지금 판을 뒤 화면으로 읽으며
  //   다른 판에 그리고 판을 바꾼다. bb = 그림이 닿는 사각형(그 밖은 그대로).
  function drawInto(bb, fn) {
    if (stale) {
      const r = stale === 'full' ? [0, 0, W, H] : stale;
      if (r[2] > r[0] && r[3] > r[1]) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, curFb()); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, otherFb());
        gl.blitFramebuffer(r[0], r[1], r[2], r[3], r[0], r[1], r[2], r[3], gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, otherFb()); gl.viewport(0, 0, W, H);
    fn(cur().tex);
    curIsA = !curIsA;
    stale = bb;
  }

  function _upload(t, canvas) {
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  }

  // CPU 판 올려 겹치기. mode: 'normal' | 섞기 모드
  function compositeCanvas(src, mode) {
    // R42: 올릴 판을 두 장 번갈아 쓴다 — 바로 앞에 GPU 가 읽고 있는 텍스처에 덮어쓰면 기다림이 생긴다(노트북 측정 12.8 → 8.9 ms)
    [stage, stage2] = [stage2, stage];
    _upload(stage, src); _ups++;
    const normal = !mode || mode === 'normal';
    const prog = normal ? progOver : progBlend;
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, otherFb()); gl.viewport(0, 0, W, H);
    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cur().tex); gl.uniform1i(loc(prog, 'uBack'), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, stage.tex); gl.uniform1i(loc(prog, 'uSrc'), 1);
    if (!normal) { gl.uniform1i(loc(prog, 'uMode'), BLEND_ID[mode] ?? 0); _blends++; }
    _quad(prog, false);
    gl.activeTexture(gl.TEXTURE0);
    curIsA = !curIsA; stale = 'full';
  }

  // 지금 판을 CPU 캔버스 내용으로 바꾸기(되가져오기 왕복의 돌아오는 길)
  function replaceFromCanvas(src) { _upload(cur(), src); _ups++; stale = 'full'; }

  function _buildLut(adj) {
    const sig = JSON.stringify([adj.levels ?? null, adj.curves ?? null, adj.brightness ?? 100, adj.contrast ?? 100]);
    if (sig === _lutSig && lutTex) return;
    _lutSig = sig;
    const ramp = () => { const d = new Uint8ClampedArray(256 * 4); for (let v = 0; v < 256; v++) { d[v * 4] = d[v * 4 + 1] = d[v * 4 + 2] = v; d[v * 4 + 3] = 255; } return d; };
    const rows = [ramp(), ramp(), ramp()];
    if (adj.levels) applyLevels(rows[0], adj.levels);
    if (adj.curves) applyCurves(rows[1], adj.curves);
    // 밝기·대비만(채도·색조 없음) — adjust.js _applyBasic 표와 같은 식
    const bF = (adj.brightness ?? 100) / 100, cF = (adj.contrast ?? 100) / 100;
    for (let v = 0; v < 256; v++) {
      let x = v / 255; if (bF !== 1) x *= bF; if (cF !== 1) x = (x - 0.5) * cF + 0.5;
      const o = Math.round(Math.max(0, Math.min(255, x * 255)));
      rows[2][v * 4] = rows[2][v * 4 + 1] = rows[2][v * 4 + 2] = o;
    }
    for (let r = 0; r < 3; r++) lutData.set(rows[r], r * 1024);
    if (!lutTex) {
      lutTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, lutTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 3, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    gl.bindTexture(gl.TEXTURE_2D, lutTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 3, gl.RGBA, gl.UNSIGNED_BYTE, lutData);
  }

  // 보정 빠른 경로(adjust.js applyAdjust 와 같은 순서·반올림)
  function adjust(adj) {
    _buildLut(adj); _adj++;
    const b = (adj.brightness ?? 100) / 100, c = (adj.contrast ?? 100) / 100, s = (adj.saturation ?? 100) / 100, h = (adj.hue ?? 0) / 360;
    const noB = b === 1, noC = c === 1, noS = s === 1, noH = h === 0;
    const anyBasic = !(noB && noC && noS && noH);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, otherFb()); gl.viewport(0, 0, W, H);
    gl.useProgram(progAdj);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cur().tex); gl.uniform1i(loc(progAdj, 'uSrc'), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, lutTex); gl.uniform1i(loc(progAdj, 'uLut'), 1);
    gl.uniform1i(loc(progAdj, 'uLev'), adj.levels ? 1 : 0);
    gl.uniform1i(loc(progAdj, 'uCur'), adj.curves ? 1 : 0);
    const hsl = adj.hsl;
    gl.uniform1i(loc(progAdj, 'uHsl'), hsl ? 1 : 0);
    gl.uniform3f(loc(progAdj, 'uHslP'), (hsl?.hueShift ?? 0) / 360, 1 + (hsl?.saturation ?? 0) / 100, (hsl?.lightness ?? 0) / 100);
    gl.uniform1i(loc(progAdj, 'uBC'), anyBasic && noS && noH ? 1 : 0);
    gl.uniform1i(loc(progAdj, 'uBas'), anyBasic && !(noS && noH) ? 1 : 0);
    gl.uniform4f(loc(progAdj, 'uBasP'), b, c, s, h);
    gl.uniform4i(loc(progAdj, 'uBasOn'), noB ? 1 : 0, noC ? 1 : 0, noS ? 1 : 0, noH ? 1 : 0);
    _quad(progAdj, false);
    gl.activeTexture(gl.TEXTURE0);
    curIsA = !curIsA; stale = 'full';
  }

  // 화면(기본 프레임버퍼)으로 내기 — 이 캔버스를 2D 캔버스에 drawImage 한다
  function present() {
    _presents++;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cur().tex);
    gl.useProgram(progCopy); gl.uniform1i(loc(progCopy, 'uSrc'), 0);
    _quad(progCopy, true);
  }

  function dispose() {
    _free();
    for (const e of _pairs.values()) for (const t of e.ts) { _resetFilter(t); texPool.release(t); }
    _pairs.clear(); _named.clear();
    if (lutTex) gl.deleteTexture(lutTex);
    if (_shTex) { gl.deleteTexture(_shTex); _shTex = null; _shRef = null; _shW = _shH = _shD = 0; }   // R54
    try { gl.deleteBuffer(vbuf); gl.deleteVertexArray(vao); gl.deleteProgram(progCopy); gl.deleteProgram(progBlend); gl.deleteProgram(progOver); gl.deleteProgram(progPost); gl.deleteProgram(progSmall); gl.deleteProgram(progAdj); } catch {}
  }
  // R42: 효과 재료 올리기(이름별 텍스처). 크기가 바뀔 때만 풀에서 다시 빌린다.
  //   같은 이름에 두 장을 두고 올릴 때마다 번갈아 쓴다(_named 에는 지금 쓸 한 장).
  const _pairs = new Map();   // name → { ts: [t0, t1], i }
  function _namedTex(name, w, h) {
    let e = _pairs.get(name);
    if (e && (e.ts[0].w !== w || e.ts[0].h !== h)) { for (const t of e.ts) { _resetFilter(t); texPool.release(t); } _pairs.delete(name); e = null; }
    if (!e) {
      const ts = [texPool.borrow(w, h), texPool.borrow(w, h)];
      for (const t of ts) { gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); }
      e = { ts, i: 0 };
      _pairs.set(name, e);
    }
    e.i ^= 1;
    const t = e.ts[e.i];
    _named.set(name, t);
    return t;
  }
  function _resetFilter(t) { gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); }
  function _put(name, src, w, h) {
    const t = _namedTex(name, w, h);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, src);
    _ups++;
    return t;
  }
  // 효과 재료 올리기: begin({ layer, cw, ch, grainTile, grainAlpha, grainT2 }) → small(qw, qh)?(빛 번짐 1/4 사본) → finish({ small, qw, qh, bloom }) → 손잡이
  let _fx = null;
  function effectBegin(job) {
    _put('fxL', job.layer, job.cw, job.ch);
    if (job.grainTile) _put('fxG', job.grainTile, job.grainTile.width, job.grainTile.height);
    _fx = { cw: job.cw, ch: job.ch, hasG: !!job.grainTile, grainAlpha: job.grainAlpha, t2: job.grainT2 ?? 256 };
  }
  // 입자감을 얹은 그림을 1/4 로(2D 캔버스 'low' 축소 = 가운데 2×2 평균) 줄여 작은 사본만 되읽는다.
  //   돌려주는 것: getImageData 만 되는 가짜 캔버스(곱하지 않은 RGBA) — blur.js blurToSmall 의 입력.
  let _smallBuf = null;
  function effectSmall(qw, qh) {
    const t = _namedTex('fxS', qw, qh);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    gl.viewport(0, 0, qw, qh);
    gl.disable(gl.BLEND);
    gl.useProgram(progSmall);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, _named.get('fxL').tex); gl.uniform1i(loc(progSmall, 'uL'), 1);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, (_fx.hasG ? _named.get('fxG') : _named.get('fxL')).tex); gl.uniform1i(loc(progSmall, 'uG'), 3);
    gl.uniform2i(loc(progSmall, 'uLSize'), _fx.cw, _fx.ch);
    gl.uniform1i(loc(progSmall, 'uHasG'), _fx.hasG ? 1 : 0);
    gl.uniform1f(loc(progSmall, 'uGrainA'), Math.round(Math.max(0, Math.min(1, _fx.grainAlpha)) * 255));
    gl.uniform1i(loc(progSmall, 'uT2'), _fx.t2);
    _quad(progSmall, false);
    const n = qw * qh * 4;
    if (!_smallBuf || _smallBuf.length < n) _smallBuf = new Uint8Array(n);
    const px = _smallBuf.subarray(0, n);
    gl.readPixels(0, 0, qw, qh, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.activeTexture(gl.TEXTURE0);
    // 2D 캔버스 getImageData 처럼 곱한 알파를 푼다
    const st = new Uint8ClampedArray(n);
    for (let i = 0; i < n; i += 4) {
      const a = px[i + 3];
      if (a === 255) { st[i] = px[i]; st[i + 1] = px[i + 1]; st[i + 2] = px[i + 2]; }
      else if (a > 0) { const k = 255 / a; st[i] = px[i] * k; st[i + 1] = px[i + 1] * k; st[i + 2] = px[i + 2] * k; }
      st[i + 3] = a;
    }
    const data = { data: st, width: qw, height: qh };
    return { width: qw, height: qh, getContext: () => ({ getImageData: () => data }) };
  }
  function effectFinish(job) {
    if (job.small) _put('fxQ', job.small, job.qw, job.qh);
    return { ..._fx, qw: job.qw, qh: job.qh, hasQ: !!job.small, bloom: job.bloom };
  }
  // o: { pad, wx, wy, alpha } — 효과 레이어 얹기(effect.js 의 drawImage(content, pad, pad, …, wx, wy, …)와 같은 자리)
  function effectPost(h, o) {
    _posts++;
    const A8 = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, otherFb()); gl.viewport(0, 0, W, H);
    gl.useProgram(progPost);
    const bindT = (unit, name, uni) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, (_named.get(name) ?? cur()).tex); gl.uniform1i(loc(progPost, uni), unit); };
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cur().tex); gl.uniform1i(loc(progPost, 'uBack'), 0);
    bindT(1, 'fxL', 'uL');
    bindT(2, h.hasQ ? 'fxQ' : 'fxL', 'uQ');
    bindT(3, h.hasG ? 'fxG' : 'fxL', 'uG');
    gl.uniform2i(loc(progPost, 'uOff'), o.pad - o.wx, o.pad - o.wy);
    gl.uniform2i(loc(progPost, 'uLSize'), h.cw, h.ch);
    gl.uniform2i(loc(progPost, 'uQSize'), Math.max(1, h.qw), Math.max(1, h.qh));
    gl.uniform1i(loc(progPost, 'uHasQ'), h.hasQ ? 1 : 0);
    gl.uniform1f(loc(progPost, 'uBloomA'), A8(h.bloom));
    gl.uniform1i(loc(progPost, 'uHasG'), h.hasG ? 1 : 0);
    gl.uniform1f(loc(progPost, 'uGrainA'), A8(h.grainAlpha));
    gl.uniform1i(loc(progPost, 'uT2'), h.t2);
    gl.uniform1f(loc(progPost, 'uAlpha'), A8(o.alpha));
    _quad(progPost, false);
    gl.activeTexture(gl.TEXTURE0);
    curIsA = !curIsA; stale = 'full';
  }

  // R48 3D 레이어 원근: plan = persp.js perspPlan 결과(F 캔버스 + 행렬 + 출력 범위), alpha = 불투명도(0..1).
  //   F 텍스처는 256 단위로 올린 크기로 빌린다(애니메이션 중 크기가 매 프레임 달라도 풀이 커지지 않게).
  // R54: 그림자 판(알파 맵) 텍스처 — 한 프레임의 그림자 목록을 한 번만 올린다(목록이 같으면 다시 올리지 않음).
  let _shTex = null, _shW = 0, _shH = 0, _shD = 0, _shRef = null;
  function _uploadShadows(casters) {
    if (casters === _shRef) return;
    const n = casters.length;
    const w = n ? casters[0].map.w : 1, h = n ? casters[0].map.h : 1, d = Math.max(1, n);
    if (!_shTex) _shTex = gl.createTexture();   // 한 번만 만든다(이후 크기가 커질 때만 다시 잡음)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, _shTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (w !== _shW || h !== _shH || d > _shD) {
      _shW = w; _shH = h; _shD = Math.max(d, _shD);
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R8, w, h, _shD, 0, gl.RED, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    for (let j = 0; j < n; j++) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, j, w, h, 1, gl.RED, gl.UNSIGNED_BYTE, casters[j].map.a);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    _shRef = casters; _ups += n;
  }
  const _KIND = { parallel: 0, point: 1, spot: 2 };
  function _setLight(light, N) {
    const p = progPersp;
    const lr = light?.lighter;
    if (!lr) { gl.uniform1i(loc(p, 'uLit'), 0); return; }
    if (lr.constant) { gl.uniform1i(loc(p, 'uLit'), 1); gl.uniform3f(loc(p, 'uLC'), lr.constant[0], lr.constant[1], lr.constant[2]); return; }
    const { lin, casters } = light;
    _uploadShadows(casters);
    gl.uniform1i(loc(p, 'uLit'), 2);
    gl.uniform3f(loc(p, 'uNq0'), N[0], N[1], N[2]);
    gl.uniform3f(loc(p, 'uNq1'), N[3], N[4], N[5]);
    gl.uniform3f(loc(p, 'uRX'), lin.X[0], lin.X[1], lin.X[2]);
    gl.uniform3f(loc(p, 'uRY'), lin.Y[0], lin.Y[1], lin.Y[2]);
    gl.uniform3f(loc(p, 'uRZ'), lin.Z[0], lin.Z[1], lin.Z[2]);
    gl.uniform3f(loc(p, 'uNrm'), lr.n[0], lr.n[1], lr.n[2]);
    gl.uniform3f(loc(p, 'uAmb'), lr.amb[0], lr.amb[1], lr.amb[2]);
    const Ls = lr.dirLights, nL = Ls.length;
    const K = new Int32Array(8), Msk = new Int32Array(8), rgb = new Float32Array(24), pos = new Float32Array(24), dir = new Float32Array(24), pp = new Float32Array(32);
    for (let i = 0; i < nL; i++) {
      const L = Ls[i];
      K[i] = _KIND[L.kind] ?? 0;
      rgb.set(L.rgb, i * 3);
      if (L.pos) pos.set(L.pos, i * 3);
      if (L.dir) dir.set(L.dir, i * 3);
      pp[i * 4] = L.cosOut ?? 0; pp[i * 4 + 1] = L.cosIn ?? 0; pp[i * 4 + 2] = L.dark ?? 0;
      let m = 0;
      for (const c of L.occ) { const j = casters.indexOf(c); if (j >= 0) m |= 1 << j; }
      Msk[i] = m;
    }
    gl.uniform1i(loc(p, 'uLN'), nL);
    gl.uniform1iv(loc(p, 'uLK'), K); gl.uniform1iv(loc(p, 'uLocc'), Msk);
    gl.uniform3fv(loc(p, 'uLrgb'), rgb); gl.uniform3fv(loc(p, 'uLpos'), pos); gl.uniform3fv(loc(p, 'uLdir'), dir);
    gl.uniform4fv(loc(p, 'uLp'), pp);
    const nC = casters.length;
    const c0 = new Float32Array(24), c1 = new Float32Array(24), c2 = new Float32Array(24), a0 = new Float32Array(24), a1 = new Float32Array(24), cm = new Float32Array(24);
    for (let j = 0; j < nC; j++) {
      const c = casters[j], l = c.lin, A = c.A, m = c.map;
      c0.set([l.X[2], l.Y[2], l.Z[2]], j * 3); c1.set([l.X[0], l.Y[0], l.Z[0]], j * 3); c2.set([l.X[1], l.Y[1], l.Z[1]], j * 3);
      a0.set([A[0], A[1], A[2]], j * 3); a1.set([A[3], A[4], A[5]], j * 3); cm.set([m.ox, m.oy, m.s], j * 3);
    }
    gl.uniform1i(loc(p, 'uCN'), nC);
    gl.uniform2i(loc(p, 'uShSize'), _shW, _shH);
    gl.uniform3fv(loc(p, 'uCc0'), c0); gl.uniform3fv(loc(p, 'uCc1'), c1); gl.uniform3fv(loc(p, 'uCc2'), c2);
    gl.uniform3fv(loc(p, 'uCA0'), a0); gl.uniform3fv(loc(p, 'uCA1'), a1); gl.uniform3fv(loc(p, 'uCm'), cm);
  }
  // R54: GPU 가 조명을 맡을 수 있는가(조명·그림자 판 각 8개까지)
  function perspLightOk(light) {
    const lr = light?.lighter;
    if (!lr || lr.constant) return true;
    return lr.dirLights.length <= 8 && (light.casters?.length ?? 0) <= 8;
  }

  function persp(plan, alpha, light = null) {
    const { F, fw, fh, fx0, fy0, M, N, Wrow, ox0, oy0, ox1, oy1 } = plan;
    if (!_shTex) _uploadShadows([]);   // R54: 그림자 판 자리(1×1)를 처음 한 번 — 조명이 없어도 셰이더 표본기가 비지 않게
    const bw = Math.ceil(fw / 256) * 256, bh = Math.ceil(fh / 256) * 256;
    const ft = texPool.borrow(bw, bh);
    gl.bindTexture(gl.TEXTURE_2D, ft.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);   // 곱하지 않은 값(getImageData 와 같게)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, F);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    _ups++; _persps++;
    drawInto([ox0, oy0, ox1, oy1], (back) => {
      gl.disable(gl.BLEND);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(ox0, oy0, ox1 - ox0, oy1 - oy0);
      gl.useProgram(progPersp);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, back); gl.uniform1i(loc(progPersp, 'uBack'), 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, ft.tex); gl.uniform1i(loc(progPersp, 'uF'), 1);
      gl.uniform2i(loc(progPersp, 'uFSize'), fw, fh);
      gl.uniform3f(loc(progPersp, 'uM0'), M[0], M[1], M[2]);
      gl.uniform3f(loc(progPersp, 'uM1'), M[3], M[4], M[5]);
      gl.uniform3f(loc(progPersp, 'uM2'), M[6], M[7], M[8]);
      gl.uniform3f(loc(progPersp, 'uN2'), N[6], N[7], N[8]);
      gl.uniform3f(loc(progPersp, 'uWr'), Wrow[0], Wrow[1], Wrow[2]);
      gl.uniform2f(loc(progPersp, 'uOf'), fx0, fy0);   // R50: 판 원점(정수)
      gl.uniform1f(loc(progPersp, 'uAlpha'), Math.round(Math.max(0, Math.min(1, alpha)) * 255));
      _setLight(light, N);   // R54
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D_ARRAY, _shTex); gl.uniform1i(loc(progPersp, 'uSh'), 2);
      _quad(progPersp, false);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      gl.disable(gl.SCISSOR_TEST);
      gl.activeTexture(gl.TEXTURE0);
    });
    texPool.release(ft);
  }

  // 시간 재기 전용: 앞선 GPU 명령이 끝날 때까지 기다린다(1픽셀 읽기). 결과 픽셀은 바뀌지 않는다.
  const _px = new Uint8Array(4);
  function sync() { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, _px); }
  function stats() { return { uploads: _ups, adjusts: _adj, blends: _blends, presents: _presents, posts: _posts, persps: _persps }; }
  return { begin, drawInto, effectBegin, effectSmall, effectFinish, effectPost, compositeCanvas, replaceFromCanvas, persp, perspLightOk, adjust, present, sync, stats, dispose, size: () => [W, H] };
}
