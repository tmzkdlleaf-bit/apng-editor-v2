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
// R47: 그룹도 3D 를 켤 수 있다 — 그룹 자신은 판으로 그리지 않고, 깊이·회전을 안의 3D 레이어에 물려준다.
export const THREE_D_TYPES = new Set(['image', 'anim', 'text', 'shape', 'group']);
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

// ── 3D 카메라(R46) ─────────────────────────────────────────
//   doc.camera3d = { on, px, py, pz, tx, ty, tz, fov }  (위치 P·바라보는 점 T 는 문서 좌표, z 는 화면 안쪽 +, fov = 가로 화각°)
//   꺼져 있으면 기본 시점(가운데 정면, 초점 = 너비 × FOCAL_K) — R45 와 같다.
export const CAM3D_KEYS = ['px', 'py', 'pz', 'tx', 'ty', 'tz', 'fov'];
export const DEFAULT_FOV = 2 * Math.atan(0.5 / FOCAL_K) * 180 / Math.PI;   // ≈ 39.6°

// 카메라를 켤 때 넣는 처음 값(지금 문서 크기의 기본 시점과 같은 자리)
export function defaultCamera3DValues(doc) {
  const W = doc?.meta?.width ?? 1, H = doc?.meta?.height ?? 1;
  return { px: W / 2, py: H / 2, pz: -focalLength(doc), tx: W / 2, ty: H / 2, tz: 0, fov: DEFAULT_FOV };
}

export function camera3DOn(doc) { return !!doc?.camera3d?.on; }

export function evalCamera3D(doc, f) {
  const cam = doc?.camera3d;
  if (!cam || !cam.on) return null;
  const def = defaultCamera3DValues(doc);
  const out = {};
  for (const k of CAM3D_KEYS) {
    const prop = cam[k];
    let v = prop ? Number(evalProp(prop, f)) : def[k];
    if (!Number.isFinite(v)) v = def[k];
    if (hasExpr(prop)) v = runExpr(prop, v, exprCtx(doc, null, `camera3d.${k}`, f, null, prop));
    out[k] = v;
  }
  return out;
}

const _norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : null; };
const _cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// 시점: { E(눈), r(화면 오른쪽), u(화면 아래), fw(앞), focal, C(화면 가운데, 문서) }
export function viewFor(doc, f) {
  const W = doc?.meta?.width ?? 1, H = doc?.meta?.height ?? 1;
  const C = { x: W / 2, y: H / 2 };
  const c = evalCamera3D(doc, f);
  if (!c) {
    const d = focalLength(doc);
    return { E: [C.x, C.y, -d], r: [1, 0, 0], u: [0, 1, 0], fw: [0, 0, 1], focal: d, C };
  }
  let fw = _norm([c.tx - c.px, c.ty - c.py, c.tz - c.pz]) ?? [0, 0, 1];
  // 화면 아래 = 세계 +y 를 기준으로(바로 위·아래를 보면 x 축으로 대신)
  let r = _norm(_cross([0, 1, 0], fw)) ?? [1, 0, 0];
  const u = _cross(fw, r);
  const fov = Math.min(170, Math.max(1, c.fov));
  const focal = (W / 2) / Math.tan(fov * Math.PI / 360);
  return { E: [c.px, c.py, c.pz], r, u, fw, focal, C };
}

// 기본 시점(가운데 정면, 초점 = 너비 × FOCAL_K)과 같은가 — 같고 판이 평평하면 2D 경로로 그려도 픽셀이 같다.
export function isDefaultView(view, doc) {
  const d = focalLength(doc), W = doc?.meta?.width ?? 1, H = doc?.meta?.height ?? 1;
  const eq = (a, b) => Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b));
  return eq(view.E[0], W / 2) && eq(view.E[1], H / 2) && eq(view.E[2], -d) && eq(view.focal, d)
    && eq(view.fw[2], 1) && eq(view.r[0], 1) && eq(view.u[1], 1);
}

// 판 위 점 q 의 3D 좌표 성분(q 에 대한 1차식 계수). P = 판 기준점(문서), t3 = { z, rx, ry }(도).
// R49: 판의 1차식(세계 좌표 = X·(qx, qy, 1) …) — 조명·그림자 계산용
export function planeLin(P, t3) { return _lin(P, t3); }

