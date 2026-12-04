// GPU 합성 대상 판단·행렬(R40). DOM 없음.
//   gpuCandidate: 레이어를 그리기 전에 "GPU 로 갈 수도 있는" 단순 이미지 레이어인지 미리 본다.
//     아니면 엔진이 모아 둔 GPU 그림을 먼저 얹고 CPU 로 그린다. 맞으면 레이어 코드가 마지막으로 확인(gpuSink)한다.
//   matrixFor: CPU 가 applyTransform + drawImage(-ox, -oy) 로 만드는 변형과 같은 행렬(소재 좌표 → 출력 픽셀).
import { applyTransform } from '../matrix.js';
import { hasActiveFx } from '../fx-stack.js';
import { hasActiveMasks } from '../shape-mask.js';

export function gpuCandidate(layer, f, effects) {
  if (!layer || (layer.type !== 'image' && layer.type !== 'anim')) return false;
  if (layer.blend && layer.blend !== 'normal') return false;
  if (layer.mask || hasActiveMasks(layer)) return false;
  if (effects && hasActiveFx(layer, effects)) return false;
  if ((layer.outline?.width ?? 0) > 0) return false;
  if ((layer.adjust?.blur ?? 0) > 0) return false;
  if (layer.exit?.startF !== undefined && f >= layer.exit.startF) return false;
  if (layer.motionBlur) return false;   // 번짐은 CPU 경로(문서 스위치와 함께 켜졌을 때만 동작하지만 단순하게 뺀다)
  return true;
}

// 2D 캔버스 변형을 흉내 내는 작은 기록기 — applyTransform 을 그대로 써서 같은 행렬을 얻는다.
function _rec(m) {
  let [a, b, c, d, e, f] = m;
  const mul = (A, B, C, D, E, F) => {
    const na = a * A + c * B, nb = b * A + d * B, nc = a * C + c * D, nd = b * C + d * D;
    const ne = a * E + c * F + e, nf = b * E + d * F + f;
    a = na; b = nb; c = nc; d = nd; e = ne; f = nf;
  };
  return {
    translate(x, y) { mul(1, 0, 0, 1, x, y); },
    rotate(r) { const cs = Math.cos(r), sn = Math.sin(r); mul(cs, sn, -sn, cs, 0, 0); },
    scale(x, y) { mul(x, 0, 0, y, 0, 0); },
    transform(A, B, C, D, E, F) { mul(A, B, C, D, E, F); },
    get() { return [a, b, c, d, e, f]; },
  };
}

// base: 출력 캔버스의 지금 변형(DOMMatrix 또는 [a..f]), worldTr·box: applyTransform 인자, ox·oy: drawImage 시작점의 음수
export function matrixFor(base, worldTr, box, ox, oy) {
  const m0 = Array.isArray(base) ? base : [base.a, base.b, base.c, base.d, base.e, base.f];
  const r = _rec(m0);
  applyTransform(r, worldTr, box);
  r.translate(-ox, -oy);
  return r.get();
}
