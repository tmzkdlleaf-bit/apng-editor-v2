// 3D 레이어(R45) — 값 읽기와 원근 수학. DOM 없음.
//
//   3D 를 켠 레이어(layer.threeD)는 2D 변형(위치·크기·회전·부모)을 그대로 쓴 '평평한 판'을,
//   판의 기준점(앵커 위치 P)을 중심으로 Y축 → X축 순서로 돌리고 깊이 z 만큼 밀어 원근으로 본다.
//     X회전 + : 위쪽이 화면 안쪽(뒤)으로 넘어감
//     Y회전 + : 오른쪽이 화면 안쪽(뒤)으로 돌아감
//     Z(깊이) + : 화면 안쪽(멀어져 작아짐)
//   시점(R45 기본 카메라): 문서 가운데 C 에서 정면, 초점 거리 d = 문서 너비 × FOCAL_K
//     (애프터 이펙트 기본 50mm 와 같은 화각 39.6°). z = 0 인 점은 2D 와 같은 자리에 보인다.
//
//   eval3D(doc, layer, f) → null | { z, rx, ry }   (3D 가 꺼져 있으면 null)
//   planeHomography(P, t3, C, d) → 3×3 행렬(행 우선 9개) : 판 위 점 q(문서) → 화면 점 p(문서, 동차)
//   planeDepthRow(P, t3, d) → [a, b, c] : 판 위 점 q 에서 w = a·qx + b·qy + c (> 0 이면 카메라 앞)
import { evalProp } from './prop.js';
import { hasExpr, runExpr } from './expr.js';
import { exprCtx } from './evaluate.js';

export const FOCAL_K = 1.3889;   // d = 너비 × 1.3889 = (너비/2) / tan(19.8°)
export const THREE_D_TYPES = new Set(['image', 'anim', 'text', 'shape']);
export const THREE_D_KEYS = ['z', 'rotationX', 'rotationY'];

export function is3D(layer) { return !!(layer && layer.threeD && THREE_D_TYPES.has(layer.type)); }

export function eval3D(doc, layer, f) {
  if (!is3D(layer)) return null;
  const tr = layer.transform ?? {};
  const out = {};
  for (const k of THREE_D_KEYS) {
    const prop = tr[k];
    let v = prop ? Number(evalProp(prop, f)) || 0 : 0;
    if (hasExpr(prop)) v = runExpr(prop, v, exprCtx(doc, layer.id, `transform.${k}`, f, null, prop));
    out[k] = v;
  }
  return { z: out.z, rx: out.rotationX, ry: out.rotationY };
}

export function focalLength(doc) { return Math.max(1, (doc?.meta?.width ?? 1) * FOCAL_K); }

// 판 위 점의 3D 좌표 성분(q 에 대한 1차식 계수). P = 판 기준점(문서), t3 = { z, rx, ry }(도).
function _lin(P, t3) {
  const ax = (t3.rx ?? 0) * Math.PI / 180, ay = (t3.ry ?? 0) * Math.PI / 180;
  const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay);
  // dx = qx − Px, dy = qy − Py
  //   X3 = Px + cy·dx
  //   Y3 = Py + cx·dy + sx·sy·dx
  //   Z3 = z  + cx·sy·dx − sx·dy
  const X = [cy, 0, P.x - cy * P.x];
  const Y = [sx * sy, cx, P.y - sx * sy * P.x - cx * P.y];
  const Z = [cx * sy, -sx, (t3.z ?? 0) - cx * sy * P.x + sx * P.y];
  return { X, Y, Z };
}

export function planeDepthRow(P, t3, d) {
  const { Z } = _lin(P, t3);
  return [Z[0] / d, Z[1] / d, (d + Z[2]) / d];
}

export function planeHomography(P, t3, C, d) {
  const { X, Y } = _lin(P, t3);
  const Wr = planeDepthRow(P, t3, d);
  // p = C + (X3 − C) / w  →  동차 (X3 − C + C·w, Y3 − C + C·w, w)
  return [
    X[0] + C.x * Wr[0], X[1] + C.x * Wr[1], X[2] - C.x + C.x * Wr[2],
    Y[0] + C.y * Wr[0], Y[1] + C.y * Wr[1], Y[2] - C.y + C.y * Wr[2],
    Wr[0], Wr[1], Wr[2],
  ];
}

// ── 3×3 행렬 도구(행 우선) ────────────────────────────
export function mul3(A, B) {
  const o = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
  return o;
}
export function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), Cc = d * h - e * g;
  const det = a * A + b * B + c * Cc;
  if (!det || !Number.isFinite(det)) return null;
  const k = 1 / det;
  return [
    A * k, -(b * i - c * h) * k, (b * f - c * e) * k,
    B * k, (a * i - c * g) * k, -(a * f - c * d) * k,
    Cc * k, -(a * h - b * g) * k, (a * e - b * d) * k,
  ];
}
export function apply3(M, x, y) {
  const w = M[6] * x + M[7] * y + M[8];
  return { x: (M[0] * x + M[1] * y + M[2]) / w, y: (M[3] * x + M[4] * y + M[5]) / w, w };
}
// 2D 캔버스 DOMMatrix(a,b,c,d,e,f) → 3×3
export function fromAffine(m) { return [m.a, m.c, m.e, m.b, m.d, m.f, 0, 0, 1]; }