function _lin(P, t3) {
  // R47: 부모(3D 그룹·따라가는 3D 대상)를 합친 일반 아핀 { aff: { M, t } } — X3 = M·(qx, qy, 0) + t
  if (t3.aff) {
    const { M, t } = t3.aff;
    return { X: [M[0], M[1], t[0]], Y: [M[3], M[4], t[1]], Z: [M[6], M[7], t[2]] };
  }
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

// 카메라 좌표(오른쪽·아래·앞) 성분의 1차식: v = (X − E)·축
function _camLin(P, t3, view) {
  const { X, Y, Z } = _lin(P, t3);
  const dot = (ax) => [
    X[0] * ax[0] + Y[0] * ax[1] + Z[0] * ax[2],
    X[1] * ax[0] + Y[1] * ax[1] + Z[1] * ax[2],
    (X[2] - view.E[0]) * ax[0] + (Y[2] - view.E[1]) * ax[1] + (Z[2] - view.E[2]) * ax[2],
  ];
  return { cr: dot(view.r), cu: dot(view.u), cf: dot(view.fw) };
}

// 판 위 점 q 에서 w = a·qx + b·qy + c (> 0 이면 카메라 앞). view 없으면(R45 호출) 기본 시점.
export function planeDepthRow(P, t3, viewOrD) {
  const view = typeof viewOrD === 'number' ? _defaultView(viewOrD) : viewOrD;
  const { cf } = _camLin(P, t3, view);
  return [cf[0] / view.focal, cf[1] / view.focal, cf[2] / view.focal];
}

// 판 위 점 q(문서) → 화면 점 p(문서, 동차).  p = C + (오른쪽, 아래) × focal / 앞
export function planeHomography(P, t3, C, viewOrD) {
  const view = typeof viewOrD === 'number' ? _defaultView(viewOrD, C) : viewOrD;
  const { cr, cu, cf } = _camLin(P, t3, view);
  const k = 1 / view.focal;
  const Cx = view.C.x, Cy = view.C.y;
  return [
    cr[0] + Cx * cf[0] * k, cr[1] + Cx * cf[1] * k, cr[2] + Cx * cf[2] * k,
    cu[0] + Cy * cf[0] * k, cu[1] + Cy * cf[1] * k, cu[2] + Cy * cf[2] * k,
    cf[0] * k, cf[1] * k, cf[2] * k,
  ];
}
// 예전 호출(초점 거리 숫자)용 기본 시점 — C 가 없으면 원점 기준이라 깊이 행에만 쓴다.
function _defaultView(d, C = { x: 0, y: 0 }) { return { E: [C.x, C.y, -d], r: [1, 0, 0], u: [0, 1, 0], fw: [0, 0, 1], focal: d, C }; }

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

// ── 궤도 도구 수학(R46) ─────────────────────────────────────
//   cam = { px, py, pz, tx, ty, tz, fov } (지금 값), dx·dy = 끈 거리(문서 픽셀), W = 문서 너비. 새 값 묶음을 돌려준다.
//   orbit: 바라보는 점을 중심으로 돈다(가로 끌기 = 좌우로 돌기, 세로 끌기 = 위아래로 돌기, 위아래는 ±85°까지).
//   pan:   위치와 바라보는 점을 같이 옮긴다(끈 쪽으로 그림이 따라 움직임).
//   dolly: 바라보는 점 쪽으로 다가가거나 멀어진다(아래로 끌면 다가감). 거리는 1 이상.
export const ORBIT_DEG_PER_PX = 0.4;
export const DOLLY_PER_PX = 0.005;

function _camAxes(cam) {
  const fw = _norm([cam.tx - cam.px, cam.ty - cam.py, cam.tz - cam.pz]) ?? [0, 0, 1];
  const r = _norm(_cross([0, 1, 0], fw)) ?? [1, 0, 0];
  return { fw, r, u: _cross(fw, r) };
}

export function orbitCamera(cam, dx, dy, mode, W) {
  const vx = cam.px - cam.tx, vy = cam.py - cam.ty, vz = cam.pz - cam.tz;
  const dist = Math.max(1e-6, Math.hypot(vx, vy, vz));
  if (mode === 'pan') {
    const { r, u } = _camAxes(cam);
    const focal = (W / 2) / Math.tan(Math.min(170, Math.max(1, cam.fov)) * Math.PI / 360);
    const k = dist / focal;                       // 바라보는 점 거리에서 화면 1픽셀 = 세계 k 픽셀
    const mx = -(r[0] * dx + u[0] * dy) * k, my = -(r[1] * dx + u[1] * dy) * k, mz = -(r[2] * dx + u[2] * dy) * k;
    return { ...cam, px: cam.px + mx, py: cam.py + my, pz: cam.pz + mz, tx: cam.tx + mx, ty: cam.ty + my, tz: cam.tz + mz };
  }
  if (mode === 'dolly') {
    const nd = Math.max(1, dist * Math.exp(-dy * DOLLY_PER_PX));
    const s = nd / dist;
    return { ...cam, px: cam.tx + vx * s, py: cam.ty + vy * s, pz: cam.tz + vz * s };
  }
  // orbit: yaw = 가로각(0 = 정면 앞쪽 −z), pitch = 위로 올라간 각(+ = 카메라가 위, 즉 y 가 작아짐)
  const yaw0 = Math.atan2(vx, -vz);
  const pitch0 = Math.atan2(-vy, Math.hypot(vx, vz));
  const yaw = yaw0 - dx * ORBIT_DEG_PER_PX * Math.PI / 180;
  const lim = 85 * Math.PI / 180;
  const pitch = Math.max(-lim, Math.min(lim, pitch0 + dy * ORBIT_DEG_PER_PX * Math.PI / 180));
  const cp = Math.cos(pitch);
  return {
    ...cam,
    px: cam.tx + dist * Math.sin(yaw) * cp,
    py: cam.ty - dist * Math.sin(pitch),
    pz: cam.tz - dist * Math.cos(yaw) * cp,
  };
}


// ── 3D 공간 규칙(R47): 깊이 순서 · 3D 부모 ───────────────────────
//   doc.camera3d.space3d !== false 일 때만 적용한다(R47 전에 3D 레이어가 있던 파일은 migrate 가 false 로 둔다).
export function space3DOn(doc) { return doc?.camera3d?.space3d !== false; }

// 회전 행렬 R = Rx · Ry (행 우선 9개). 판 점 (dx, dy, dz) 를 Y축 → X축 순서로 돌린다(_lin 과 같은 규칙).
export function rot3(t3) {
  const ax = (t3.rx ?? 0) * Math.PI / 180, ay = (t3.ry ?? 0) * Math.PI / 180;
  const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay);
  return [cy, 0, -sy, sx * sy, cx, sx * cy, cx * sy, -sx, cx * cy];
}

