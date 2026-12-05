// 3D 조명(R49) — 문서 단위 조명 목록(doc.lights3d)과 3D 레이어 재질 스위치. DOM 없음.
//
//   조명 종류: ambient(주변광, 모든 면에 같은 밝기) · parallel(평행광, 해처럼 한 방향) · point(점광, 한 점에서 사방)
//              · spot(스포트라이트, 원뿔 안만). 색·세기(%)는 모두, 위치는 평행·점·스포트, 바라보는 점은 평행·스포트,
//              원뿔 각도·가장자리 흐림(%)은 스포트만 쓴다. 그림자 드리우기(cast)·그림자 진하기(%)는 주변광 빼고.
//   밝기 = 주변광 합 + 방향 조명마다(세기 × 색 × 면이 빛을 향한 정도 × 원뿔 × 그림자). 그림 색 × 밝기(255 에서 자름).
//   조명이 하나도 없으면(또는 모두 꺼져 있으면) 아무것도 바뀌지 않는다 — 예전처럼 원래 밝기 그대로.
//   재질(layer.material): lit(빛 받기, 기본 켬) · cast(그림자 드리우기, 기본 끔) · accept(그림자 받기, 기본 켬).
//   2D 레이어는 조명과 상관없다.
import { evalProp } from './prop.js';
import { is3D } from './three-d.js';

export const LIGHT_KINDS = ['ambient', 'parallel', 'point', 'spot'];
export const LIGHT_KIND_LABEL = { ambient: '주변광', parallel: '평행광', point: '점광', spot: '스포트라이트' };
export const LIGHT_PROPS = ['intensity', 'px', 'py', 'pz', 'tx', 'ty', 'tz', 'cone', 'feather', 'dark'];
export const MATERIAL_DEFAULTS = Object.freeze({ lit: true, cast: false, accept: true });

// 새 조명의 처음 값(문서 크기 기준). 주변광은 30%, 나머지는 100%.
export function lightDefaults(doc, kind) {
  const W = doc?.meta?.width ?? 1, H = doc?.meta?.height ?? 1;
  const base = { intensity: kind === 'ambient' ? 30 : 100, tx: W / 2, ty: H / 2, tz: 0, cone: 90, feather: 50, dark: 100 };
  if (kind === 'parallel') return { ...base, px: W * 0.2, py: H * 0.1, pz: -W };
  return { ...base, px: W * 0.3, py: H * 0.25, pz: -W * 0.6 };
}

export function materialOf(layer) {
  const m = layer?.material;
  return { lit: m?.lit !== false, cast: m?.cast === true, accept: m?.accept !== false };
}

const _hex = (c) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(c ?? ''));
  if (!m) return [1, 1, 1];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const _norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 1]; };

// 켜진 조명을 프레임 f 값으로. [{ id, kind, rgb[3](0..1 × 세기), pos[3], dir[3](빛이 나아가는 쪽), cosOut, cosIn, cast, dark(0..1) }]
export function evalLights(doc, f) {
  const out = [];
  for (const L of (Array.isArray(doc?.lights3d) ? doc.lights3d : [])) {
    if (!L || L.on === false || !LIGHT_KINDS.includes(L.kind)) continue;
    const def = lightDefaults(doc, L.kind);
    const v = (k) => { const p = L[k]; const n = p ? Number(evalProp(p, f)) : def[k]; return Number.isFinite(n) ? n : def[k]; };
    const I = Math.max(0, v('intensity')) / 100;
    const c = _hex(L.color);
    const item = { id: L.id, kind: L.kind, rgb: [c[0] * I, c[1] * I, c[2] * I], cast: !!L.cast && L.kind !== 'ambient', dark: Math.min(1, Math.max(0, v('dark') / 100)) };
    if (L.kind !== 'ambient') {
      item.pos = [v('px'), v('py'), v('pz')];
      const t = [v('tx'), v('ty'), v('tz')];
      item.dir = _norm([t[0] - item.pos[0], t[1] - item.pos[1], t[2] - item.pos[2]]);
    }
    if (L.kind === 'spot') {
      const half = Math.min(89.9, Math.max(0.1, v('cone') / 2)) * Math.PI / 180;
      const fe = Math.min(1, Math.max(0, v('feather') / 100));
      item.cosOut = Math.cos(half);
      item.cosIn = Math.cos(half * (1 - fe));
    }
    out.push(item);
  }
  return out;
}

export function hasLights(doc) {
  return Array.isArray(doc?.lights3d) && doc.lights3d.some((L) => L && L.on !== false && LIGHT_KINDS.includes(L.kind));
}

// 이 레이어가 조명으로 밝기가 바뀌나(3D + 빛 받기 + 켜진 조명이 있음)
export function litLayer(doc, layer) {
  return is3D(layer) && layer.type !== 'group' && materialOf(layer).lit && hasLights(doc);
}

// 그림자를 드리우는 조명·레이어가 있나(그림자 준비를 할지)
export function shadowsActive(doc) {
  if (!Array.isArray(doc?.lights3d) || !doc.lights3d.some((L) => L && L.on !== false && L.cast && L.kind !== 'ambient')) return false;
  return Object.values(doc.layers ?? {}).some((l) => l && is3D(l) && l.type !== 'group' && materialOf(l).cast);
}
