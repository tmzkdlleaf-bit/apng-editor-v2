// 효과 수치 계산 한 곳(R16-2). DOM 없음 — 렌더(effect.js)·테스트에서 그대로 쓴다.
// 정적 params + paramAnim 키 값을 합쳐 효과 render 에 넘길 객체를 만든다.
//   paramAnim[key] 에 키가 있으면 키 값이 이긴다. 없으면 params[key], 그것도 없으면 정의 default.
//   float 는 min/max 로 막고, int 는 반올림 후 막는다. 그 밖(coord·color·select·bool·text)은 그대로.
import { evalProp } from './prop.js';
import { hasExpr, runExpr } from './expr.js';
import { exprCtx } from './evaluate.js';

function _coerce(pd, v) {
  if (pd.type === 'float' || pd.type === 'int') {
    let n = Number(v);
    if (!Number.isFinite(n)) n = Number(pd.default) || 0;
    if (pd.type === 'int') n = Math.round(n);
    if (pd.min != null) n = Math.max(pd.min, n);
    if (pd.max != null) n = Math.min(pd.max, n);
    return n;
  }
  return v;
}

// doc(R43, 선택): 주면 숫자 파라미터의 익스프레션(paramAnim[key].expr)을 계산한다. 없으면 예전과 같다.
// R44: 쌓은 효과는 holder = { params, paramAnim } 라 레이어 id·경로 앞부분을 따로 받는다.
//   exprOpt = { layerId, prefix }  (prefix 예: 'fx.fx_1.paramAnim', 기본 'paramAnim')
export function evalEffectParams(layer, effectDef, f, doc = null, exprOpt = null) {
  const exLayerId = exprOpt?.layerId ?? layer?.id;
  const exPrefix = exprOpt?.prefix ?? 'paramAnim';
  const out = {};
  const defs = effectDef?.params ?? [];
  const params = layer?.params ?? {};
  const anim = layer?.paramAnim ?? {};

  for (const pd of defs) {
    const key = pd.key;
    const a = anim[key];
    let v;
    if (a && Array.isArray(a.keys) && a.keys.length) v = evalProp(a, f);
    else if (key in params) v = params[key];
    else v = pd.default;
    if (doc && hasExpr(a) && (pd.type === 'float' || pd.type === 'int')) v = runExpr(a, Number(v) || 0, exprCtx(doc, exLayerId, `${exPrefix}.${key}`, f, null, a));
    out[key] = _coerce(pd, v);
  }
  // 정의에 없는 사용자 파라미터는 그대로 통과(방어적).
  for (const key of Object.keys(params)) {
    if (!(key in out)) out[key] = params[key];
  }
  return out;
}