export const AFF_ID = Object.freeze({ M: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] });

// 한 판의 자기 변환: 평평한 점 v=(x, y, z) → (Px, Py, z판) + R·(v − (Px, Py, 0))
export function localAff(P, t3) {
  const M = rot3(t3);
  const t = [
    P.x - (M[0] * P.x + M[1] * P.y),
    P.y - (M[3] * P.x + M[4] * P.y),
    (t3.z ?? 0) - (M[6] * P.x + M[7] * P.y),
  ];
  return { M, t };
}

// outer ∘ inner (inner 를 먼저 적용)
export function composeAff(outer, inner) {
  if (!outer) return inner;
  if (!inner) return outer;
  const M = mul3(outer.M, inner.M);
  const a = outer.M, b = inner.t;
  return { M, t: [
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + outer.t[0],
    a[3] * b[0] + a[4] * b[1] + a[5] * b[2] + outer.t[1],
    a[6] * b[0] + a[7] * b[1] + a[8] * b[2] + outer.t[2],
  ] };
}

export function affPoint(aff, x, y, z = 0) {
  const { M, t } = aff;
  return [M[0] * x + M[1] * y + M[2] * z + t[0], M[3] * x + M[4] * y + M[5] * z + t[1], M[6] * x + M[7] * y + M[8] * z + t[2]];
}

export function isIdentityAff(a) {
  if (!a) return true;
  const I = AFF_ID.M;
  for (let i = 0; i < 9; i++) if (Math.abs(a.M[i] - I[i]) > 1e-12) return false;
  return Math.abs(a.t[0]) < 1e-9 && Math.abs(a.t[1]) < 1e-9 && Math.abs(a.t[2]) < 1e-9;
}

// 세계 점의 카메라 앞쪽 거리(클수록 멀다)
export function viewDepth(view, X) {
  return (X[0] - view.E[0]) * view.fw[0] + (X[1] - view.E[1]) * view.fw[1] + (X[2] - view.E[2]) * view.fw[2];
}
