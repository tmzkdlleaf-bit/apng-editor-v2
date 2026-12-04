import { evalProp } from './prop.js';
import { evalPosition } from './position.js';
import { evalClips } from './clip.js';
import { hasExpr, runExpr, findLayerByName } from './expr.js';

// 레이어 자신의 변환값만 반환. 부모→자식 행렬 합성은 P4 렌더에서 처리.
// opts: evalClips에 그대로 전달 (seamProbe 등).
//
// 모션 계약(S5-0): evaluate(t, params, env) 의 env = { w, h, frameCount, fps } = 레이어 기준 크기.
//   x·y 는 px(기존 호환). 레이어 크기 대비 비율로 움직이려는 모션은 env.w/env.h 를 곱해 직접 계산한다.
//   새 채널: scaleX·scaleY(곱), brightness(합, -1~1), slices(이어붙임), wrapX·wrapY(합).
function _baseSize(doc, layer) {
  if (layer.type === 'shape') return { w: layer.shape?.w ?? 100, h: layer.shape?.h ?? 100 };
  if (layer.type === 'effect' && layer.scope === 'box' && layer.box) return { w: layer.box.w ?? 100, h: layer.box.h ?? 100 };
  return { w: doc.meta.width, h: doc.meta.height };
}

export function evalTransform(doc, layerId, f, motions, opts = {}) {
  const layer = doc.layers[layerId];
  if (!layer) return { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0, alpha: 1 };

  const { transform } = layer;
  const size = _baseSize(doc, layer);
  const ctx = {
    width:      doc.meta.width,
    height:     doc.meta.height,
    frameCount: doc.meta.frameCount,
    env:        { w: size.w, h: size.h, frameCount: doc.meta.frameCount, fps: doc.meta.fps },
    motions,
  };

  // R18: x·y 는 곡선 경로를 아는 evalPosition 으로. autoOrient 면 진행 방향을 회전에 더한다.
  const pos = evalPosition(transform, f);
  const base = {
    x:        pos.x,
    y:        pos.y,
    scale:    evalProp(transform.scale,    f),
    scaleX:   transform.scaleX ? evalProp(transform.scaleX, f) : 1,
    scaleY:   transform.scaleY ? evalProp(transform.scaleY, f) : 1,
    rotation: evalProp(transform.rotation, f) + (layer.autoOrient ? pos.angle : 0),
    alpha:    evalProp(transform.alpha,    f),
  };

  // R43: 익스프레션 — 식이 켜진 값만 다시 계산(value = 위 키프레임 값). 식이 없으면 이 블록은 아무것도 안 바꾼다.
  _applyExprs(doc, layerId, transform, base, f, motions);

  const clips = evalClips(layer, f, ctx, opts);

  const out = {
    x:        base.x        + clips.x,
    y:        base.y        + clips.y,
    scale:    base.scale    * clips.scale,
    scaleX:   base.scaleX   * clips.scaleX,
    scaleY:   base.scaleY   * clips.scaleY,
    rotation: base.rotation + clips.rotation,
    alpha:    base.alpha    * clips.alpha,
  };
  // 렌더 전용 채널은 값이 있을 때만 실어 보낸다(없으면 기존 경로 그대로).
  if (clips.brightness) out.brightness = Math.max(-1, Math.min(1, clips.brightness));
  if (clips.slices && clips.slices.length) out.slices = clips.slices;
  if (clips.wrapX) out.wrapX = clips.wrapX;
  if (clips.wrapY) out.wrapY = clips.wrapY;
  if (clips.skewX) { out.skewX = clips.skewX; out.skewPivot = clips.skewPivot ?? 1; }
  return out;
}

const _EXPR_KEYS = ['x', 'y', 'scale', 'scaleX', 'scaleY', 'rotation', 'alpha'];
function _applyExprs(doc, layerId, transform, base, f, motions) {
  for (const k of _EXPR_KEYS) {
    const prop = transform[k];
    if (!hasExpr(prop)) continue;
    // valueAt·loopOut 이 읽는 키프레임 값: x·y 는 곡선 경로를 아는 evalPosition
    const at = (k === 'x' || k === 'y') ? (ff) => evalPosition(transform, ff)[k] : (ff) => evalProp(prop, ff);
    base[k] = runExpr(prop, base[k], exprCtx(doc, layerId, `transform.${k}`, f, motions, prop, at));
  }
}

// 식 계산에 넘기는 맥락: layer("이름") 은 그 레이어의 자기 변형(그룹·따라가기 제외, 모션 포함)을 같은 프레임에서 읽는다.
//   prop·at(R44): valueAt·loopOut/loopIn 이 쓰는 키프레임 값 읽기(at 없으면 evalProp(prop)).
export function exprCtx(doc, layerId, path, f, motions, prop = null, at = null) {
  const keys = prop?.keys;
  return {
    doc, layerId, path, f, motions,
    valueAt: prop ? (at ?? ((ff) => Number(evalProp(prop, ff)) || 0)) : null,
    keyRange: keys && keys.length >= 2 ? [keys[0].f, keys[keys.length - 1].f] : null,
    resolveLayer: (name) => {
      const t = findLayerByName(doc, name);
      if (!t) return null;
      const tr = evalTransform(doc, t.id, f, motions);
      return { x: tr.x, y: tr.y, scale: tr.scale, rotation: tr.rotation, alpha: tr.alpha };
    },
  };
}

export function evalCamera(doc, f) {
  const { camera } = doc;
  const out = {
    x:    evalProp(camera.x,    f),
    y:    evalProp(camera.y,    f),
    zoom: evalProp(camera.zoom, f),
  };
  for (const k of ['x', 'y', 'zoom']) if (hasExpr(camera[k])) out[k] = runExpr(camera[k], out[k], exprCtx(doc, null, `camera.${k}`, f, null, camera[k]));
  return out;
}
