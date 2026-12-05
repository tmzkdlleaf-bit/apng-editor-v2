// 3D 레이어 원근 그리기(R45, CPU 기준). DOM 없음 — 캔버스는 풀에서 빌린다.
//
//   1) 레이어를 2D 그대로 '평평한 판' F 에 그린다(출력 캔버스와 같은 픽셀 좌표, 필요한 범위만 F 원점만큼 옮김).
//   2) 출력 픽셀마다 거꾸로 F 의 어느 점인지 계산(원근 = 3×3 행렬)해 쌍선형으로 읽는다(미리 곱한 알파로 섞음).
//   3) 결과를 불투명도·섞기 모드로 출력에 얹는다.
//
//   A = 문서 → 출력 픽셀(아핀: 캔버스 변형 × 렌더 배율 × 화면 카메라), H = 판 → 화면(문서, 원근)
//   출력 픽셀 o 의 판 위 점(F 픽셀) = A · H⁻¹ · A⁻¹ · o,  카메라 앞인지: (판 깊이 행 · H⁻¹ · A⁻¹ · o) / 동차 z > 0
import { planeHomography, planeDepthRow, viewFor, mul3, inv3, apply3 } from '../anim/three-d.js';
import { blendToComposite } from './blend.js';

const MAX_F = 2;   // 평평한 판 F 는 출력의 가로·세로 2배까지만(지평선 근처가 끝없이 커지는 것 막기)

// 원근 준비(R48 에서 CPU·GPU 가 나눠 쓰게 떼어 냄): 행렬, F 범위, F 에 평평하게 그리기, 그려질 출력 범위.
//   돌려주는 것: { F, fw, fh, fx0, fy0, M, N, Wrow, ox0, oy0, ox1, oy1 } | null(그릴 것 없음). F 는 호출한 쪽이 풀에 돌려준다.
export function perspPlan(outputCtx, opts) {
  const { doc, P, t3, A, drawFlat, pool } = opts;
  const view = opts.view ?? viewFor(doc, 0);   // R46: 3D 카메라 시점(없으면 기본 시점)
  const canvas = outputCtx.canvas;
  const W = canvas.width, Hh = canvas.height;
  const Hm = planeHomography(P, t3, view.C, view);
  const Hinv = inv3(Hm), Ainv = inv3(A);
  if (!Hinv || !Ainv) return null;
  const N = mul3(Hinv, Ainv);                 // 출력 픽셀 → 판 위 점(문서, 동차)
  const M = mul3(A, N);                       // 출력 픽셀 → F 픽셀(동차)
  const Dr = planeDepthRow(P, t3, view);
  const Wrow = [                              // 출력 픽셀 → 깊이 w(동차; 나누기 전)
    Dr[0] * N[0] + Dr[1] * N[3] + Dr[2] * N[6],
    Dr[0] * N[1] + Dr[1] * N[4] + Dr[2] * N[7],
    Dr[0] * N[2] + Dr[1] * N[5] + Dr[2] * N[8],
  ];
  const front = (x, y) => {
    const qz = N[6] * x + N[7] * y + N[8];
    const w = Wrow[0] * x + Wrow[1] * y + Wrow[2];
    return qz !== 0 && w / qz > 1e-3;
  };

  // F 범위: 출력 네 모서리(카메라 앞인 것)를 거꾸로 옮긴 범위 ∪ 출력 범위, 출력의 2배 안으로 자름
  let fx0 = Infinity, fy0 = Infinity, fx1 = -Infinity, fy1 = -Infinity;
  let anyBehind = false;
  for (const [x, y] of [[0, 0], [W, 0], [0, Hh], [W, Hh]]) {
    if (!front(x, y)) { anyBehind = true; continue; }
    const s = apply3(M, x, y);
    fx0 = Math.min(fx0, s.x); fy0 = Math.min(fy0, s.y); fx1 = Math.max(fx1, s.x); fy1 = Math.max(fy1, s.y);
  }
  if (!Number.isFinite(fx0)) { fx0 = 0; fy0 = 0; fx1 = W; fy1 = Hh; }
  if (anyBehind) { fx0 = Math.min(fx0, -W * (MAX_F - 1) / 2); fx1 = Math.max(fx1, W + W * (MAX_F - 1) / 2); fy0 = Math.min(fy0, -Hh * (MAX_F - 1) / 2); fy1 = Math.max(fy1, Hh + Hh * (MAX_F - 1) / 2); }
  const capX = W * (MAX_F - 1) / 2, capY = Hh * (MAX_F - 1) / 2;
  fx0 = Math.floor(Math.max(-capX, fx0)); fy0 = Math.floor(Math.max(-capY, fy0));
  fx1 = Math.ceil(Math.min(W + capX, fx1)); fy1 = Math.ceil(Math.min(Hh + capY, fy1));
  // R50: 평평한 그림이 차지하는 범위를 알면 그 안으로만(그 밖은 어차피 투명 — 결과 같음, 그리기·읽기·올리기가 줄어든다)
  const fr = opts.flatRect;
  if (fr) {
    fx0 = Math.max(fx0, fr.x0); fy0 = Math.max(fy0, fr.y0); fx1 = Math.min(fx1, fr.x1); fy1 = Math.min(fy1, fr.y1);
    if (fx1 <= fx0 || fy1 <= fy0) return null;
  }
  const fw = Math.max(1, fx1 - fx0), fh = Math.max(1, fy1 - fy0);

  // 그려질 출력 범위: F 사각형(그림이 있을 수 있는 곳)을 화면으로 옮긴 범위. 카메라 뒤가 섞이면 출력 전체.
  const G = inv3(M);
  let ox0 = 0, oy0 = 0, ox1 = W, oy1 = Hh;
  if (G) {
    const pts = [[fx0, fy0], [fx1, fy0], [fx0, fy1], [fx1, fy1]].map(([x, y]) => apply3(G, x, y));
    if (pts.every((p) => p.w > 0 && Number.isFinite(p.x) && Number.isFinite(p.y))) {
      ox0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.x)))); oy0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.y))));
      ox1 = Math.min(W, Math.ceil(Math.max(...pts.map((p) => p.x)))); oy1 = Math.min(Hh, Math.ceil(Math.max(...pts.map((p) => p.y))));
    }
  }
  if (ox1 - ox0 <= 0 || oy1 - oy0 <= 0) return null;

  const F = pool.borrow(fw, fh);
  const fc = F.getContext('2d');
  const T = outputCtx.getTransform();
  fc.setTransform(T.a, T.b, T.c, T.d, T.e - fx0, T.f - fy0);
  fc.globalAlpha = 1; fc.globalCompositeOperation = 'source-over';
  drawFlat(fc);
  fc.setTransform(1, 0, 0, 1, 0, 0);
  return { F, fw, fh, fx0, fy0, M, N, Wrow, ox0, oy0, ox1, oy1 };
}

