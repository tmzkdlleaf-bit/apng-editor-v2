// 3D 조명 계산(R49, CPU 기준) — persp.js 가 출력 픽셀마다 부른다. DOM 없음.
//   판 위 점의 세계 좌표 X 에서 밝기(r, g, b 곱하는 값)를 낸다. 그림자는 다른 판(그림자 드리우는 3D 레이어)이
//   X 와 조명 사이를 가리는지 그 판의 평평한 그림(알파)에서 읽는다.
//
//   lin = 받는 판의 1차식 { X, Y, Z }(three-d.js planeLin): 세계 = (X0·qx + X1·qy + X2, …)
//   casters = [{ id, lin, A(문서 → 출력 픽셀 3×3), map: { a(알파 Uint8Array), w, h, ox, oy, s } }]
//     map 좌표 = (출력 픽셀 − (ox, oy)) × s

const _cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const _dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// 판 그림자 맵에서 알파(0..1) 쌍선형
function _alphaAt(map, x, y) {
  const sx = x - 0.5, sy = y - 0.5;
  const x0 = Math.floor(sx), y0 = Math.floor(sy);
  const tx = sx - x0, ty = sy - y0;
  const { a, w, h } = map;
  const g = (xx, yy) => (xx < 0 || yy < 0 || xx >= w || yy >= h) ? 0 : a[yy * w + xx];
  const v = (g(x0, y0) * (1 - tx) + g(x0 + 1, y0) * tx) * (1 - ty) + (g(x0, y0 + 1) * (1 - tx) + g(x0 + 1, y0 + 1) * tx) * ty;
  return v / 255;
}

// 점 X 에서 조명 쪽으로(d) 가는 선이 caster 판과 만나는 곳의 알파. pointLight 면 0 < s < 1 사이만.
function _occlusion(c, X, d, pointLight) {
  const { lin } = c;
  const c1 = [lin.X[0], lin.Y[0], lin.Z[0]], c2 = [lin.X[1], lin.Y[1], lin.Z[1]];
  const rhs = [X[0] - lin.X[2], X[1] - lin.Y[2], X[2] - lin.Z[2]];
  const nd = [-d[0], -d[1], -d[2]];
  const det = _dot(c1, _cross(c2, nd));
  if (Math.abs(det) < 1e-12) return 0;
  const s = _dot(c1, _cross(c2, rhs)) / det;
  if (!(s > 1e-6) || (pointLight && !(s < 1 - 1e-6))) return 0;
  const qx = _dot(rhs, _cross(c2, nd)) / det;
  const qy = _dot(c1, _cross(rhs, nd)) / det;
  const A = c.A, m = c.map;
  const ox = A[0] * qx + A[1] * qy + A[2], oy = A[3] * qx + A[4] * qy + A[5];
  return _alphaAt(m, (ox - m.ox) * m.s, (oy - m.oy) * m.s);
}

// 밝기 계산기를 만든다. 돌려주는 것: { constant: [r,g,b] } (점마다 같음) 또는 { at(X) → [r,g,b] }.
export function makeLighter({ lights, lin, eye, casters = [], selfId = null, accept = true }) {
  const c1 = [lin.X[0], lin.Y[0], lin.Z[0]], c2 = [lin.X[1], lin.Y[1], lin.Z[1]];
  let n = _cross(c1, c2);
  const nl = Math.hypot(n[0], n[1], n[2]) || 1;
  n = [n[0] / nl, n[1] / nl, n[2] / nl];
  const X0 = [lin.X[2], lin.Y[2], lin.Z[2]];
  if (_dot(n, [eye[0] - X0[0], eye[1] - X0[1], eye[2] - X0[2]]) < 0) n = [-n[0], -n[1], -n[2]];   // 카메라 쪽 면
  const amb = [0, 0, 0];
  const dirLights = [];
  for (const L of lights) {
    if (L.kind === 'ambient') { amb[0] += L.rgb[0]; amb[1] += L.rgb[1]; amb[2] += L.rgb[2]; continue; }
    const occ = (accept && L.cast) ? casters.filter((c) => c.id !== selfId) : [];
    dirLights.push({ ...L, occ });
  }
  const varying = dirLights.some((L) => L.kind !== 'parallel' || L.occ.length);
  const parallelPart = (L) => {
    const k = Math.max(0, -_dot(n, L.dir));
    return [L.rgb[0] * k, L.rgb[1] * k, L.rgb[2] * k];
  };
  if (!varying) {
    const r = [...amb];
    for (const L of dirLights) { const p = parallelPart(L); r[0] += p[0]; r[1] += p[1]; r[2] += p[2]; }
    return { constant: r };
  }
  return {
    // R54: GPU 셰이더가 같은 식을 돌리도록 넘기는 값(법선·주변광·조명 목록). CPU 계산에는 쓰지 않는다.
    n, amb, dirLights,
    at(X) {
      const r = [amb[0], amb[1], amb[2]];
      for (const L of dirLights) {
        let toL, k;
        if (L.kind === 'parallel') { toL = [-L.dir[0], -L.dir[1], -L.dir[2]]; k = Math.max(0, _dot(n, toL)); }
        else {
          const v = [L.pos[0] - X[0], L.pos[1] - X[1], L.pos[2] - X[2]];
          const len = Math.hypot(v[0], v[1], v[2]) || 1;
          const u = [v[0] / len, v[1] / len, v[2] / len];
          k = Math.max(0, _dot(n, u));
          if (L.kind === 'spot' && k > 0) {
            const c = -_dot(u, L.dir);   // 빛 방향과 이 점으로 가는 방향의 사잇각 코사인
            if (c <= L.cosOut) k = 0;
            else if (c < L.cosIn) { const t = (c - L.cosOut) / (L.cosIn - L.cosOut); k *= t * t * (3 - 2 * t); }
          }
          toL = v;
        }
        if (k <= 0) continue;
        if (L.occ.length) {
          let lit = 1;
          for (const c of L.occ) { const a = _occlusion(c, X, toL, L.kind !== 'parallel'); if (a > 0) lit *= 1 - L.dark * a; if (lit <= 0) break; }
          k *= lit;
        }
        r[0] += L.rgb[0] * k; r[1] += L.rgb[1] * k; r[2] += L.rgb[2] * k;
      }
      return r;
    },
  };
}
