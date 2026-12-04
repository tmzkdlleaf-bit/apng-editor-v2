import { applyAdjust, hasAdjust, applyBlur } from '../adjust.js';
import { hasChannels, drawWithChannels } from '../channels.js';
import { applyTransform } from '../matrix.js';
import { blendToComposite } from '../blend.js';
import { frameIndexAtTime } from '../../io/anim-decode.js';
import { hasActiveFx, drawLeafWithFx } from '../fx-stack.js';
import { hasActiveMasks } from '../shape-mask.js';
import { matrixFor } from '../gpu/eligible.js';

// 시간 기준 소스 프레임 선택 — 프레임 번호가 아니라 "누적 지연(ms)"으로 고른다.
// 지연이 제각각인 GIF 도 문서 시각 t 에서 원본과 같은 프레임을 보인다.
function _animSourceFrameIndex(timing, delays, frameIndex, frameCount, fps) {
  const n = delays.length;
  if (n <= 1) return 0;
  const total = delays.reduce((a, b) => a + b, 0);
  const { mode = 'loop', speed = 1, offset = 0 } = timing ?? {};
  const docMs = (frameIndex / Math.max(1, fps)) * 1000 * (speed || 1);

  if (mode === 'hold') return Math.max(0, Math.min(n - 1, Math.round(offset)));
  if (mode === 'stretch') {
    const t = frameCount <= 1 ? 0 : frameIndex / (frameCount - 1);
    return frameIndexAtTime(delays, Math.min(total - 0.001, Math.max(0, t) * total));
  }
  let ts;
  if (mode === 'once') ts = Math.max(0, Math.min(total - 0.001, docMs));
  else ts = ((docMs % total) + total) % total; // loop
  let idx = frameIndexAtTime(delays, ts);
  const off = Math.round(offset);
  if (off) idx = mode === 'once' ? Math.max(0, Math.min(n - 1, idx + off)) : (((idx + off) % n) + n) % n;
  return idx;
}