// drawFlat(fctx): F 에 레이어를 2D 로 그리는 함수(fctx 는 이미 '출력 픽셀 − F 원점' 변형이 걸려 있음, 불투명도 1·보통 섞기)
//   R48: opts.gpu(plan, alpha) 가 있으면 F 만 만들고 샘플링·얹기는 GPU 에 맡긴다(true 를 돌려주면 끝).
export function drawPerspective(outputCtx, opts) {
  const { alpha, blend, pool } = opts;
  const plan = perspPlan(outputCtx, opts);
  if (!plan) return;
  if (opts.gpu) {
    let done = false;
    try { done = opts.gpu(plan, alpha); } finally { if (done) pool.release(plan.F); }
    if (done) return;
  }
  const { F, fw, fh, fx0, fy0, M, N, Wrow, ox0, oy0, ox1, oy1 } = plan;
  const src = F.getContext('2d').getImageData(0, 0, fw, fh).data;
  const ow = ox1 - ox0, oh = oy1 - oy0;

  const O = pool.borrow(ow, oh);
  const oc = O.getContext('2d');
  const img = oc.createImageData(ow, oh);
  const dst = img.data;
  let any = false;
  // 한 줄 안에서는 분자·분모가 x 에 대해 1차식 → 더하기로만 나아간다.
  const m0 = M[0], m3 = M[3], m6 = M[6], n6 = N[6], w0 = Wrow[0];
  // R49: 조명 — 밝기를 곱한다(조명이 없으면 opts.lighter 없음 = 예전 그대로).
  const lighter = opts.lighter ?? null, lin = opts.lin ?? null;
  const LC = lighter?.constant ?? null, LA = (lighter && !LC) ? lighter.at : null;
  const n0 = N[0], n3 = N[3];
  const _light = (o, nqx, nqy, qz) => {
    let r;
    if (LC) r = LC;
    else {
      const qx = nqx / qz, qy = nqy / qz;
      r = LA([lin.X[0] * qx + lin.X[1] * qy + lin.X[2], lin.Y[0] * qx + lin.Y[1] * qy + lin.Y[2], lin.Z[0] * qx + lin.Z[1] * qy + lin.Z[2]]);
    }
    dst[o] = dst[o] * r[0]; dst[o + 1] = dst[o + 1] * r[1]; dst[o + 2] = dst[o + 2] * r[2];
  };
  // R50: 픽셀마다 식을 바로 계산하고(더해 가기 아님), 판 위치는 정수로만 뺀다 — 판·출력 범위를 어떻게 잡아도 같은 값.
  const m1 = M[1], m2 = M[2], m4 = M[4], m5 = M[5], m7 = M[7], m8 = M[8];
  const n1 = N[1], n2 = N[2], n4 = N[4], n5 = N[5], n7 = N[7], n8 = N[8];
  const w1 = Wrow[1], w2 = Wrow[2];
  for (let y = 0; y < oh; y++) {
    const py = oy0 + y + 0.5;
    const rx = m1 * py + m2, ry = m4 * py + m5, rh = m7 * py + m8, rq = n7 * py + n8, rw = w1 * py + w2;
    const rqx = n1 * py + n2, rqy = n4 * py + n5;
    let o = y * ow * 4;
    for (let x = 0; x < ow; x++, o += 4) {
      const px = ox0 + x + 0.5;
      const hz = m6 * px + rh, qz = n6 * px + rq, ww = w0 * px + rw;
      if (hz === 0 || qz === 0 || !(ww / qz > 1e-3)) continue;
      const nqx = n0 * px + rqx, nqy = n3 * px + rqy;
      const ax = (m0 * px + rx) / hz - 0.5, ay = (m3 * px + ry) / hz - 0.5;   // 판 좌표(문서 출력 픽셀, 판 원점 빼기 전)
      const fxa = Math.floor(ax), fya = Math.floor(ay);
      const x0 = fxa - fx0, y0 = fya - fy0;
      if (x0 < -1 || y0 < -1 || x0 >= fw || y0 >= fh) continue;
      const tx = ax - fxa, ty = ay - fya;
      const i00 = (y0 * fw + x0) * 4;
      const inX0 = x0 >= 0, inX1 = x0 + 1 < fw, inY0 = y0 >= 0, inY1 = y0 + 1 < fh;
      // 빠른 길: 네 점이 모두 안쪽이고 완전히 불투명하면 알파 가중 없이 섞는다(결과는 같은 식).
      if (inX0 && inX1 && inY0 && inY1) {
        const i01 = i00 + 4, i10 = i00 + fw * 4, i11 = i10 + 4;
        if (src[i00 + 3] === 255 && src[i01 + 3] === 255 && src[i10 + 3] === 255 && src[i11 + 3] === 255) {
          const w00 = (1 - tx) * (1 - ty), w01 = tx * (1 - ty), w10 = (1 - tx) * ty, w11 = tx * ty;
          dst[o] = src[i00] * w00 + src[i01] * w01 + src[i10] * w10 + src[i11] * w11;
          dst[o + 1] = src[i00 + 1] * w00 + src[i01 + 1] * w01 + src[i10 + 1] * w10 + src[i11 + 1] * w11;
          dst[o + 2] = src[i00 + 2] * w00 + src[i01 + 2] * w01 + src[i10 + 2] * w10 + src[i11 + 2] * w11;
          dst[o + 3] = 255;
          any = true;
          if (lighter) _light(o, nqx, nqy, qz);
          continue;
        }
        if (src[i00 + 3] === 0 && src[i01 + 3] === 0 && src[i10 + 3] === 0 && src[i11 + 3] === 0) continue;
      }
      let sr = 0, sg = 0, sb = 0, sa = 0;
      let a, wgt;
      if (inX0 && inY0) { wgt = (1 - tx) * (1 - ty); a = src[i00 + 3] * wgt; if (a) { sr += src[i00] * a; sg += src[i00 + 1] * a; sb += src[i00 + 2] * a; sa += a; } }
      if (inX1 && inY0) { wgt = tx * (1 - ty); const i = i00 + 4; a = src[i + 3] * wgt; if (a) { sr += src[i] * a; sg += src[i + 1] * a; sb += src[i + 2] * a; sa += a; } }
      if (inX0 && inY1) { wgt = (1 - tx) * ty; const i = i00 + fw * 4; a = src[i + 3] * wgt; if (a) { sr += src[i] * a; sg += src[i + 1] * a; sb += src[i + 2] * a; sa += a; } }
      if (inX1 && inY1) { wgt = tx * ty; const i = i00 + fw * 4 + 4; a = src[i + 3] * wgt; if (a) { sr += src[i] * a; sg += src[i + 1] * a; sb += src[i + 2] * a; sa += a; } }
      if (sa <= 0) continue;
      const k = 1 / sa;
      dst[o] = sr * k; dst[o + 1] = sg * k; dst[o + 2] = sb * k; dst[o + 3] = sa;
      any = true;
      if (lighter) _light(o, nqx, nqy, qz);
    }
  }
  pool.release(F);
  if (!any) { pool.release(O); return; }
  oc.putImageData(img, 0, 0);
  outputCtx.save();
  outputCtx.setTransform(1, 0, 0, 1, 0, 0);
  outputCtx.globalAlpha = alpha;
  outputCtx.globalCompositeOperation = blendToComposite(blend);
  outputCtx.drawImage(O, ox0, oy0);
  outputCtx.restore();
  pool.release(O);
}
