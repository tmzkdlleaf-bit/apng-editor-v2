import { applyAdjust, hasAdjust, applyBlur } from '../adjust.js';
import { applyTransform } from '../matrix.js';
import { blendToComposite } from '../blend.js';
import { renderExit } from '../exit.js';
import { hasChannels, drawWithChannels } from '../channels.js';
import { hasActiveFx, drawLeafWithFx } from '../fx-stack.js';
import { hasActiveMasks } from '../shape-mask.js';
import { matrixFor } from '../gpu/eligible.js';

function _drawOutline(ctx, sil, steps, ow) {
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    ctx.drawImage(sil, Math.cos(angle) * ow, Math.sin(angle) * ow);
  }
}

function _applyTint(ctx, w, h, tint) {
  const { color, strength = 1 } = tint;
  const amt = Math.max(0, Math.min(1, strength));
  if (!color || amt <= 0) return;
  ctx.globalCompositeOperation = 'source-atop';
  ctx.globalAlpha = amt;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

function _applyMask(tmpC, maskOpts, rctx, f, w, h) {
  const { sourceId, mode = 'alpha', invert = false, feather = 0 } = maskOpts;
  const sourceLayer = rctx.doc.layers[sourceId];
  if (!sourceLayer || !rctx.renderMask) return;

  const maskCanvas = rctx.renderMask(sourceLayer, f, w, h, { mode, invert, feather });
  if (!maskCanvas) return;

  tmpC.setTransform(1, 0, 0, 1, 0, 0);
  tmpC.globalAlpha = 1;
  tmpC.globalCompositeOperation = 'destination-in';
  tmpC.drawImage(maskCanvas, 0, 0);
  tmpC.globalCompositeOperation = 'source-over';
  rctx.pool.release(maskCanvas);
}

export function renderImageLayer(outputCtx, layer, worldTr, totalAlpha, rctx) {
  const { assets, pool, cache, width, height, viewOffsetX = 0, viewOffsetY = 0, f } = rctx;
  const bitmap = assets.getBitmap?.(layer.assetId);
  if (!bitmap) return;

  const bW = bitmap.width   ?? bitmap.naturalWidth  ?? 0;
  const bH = bitmap.height  ?? bitmap.naturalHeight ?? 0;
  if (!bW || !bH) return;

  // exit 처리
  if (layer.exit?.startF !== undefined && f >= layer.exit.startF) {
    if (renderExit(outputCtx, bitmap, worldTr, layer, f, width, height, pool)) return;
  }

  const ax = layer.anchor?.x ?? 0.5;
  const ay = layer.anchor?.y ?? 0.5;
  const blur = layer.adjust?.blur ?? 0;

  const cacheKey = `${layer.id}:img:${layer.assetId}:${JSON.stringify([layer.adjust, layer.tint, layer.outline, blur])}`;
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

    if (layer.tint) _applyTint(ccx, bW, bH, layer.tint);

    contentCanvas = cc;
    cache.set(cacheKey, contentCanvas);
  }

  // R17: 쌓은 효과가 있으면 레이어 자체 좌표에서 효과를 적용한 뒤 변형·블렌드.
  //   (fx + 외곽선/흐림/마스크 동시 사용은 R17a 범위 밖 — fx 경로가 우선한다.)
  if (hasActiveFx(layer, rctx.effects) || hasActiveMasks(layer)) {
    drawLeafWithFx(outputCtx, () => ({ canvas: contentCanvas, srcCw: bW, srcCh: bH }),
      { dW: bW, dH: bH, ox: bW * ax, oy: bH * ay },
      layer, worldTr, totalAlpha, rctx);
    return;
  }

  const hasOutline = (layer.outline?.width ?? 0) > 0;
  const hasBlur    = blur > 0;

  if (!hasOutline && !hasBlur && !layer.mask) {
    // R40: GPU 합성 — 엔진이 모으는 중이고(메인 캔버스) 보통 섞기·색 채널/밝기 없음이면 GPU 로 보낸다. 아니면 모은 것을 먼저 얹고 CPU.
    if (rctx.gpuSink && outputCtx === rctx.mainCtx) {
      if ((!layer.blend || layer.blend === 'normal') && !hasChannels(worldTr) && !worldTr.brightness) {
        rctx.gpuSink({ source: contentCanvas, key: cacheKey, w: bW, h: bH, alpha: totalAlpha,
          m: matrixFor(rctx.baseMatrix, worldTr, { top: -bH * ay, bottom: bH * (1 - ay) }, bW * ax, bH * ay) });
        return;
      }
      rctx.gpuFlush(!!worldTr.brightness);   // R41: 밝기 채널은 아래 화면까지 칠한다(source-atop) → 화면 전체를 받아 CPU 로
    }
    outputCtx.save();
    applyTransform(outputCtx, worldTr, { top: -bH * ay, bottom: bH * (1 - ay) });
    outputCtx.globalAlpha = totalAlpha;
    outputCtx.globalCompositeOperation = blendToComposite(layer.blend);
    if (hasChannels(worldTr)) {
      drawWithChannels(outputCtx, contentCanvas, bW, bH, ax, ay, worldTr);
    } else {
      outputCtx.drawImage(contentCanvas, -bW * ax, -bH * ay);
    }
    // 밝기 채널(모션) — 콘텐츠 알파 안에서만 밝게/어둡게. ctx.filter 금지라 덮어 칠하기로.
    const b = worldTr.brightness;
    if (b) {
      outputCtx.globalCompositeOperation = 'source-atop';
      outputCtx.globalAlpha = totalAlpha * Math.min(1, Math.abs(b));
      outputCtx.fillStyle = b > 0 ? '#ffffff' : '#000000';
      outputCtx.fillRect(-bW * ax, -bH * ay, bW, bH);
    }
    outputCtx.restore();
    return;
  }

  // 복잡한 경로: view 크기 작업 캔버스 — 내용은 view 오프셋 후 worldTr로 배치
  const tmpW = width;
  const tmpH = height;
  const tmp  = pool.borrow(tmpW, tmpH);
  const tmpC = tmp.getContext('2d');

  if (hasOutline) {
    const steps = Math.max(4, Math.round((layer.outline.quality ?? 2)) * 8);
    const ow    = layer.outline.width ?? 2;
    const color = layer.outline.color ?? '#ffffff';
    const sil   = pool.borrow(tmpW, tmpH);
    const silC  = sil.getContext('2d');

    // sil: view 오프셋 + worldTr로 실루엣 그리기
    silC.save();
    silC.translate(-viewOffsetX, -viewOffsetY);
    applyTransform(silC, worldTr, { top: -bH * ay, bottom: bH * (1 - ay) });
    silC.drawImage(contentCanvas, -bW * ax, -bH * ay);
    silC.restore();  // identity로 복원

    silC.globalCompositeOperation = 'source-in';
    silC.fillStyle = color;
    silC.fillRect(0, 0, tmpW, tmpH);  // 물리 캔버스 전체 칠하기
    silC.globalCompositeOperation = 'source-over';

    // 외곽선: tmpC와 sil 모두 물리 좌표 기준 → ow 픽셀 shift
    _drawOutline(tmpC, sil, steps, ow);
    pool.release(sil);
  }

  // 본체: view 오프셋 + worldTr 적용
  tmpC.save();
  tmpC.translate(-viewOffsetX, -viewOffsetY);
  applyTransform(tmpC, worldTr, { top: -bH * ay, bottom: bH * (1 - ay) });
  tmpC.drawImage(contentCanvas, -bW * ax, -bH * ay);
  tmpC.restore();  // identity로 복원

  if (hasBlur) {
    const id = tmpC.getImageData(0, 0, tmpW, tmpH);
    applyBlur(id, blur * (worldTr.scale ?? 1));
    tmpC.putImageData(id, 0, 0);
  }

  if (layer.mask) _applyMask(tmpC, layer.mask, rctx, f, tmpW, tmpH);

  // tmp는 물리 픽셀 기준(view 오프셋 내재) — outputCtx를 identity로 리셋 후 blit
  outputCtx.save();
  outputCtx.setTransform(1, 0, 0, 1, 0, 0);
  outputCtx.globalAlpha = totalAlpha;
  outputCtx.globalCompositeOperation = blendToComposite(layer.blend);
  outputCtx.drawImage(tmp, 0, 0);
  outputCtx.restore();
  pool.release(tmp);
}
