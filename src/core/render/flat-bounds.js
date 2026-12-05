// 3D 레이어의 평평한 그림이 차지하는 범위(R50) — 원근 판(F)을 화면 전체가 아니라 그림 크기로 줄이려고.
//   돌려주는 것: 레이어 로컬 좌표(앵커 = 0,0, applyTransform 전) 사각형 { x0, y0, x1, y1, box } 또는 null(모름 = 예전처럼 화면 전체).
//   확실히 아는 경우만: 그림·움직이는 그림·도형이고, 쌓은 효과·가리기·매트·채널(띠 밀기·이어 그리기)·외곽선·흐림·퇴장 연출이 없을 때.
//   글자는 외곽선·그림자 같은 꾸밈이 많아 아직 null.
import { hasActiveFx } from './fx-stack.js';
import { hasActiveMasks } from './shape-mask.js';
import { hasChannels } from './channels.js';
import { skewK, skewOriginY } from './matrix.js';

export function flatLocalRect(layer, worldTr, rctx) {
  if (!layer || hasActiveFx(layer, rctx.effects) || hasActiveMasks(layer) || layer.mask || hasChannels(worldTr)) return null;
  if (layer.exit?.startF !== undefined && rctx.f >= layer.exit.startF) return null;
  const ax = layer.anchor?.x ?? 0.5, ay = layer.anchor?.y ?? 0.5;
  let w = 0, h = 0;
  if (layer.type === 'image') {
    if ((layer.outline?.width ?? 0) > 0 || (layer.adjust?.blur ?? 0) > 0) return null;
    const bm = rctx.assets?.getBitmap?.(layer.assetId);
    if (!bm) return null;
    w = bm.width ?? bm.naturalWidth ?? 0; h = bm.height ?? bm.naturalHeight ?? 0;
  } else if (layer.type === 'anim') {
    if ((layer.adjust?.blur ?? 0) > 0) return null;
    const fr = rctx.assets?.getAnimFrames?.(layer.assetId)?.frames;
    if (!fr?.length) return null;
    for (const b of fr) { if (!b) continue; w = Math.max(w, b.width ?? b.naturalWidth ?? 0); h = Math.max(h, b.height ?? b.naturalHeight ?? 0); }
  } else if (layer.type === 'shape') {
    const sh = layer.shape ?? {};
    const pad = sh.stroke?.width ? Math.ceil(sh.stroke.width / 2) + 2 : 1;   // shape.js 콘텐츠 캔버스와 같은 크기
    w = Math.max(1, Math.ceil((sh.w ?? 100) + pad * 2)); h = Math.max(1, Math.ceil((sh.h ?? 100) + pad * 2));
    return { x0: -w / 2, y0: -h / 2, x1: w / 2, y1: h / 2, box: { top: -h / 2, bottom: h / 2 } };
  } else return null;
  if (!w || !h) return null;
  return { x0: -w * ax, y0: -h * ay, x1: w * (1 - ax), y1: h * (1 - ay), box: { top: -h * ay, bottom: h * (1 - ay) } };
}

// 로컬 사각형을 출력 픽셀로: T(출력 캔버스 변형) · applyTransform(worldTr) 를 네 모서리에 적용한 범위. pad 픽셀 넓힌다.
export function flatOutputRect(rect, worldTr, T, pad = 2) {
  const s = worldTr.scale ?? 1, sx = s * (worldTr.scaleX ?? 1), sy = s * (worldTr.scaleY ?? 1);
  const r = (worldTr.rotation ?? 0) * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
  const k = worldTr.skewX ? skewK(worldTr) : 0, oy = worldTr.skewX ? skewOriginY(worldTr, rect.box) : 0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [lx, ly] of [[rect.x0, rect.y0], [rect.x1, rect.y0], [rect.x0, rect.y1], [rect.x1, rect.y1]]) {
    const kx = lx + k * (oy - ly);                     // 기울기
    const px = kx * sx, py = ly * sy;                  // 크기
    const wx = (worldTr.x ?? 0) + c * px - sn * py;    // 회전 + 이동
    const wy = (worldTr.y ?? 0) + sn * px + c * py;
    const ox = T.a * wx + T.c * wy + T.e, oyy = T.b * wx + T.d * wy + T.f;
    x0 = Math.min(x0, ox); y0 = Math.min(y0, oyy); x1 = Math.max(x1, ox); y1 = Math.max(y1, oyy);
  }
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  return { x0: Math.floor(x0 - pad), y0: Math.floor(y0 - pad), x1: Math.ceil(x1 + pad), y1: Math.ceil(y1 + pad) };
}