export function renderAnimLayer(outputCtx, layer, worldTr, totalAlpha, rctx) {
  const { assets, pool, cache, width, height, viewOffsetX = 0, viewOffsetY = 0, f, frameCount, doc } = rctx;
  const animData = assets.getAnimFrames?.(layer.assetId);
  if (!animData || !animData.frames?.length) return;
  const { frames, delays } = animData;

  const fps = doc?.meta?.fps ?? 12;
  const srcIdx = _animSourceFrameIndex(layer.timing, delays, f, frameCount, fps);
  const bitmap = frames[srcIdx];
  if (!bitmap) return;

  const bW = bitmap.width  ?? bitmap.naturalWidth  ?? 0;
  const bH = bitmap.height ?? bitmap.naturalHeight ?? 0;
  if (!bW || !bH) return;

  const ax = layer.anchor?.x ?? 0.5;
  const ay = layer.anchor?.y ?? 0.5;

  const cacheKey = `${layer.id}:anim:${layer.assetId}:${srcIdx}:${JSON.stringify([layer.adjust, layer.tint])}`;
  let contentCanvas = cache.get(cacheKey);

  if (!contentCanvas) {
    const cc  = pool.borrow(bW, bH);
    const ccx = cc.getContext('2d');
    ccx.drawImage(bitmap, 0, 0, bW, bH);

    if (hasAdjust(layer.adjust)) {
      const id = ccx.getImageData(0, 0, bW, bH);
      applyAdjust(id, layer.adjust);
      ccx.putImageData(id, 0, 0);
      cache.incAdjustCount();
    }

    if (layer.tint) {
      const { color, strength = 1 } = layer.tint;
      const amt = Math.max(0, Math.min(1, strength));
      if (color && amt > 0) {
        ccx.globalCompositeOperation = 'source-atop';
        ccx.globalAlpha = amt;
        ccx.fillStyle = color;
        ccx.fillRect(0, 0, bW, bH);
        ccx.globalCompositeOperation = 'source-over';
        ccx.globalAlpha = 1;
      }
    }

    contentCanvas = cc;
    cache.set(cacheKey, contentCanvas);
  }

  // R17: 쌓은 효과가 있으면 레이어 자체 좌표에서 적용한 뒤 변형·블렌드. R21: 가리기도 같은 경로.
  if (hasActiveFx(layer, rctx.effects) || hasActiveMasks(layer)) {
    drawLeafWithFx(outputCtx, () => ({ canvas: contentCanvas, srcCw: bW, srcCh: bH }),
      { dW: bW, dH: bH, ox: bW * ax, oy: bH * ay },
      layer, worldTr, totalAlpha, rctx);
    return;
  }

  const blur = layer.adjust?.blur ?? 0;

  if (!blur && !layer.mask) {
    // R40: GPU 합성(image.js 와 같은 조건)
    if (rctx.gpuSink && outputCtx === rctx.mainCtx) {
      if ((!layer.blend || layer.blend === 'normal') && !hasChannels(worldTr)) {
        rctx.gpuSink({ source: contentCanvas, key: cacheKey, w: bW, h: bH, alpha: totalAlpha,
          m: matrixFor(rctx.baseMatrix, worldTr, { top: -bH * ay, bottom: bH * (1 - ay) }, bW * ax, bH * ay) });
        return;
      }
      rctx.gpuFlush();
    }
    outputCtx.save();
    applyTransform(outputCtx, worldTr, { top: -bH * ay, bottom: bH * (1 - ay) });
    outputCtx.globalAlpha = totalAlpha;
    outputCtx.globalCompositeOperation = blendToComposite(layer.blend);
    // R27: 띠 밀기·이어 그리기 채널(바람 흔들림 등)을 움직이는 이미지에도.
    if (hasChannels(worldTr)) drawWithChannels(outputCtx, contentCanvas, bW, bH, ax, ay, worldTr);
    else outputCtx.drawImage(contentCanvas, -bW * ax, -bH * ay);
    outputCtx.restore();
    return;
  }

  // 복잡한 경로: view 크기 작업 캔버스 — 내용은 view 오프셋 후 worldTr로 배치
  const tmpW = width;
  const tmpH = height;
  const tmp  = pool.borrow(tmpW, tmpH);
  const tmpC = tmp.getContext('2d');

  tmpC.save();
  tmpC.translate(-viewOffsetX, -viewOffsetY);
  applyTransform(tmpC, worldTr, { top: -bH * ay, bottom: bH * (1 - ay) });
  tmpC.drawImage(contentCanvas, -bW * ax, -bH * ay);
  tmpC.restore();  // identity로 복원

  if (blur > 0) {
    const id = tmpC.getImageData(0, 0, tmpW, tmpH);
    applyBlur(id, blur * (worldTr.scale ?? 1));
    tmpC.putImageData(id, 0, 0);
  }

  if (layer.mask && rctx.renderMask) {
    const { sourceId, mode = 'alpha', invert = false, feather = 0 } = layer.mask;
    const sourceLayer = rctx.doc.layers[sourceId];
    if (sourceLayer) {
      const maskCanvas = rctx.renderMask(sourceLayer, f, tmpW, tmpH, { mode, invert, feather });
      if (maskCanvas) {
        tmpC.setTransform(1, 0, 0, 1, 0, 0);
        tmpC.globalAlpha = 1;
        tmpC.globalCompositeOperation = 'destination-in';
        tmpC.drawImage(maskCanvas, 0, 0);
        tmpC.globalCompositeOperation = 'source-over';
        pool.release(maskCanvas);
      }
    }
  }

  // tmp는 물리 픽셀 기준 — outputCtx를 identity로 리셋 후 blit
  outputCtx.save();
  outputCtx.setTransform(1, 0, 0, 1, 0, 0);
  outputCtx.globalAlpha = totalAlpha;
  outputCtx.globalCompositeOperation = blendToComposite(layer.blend);
  outputCtx.drawImage(tmp, 0, 0);
  outputCtx.restore();
  pool.release(tmp);
}
