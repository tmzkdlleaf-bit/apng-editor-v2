// 익스프레션(R43) — 숫자 값을 수식으로 계산한다. DOM 없음.
//   자바스크립트를 실행하지 않는다(남이 준 프로젝트 파일에 든 코드가 돌지 않게). 작은 계산기를 직접 해석한다.
//
//   문법: 숫자, + - * / %, 괄호, 비교(< > <= >= == !=), 그리고·또는(&& || !), 조건(조건 ? 참 : 거짓),
//         함수 호출 f(a, b), 레이어 값 layer("이름").속성
//   값:   time(초), frame(프레임), fps, duration(초), frameCount, value(키프레임 값), index(레이어 순번, 1부터),
//         width·height(문서 크기), PI, E
//   함수: sin cos tan asin acos atan atan2 abs floor ceil round sign min max pow sqrt exp log
//         clamp(v,a,b) linear(t,t0,t1,v0,v1) ease(t,t0,t1,v0,v1) mix(a,b,t)
//         random() random(최대) random(최소,최대) — 프레임마다 바뀌는 결정론 난수
//         noise(x) — 부드러운 0~1 값(같은 x 면 같은 값)
//         wiggle(빈도, 크기) — value 를 중심으로 초당 '빈도'번 부드럽게 흔들림
//         loop(주기초) — time 을 주기로 되감은 값(0~주기)
//         loopOut() · loopOut("pingpong") — 마지막 키 뒤에서 처음~마지막 키 움직임을 되풀이(R44)
//         loopIn() · loopIn("pingpong")   — 첫 키 앞에서 되풀이(R44)
//         valueAt(초) — 이 값의 키프레임 값을 다른 시각에서 읽기(R44, 식은 적용 안 함)
//   결정론: 결과는 (문서, 레이어, 속성, 프레임)만으로 정해진다. 난수 씨앗 = 레이어 id + 속성 경로.
//
//   compileExpr(src) → { run(env) → 숫자, error: null | '한국어 문장' }  (같은 src 는 캐시)
//   runExpr(prop, value, ctx) → 숫자 — 식이 꺼져 있거나 틀리면 value 그대로
//   ctx = { doc, layerId, path, f, motions?, resolveLayer?(이름) → { x, y, scale, rotation, alpha },
//           valueAt?(프레임) → 키프레임 값, keyRange?: [첫 키 프레임, 마지막 키 프레임] | null }

const MAX_SRC = 2000;

// ── 낱말 나누기 ─────────────────────────────────────────
function _tokens(src) {
  const out = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if ((c >= '0' && c <= '9') || (c === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      let j = i;
      while (j < n && ((src[j] >= '0' && src[j] <= '9') || src[j] === '.')) j++;
      if (src[j] === 'e' || src[j] === 'E') { j++; if (src[j] === '+' || src[j] === '-') j++; while (j < n && src[j] >= '0' && src[j] <= '9') j++; }
      const v = Number(src.slice(i, j));
      if (!Number.isFinite(v)) throw new Error(`숫자를 읽을 수 없습니다: ${src.slice(i, j)}`);
      out.push({ t: 'num', v, p: i }); i = j; continue;
    }
    if (/[A-Za-z_가-힣]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_가-힣]/.test(src[j])) j++;
      out.push({ t: 'id', v: src.slice(i, j), p: i }); i = j; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      while (j < n && src[j] !== c) { s += src[j]; j++; }
      if (j >= n) throw new Error('따옴표가 닫히지 않았습니다');
      out.push({ t: 'str', v: s, p: i }); i = j + 1; continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '==', '!=', '&&', '||'].includes(two)) { out.push({ t: 'op', v: two, p: i }); i += 2; continue; }
    if ('+-*/%()<>!?:,.'.includes(c)) { out.push({ t: 'op', v: c, p: i }); i++; continue; }
    throw new Error(`쓸 수 없는 글자입니다: ${c}`);
  }
  out.push({ t: 'end', p: n });
  return out;
}

// ── 해석(재귀 하강) → 나무 ───────────────────────────────
function _parse(src) {
  const T = _tokens(src);
  let k = 0;
  const peek = () => T[k];
  const isOp = (v) => T[k].t === 'op' && T[k].v === v;
  const take = (v) => { if (!isOp(v)) throw new Error(`'${v}' 가 필요합니다`); k++; };

  function primary() {
    const tk = peek();
    if (tk.t === 'num') { k++; return { k: 'num', v: tk.v }; }
    if (tk.t === 'str') { k++; return { k: 'str', v: tk.v }; }
    if (isOp('(')) { k++; const e = ternary(); take(')'); return e; }
    if (tk.t === 'id') {
      k++;
      let node;
      if (isOp('(')) {
        k++;
        const args = [];
        if (!isOp(')')) { args.push(ternary()); while (isOp(',')) { k++; args.push(ternary()); } }
        take(')');
        node = { k: 'call', name: tk.v, args };
      } else node = { k: 'var', name: tk.v };
      while (isOp('.')) {
        k++;
        const m = peek();
        if (m.t !== 'id') throw new Error('점(.) 뒤에 속성 이름이 필요합니다');
        k++;
        node = { k: 'member', obj: node, name: m.v };
      }
      return node;
    }
    if (tk.t === 'end') throw new Error('식이 덜 끝났습니다');
    throw new Error(`여기에 '${tk.v}' 가 올 수 없습니다`);
  }
  function unary() {
    if (isOp('-')) { k++; return { k: 'neg', a: unary() }; }
    if (isOp('+')) { k++; return unary(); }
    if (isOp('!')) { k++; return { k: 'not', a: unary() }; }
    return primary();
  }
  const bin = (next, ops) => () => {
    let a = next();
    while (T[k].t === 'op' && ops.includes(T[k].v)) { const op = T[k].v; k++; a = { k: 'bin', op, a, b: next() }; }
    return a;
  };
  const mul = bin(unary, ['*', '/', '%']);
  const add = bin(mul, ['+', '-']);
  const cmp = bin(add, ['<', '>', '<=', '>=']);
  const eq = bin(cmp, ['==', '!=']);
  const and = bin(eq, ['&&']);
  const or = bin(and, ['||']);
  function ternary() {
    const c = or();
    if (isOp('?')) { k++; const a = ternary(); take(':'); const b = ternary(); return { k: 'tern', c, a, b }; }
    return c;
  }
  const root = ternary();
  if (peek().t !== 'end') throw new Error(`식 끝에 남는 것이 있습니다: '${peek().v}'`);
  return root;
}

// ── 결정론 난수·노이즈 ──────────────────────────────────
export function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
function _h(seed, i) {
  let x = (Math.imul((i | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ seed) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
function _noise(seed, x) {
  const i = Math.floor(x), t = x - i;
  const u = t * t * (3 - 2 * t);
  return _h(seed, i) * (1 - u) + _h(seed, i + 1) * u;
}

const FUN1 = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign,
  sqrt: Math.sqrt, exp: Math.exp, log: Math.log,
};
const NAMES_FUN = new Set([...Object.keys(FUN1), 'atan2', 'min', 'max', 'pow', 'clamp', 'linear', 'ease', 'mix', 'random', 'noise', 'wiggle', 'loop', 'layer', 'loopOut', 'loopIn', 'valueAt']);
const LOOP_TYPES = ['cycle', 'pingpong'];
const NAMES_VAR = new Set(['time', 'frame', 'fps', 'duration', 'frameCount', 'value', 'index', 'width', 'height', 'PI', 'E']);
export const EXPR_LAYER_PROPS = ['x', 'y', 'scale', 'rotation', 'alpha'];

function _lin(t, t0, t1, v0, v1, eased) {
  if (t1 === t0) return t <= t0 ? v0 : v1;
  let u = (t - t0) / (t1 - t0);
  u = Math.max(0, Math.min(1, u));
  if (eased) u = u * u * (3 - 2 * u);
  return v0 + (v1 - v0) * u;
}

// 나무를 미리 훑어 알 수 없는 이름·인자 수를 잡는다(쓰는 사람에게 바로 알려 주려고).
function _check(node) {
  switch (node.k) {
    case 'num': return;
    case 'str': throw new Error('글자는 layer("이름") 안에만 씁니다');
    case 'var': if (!NAMES_VAR.has(node.name)) throw new Error(`알 수 없는 이름입니다: ${node.name}`); return;
    case 'neg': case 'not': _check(node.a); return;
    case 'bin': _check(node.a); _check(node.b); return;
    case 'tern': _check(node.c); _check(node.a); _check(node.b); return;
    case 'member':
      if (node.obj.k !== 'call' || node.obj.name !== 'layer') throw new Error('점(.)은 layer("이름").속성 에만 쓸 수 있습니다');
      if (!EXPR_LAYER_PROPS.includes(node.name)) throw new Error(`layer 의 속성은 ${EXPR_LAYER_PROPS.join(', ')} 만 됩니다: ${node.name}`);
      _check(node.obj); return;
    case 'call': {
      if (!NAMES_FUN.has(node.name)) throw new Error(`알 수 없는 함수입니다: ${node.name}`);
      const n = node.args.length;
      const need = { atan2: [2, 2], pow: [2, 2], clamp: [3, 3], linear: [5, 5], ease: [5, 5], mix: [3, 3], random: [0, 2], noise: [1, 1], wiggle: [2, 2], loop: [1, 1], layer: [1, 1], min: [1, 99], max: [1, 99], loopOut: [0, 1], loopIn: [0, 1], valueAt: [1, 1] }[node.name] ?? [1, 1];
      if (n < need[0] || n > need[1]) throw new Error(`${node.name} 에 넣는 값 개수가 맞지 않습니다`);
      if (node.name === 'layer') {
        if (node.args[0].k !== 'str') throw new Error('layer 안에는 "레이어 이름"을 따옴표로 넣습니다');
      } else if (node.name === 'loopOut' || node.name === 'loopIn') {
        if (n && (node.args[0].k !== 'str' || !LOOP_TYPES.includes(node.args[0].v))) throw new Error(`${node.name} 안에는 "cycle" 이나 "pingpong" 만 넣습니다`);
      } else for (const a of node.args) _check(a);
      return;
    }
    default: throw new Error('알 수 없는 식입니다');
  }
}

function _eval(node, env) {
  switch (node.k) {
    case 'num': return node.v;
    case 'var': return env.vars[node.name];
    case 'neg': return -_eval(node.a, env);
    case 'not': return _eval(node.a, env) ? 0 : 1;
    case 'tern': return _eval(node.c, env) ? _eval(node.a, env) : _eval(node.b, env);
    case 'bin': {
      const op = node.op;
      if (op === '&&') return _eval(node.a, env) ? (_eval(node.b, env) ? 1 : 0) : 0;
      if (op === '||') return _eval(node.a, env) ? 1 : (_eval(node.b, env) ? 1 : 0);
      const a = _eval(node.a, env), b = _eval(node.b, env);
      switch (op) {
        case '+': return a + b; case '-': return a - b; case '*': return a * b;
        case '/': return a / b; case '%': return a % b;
        case '<': return a < b ? 1 : 0; case '>': return a > b ? 1 : 0;
        case '<=': return a <= b ? 1 : 0; case '>=': return a >= b ? 1 : 0;
        case '==': return a === b ? 1 : 0; case '!=': return a !== b ? 1 : 0;
      }
      return NaN;
    }
    case 'member': {
      const tr = env.layer(node.obj.args[0].v);
      return tr[node.name];
    }
    case 'call': {
      const nm = node.name;
      if (FUN1[nm]) return FUN1[nm](_eval(node.args[0], env));
      if (nm === 'loopOut' || nm === 'loopIn') return _loop(env, nm === 'loopOut', node.args[0]?.v ?? 'cycle');
      const A = node.args.map((a) => _eval(a, env));
      const v = env.vars;
      switch (nm) {
        case 'atan2': return Math.atan2(A[0], A[1]);
        case 'min': return Math.min(...A);
        case 'max': return Math.max(...A);
        case 'pow': return Math.pow(A[0], A[1]);
        case 'clamp': return Math.max(Math.min(A[1], A[2]), Math.min(Math.max(A[1], A[2]), A[0]));
        case 'linear': return _lin(A[0], A[1], A[2], A[3], A[4], false);
        case 'ease': return _lin(A[0], A[1], A[2], A[3], A[4], true);
        case 'mix': return A[0] + (A[1] - A[0]) * A[2];
        case 'random': {
          const r = _h(env.seed, Math.floor(v.frame) * 7919 + (env.rcount++));
          if (A.length === 0) return r;
          if (A.length === 1) return r * A[0];
          return A[0] + r * (A[1] - A[0]);
        }
        case 'noise': return _noise(env.seed ^ 0x5bd1e995, A[0]);
        case 'wiggle': {
          // 두 겹(기본 + 두 배 빈도 반 크기) 부드러운 노이즈, -1~1 → 크기만큼 value 주변으로
          const t = v.time * A[0];
          const n = (_noise(env.seed, t) * 2 - 1) * 0.67 + (_noise(env.seed ^ 0x27d4eb2d, t * 2 + 17.3) * 2 - 1) * 0.33;
          return v.value + n * A[1];
        }
        case 'loop': { const p = A[0]; if (!(p > 0)) return v.time; return ((v.time % p) + p) % p; }
        case 'valueAt': return env.valueAt ? env.valueAt(A[0] * v.fps) : v.value;
      }
      return NaN;
    }
  }
  return NaN;
}

// 키 반복: 첫 키 f0 ~ 마지막 키 f1 구간을 되풀이한 프레임에서 키프레임 값을 읽는다.
//   loopOut: f > f1 일 때만, loopIn: f < f0 일 때만(그 밖은 value 그대로). 키가 2개 미만이면 value.
function _loop(env, out, type) {
  const v = env.vars;
  const r = env.keyRange;
  if (!r || !env.valueAt || !(r[1] > r[0])) return v.value;
  const [f0, f1] = r, f = v.frame, span = f1 - f0;
  if (out ? f <= f1 : f >= f0) return v.value;
  const d = f - f0;                                 // 첫 키 기준(앞뒤 모두 같은 주기로)
  let m = ((d % span) + span) % span;
  if (type === 'pingpong' && Math.abs(Math.floor(d / span)) % 2 === 1) m = span - m;
  return env.valueAt(f0 + m);
}

const _cache = new Map();
export function compileExpr(src) {
  const s = String(src ?? '');
  let c = _cache.get(s);
  if (c) return c;
  try {
    if (!s.trim()) throw new Error('식이 비어 있습니다');
    if (s.length > MAX_SRC) throw new Error(`식이 너무 깁니다(${MAX_SRC}자까지)`);
    const tree = _parse(s);
    _check(tree);
    c = { tree, error: null, run: (env) => _eval(tree, env) };
  } catch (e) {
    c = { tree: null, error: e.message || String(e), run: null };
  }
  if (_cache.size > 500) _cache.clear();
  _cache.set(s, c);
  return c;
}

// 식이 켜져 있는가(값을 계산할 때 이것만 보면 된다).
export function hasExpr(prop) { return !!(prop && prop.expr && prop.expr.on && prop.expr.src); }

// 다른 레이어 참조 중 지금 계산하고 있는 것들(서로 참조 막기).
const _stack = new Set();

// 실행 중 오류(없는 레이어 이름·서로 참조·숫자가 아닌 결과). UI 가 보여 줄 수 있게 마지막 오류를 기억한다.
const _runErrors = new Map();   // key(layerId|path) → 문장
export function lastExprError(layerId, path) { return _runErrors.get(`${layerId ?? ''}|${path}`) ?? null; }

export function runExpr(prop, value, ctx) {
  if (!hasExpr(prop) || !ctx?.doc) return value;
  const c = compileExpr(prop.expr.src);
  const key = `${ctx.layerId ?? ''}|${ctx.path ?? ''}`;
  if (c.error) { _runErrors.set(key, c.error); return value; }
  if (_stack.has(key)) throw new ExprCycle(key);
  const doc = ctx.doc;
  const meta = doc.meta ?? {};
  const fps = meta.fps || 12;
  const f = ctx.f ?? 0;
  const order = doc.order ?? [];
  const env = {
    seed: hashStr(key),
    rcount: 0,
    vars: {
      time: f / fps, frame: f, fps, frameCount: meta.frameCount ?? 0, duration: (meta.frameCount ?? 0) / fps,
      value: typeof value === 'number' ? value : 0,
      index: Math.max(1, order.indexOf(ctx.layerId) + 1),
      width: meta.width ?? 0, height: meta.height ?? 0, PI: Math.PI, E: Math.E,
    },
    valueAt: ctx.valueAt ?? null,
    keyRange: ctx.keyRange ?? null,
    layer: (name) => {
      const tr = ctx.resolveLayer?.(name);
      if (!tr) throw new Error(`"${name}" 이름의 레이어가 없습니다`);
      return tr;
    },
  };
  _stack.add(key);
  try {
    const r = c.run(env);
    if (typeof r !== 'number' || !Number.isFinite(r)) { _runErrors.set(key, '계산 결과가 숫자가 아닙니다(0 으로 나누기 등)'); return value; }
    _runErrors.delete(key);
    return r;
  } catch (e) {
    if (e instanceof ExprCycle) {
      _runErrors.set(key, '레이어끼리 서로를 참조하고 있습니다');
      if (e.key !== key) throw e;   // 순환의 시작점까지 올라가 거기서 값으로 끝낸다
      return value;
    }
    _runErrors.set(key, e.message || String(e));
    return value;
  } finally {
    _stack.delete(key);
  }
}
class ExprCycle extends Error { constructor(key) { super('cycle'); this.key = key; } }

// 이름으로 레이어 찾기(같은 이름이 여럿이면 순서상 맨 위 = order 에서 마지막).
export function findLayerByName(doc, name) {
  const order = doc?.order ?? [];
  for (let i = order.length - 1; i >= 0; i--) { const l = doc.layers[order[i]]; if (l && l.name === name) return l; }
  for (const id of Object.keys(doc?.layers ?? {})) { const l = doc.layers[id]; if (l && l.name === name) return l; }
  return null;
}

// ── R44: 문서 안 식 모으기·이름 바꾸기 ──────────────────────────────
// 레이어 안 식이 있는 값 목록: [{ path, expr }]  (변형·효과 파라미터·쌓은 효과 파라미터)
export function listExprs(layer) {
  const out = [];
  if (!layer) return out;
  const tr = layer.transform ?? {};
  for (const k of Object.keys(tr)) if (tr[k]?.expr?.src) out.push({ path: `transform.${k}`, expr: tr[k].expr });
  const pa = layer.paramAnim ?? {};
  for (const k of Object.keys(pa)) if (pa[k]?.expr?.src) out.push({ path: `paramAnim.${k}`, expr: pa[k].expr });
  for (const fxId of Object.keys(layer.fx ?? {})) {
    const fpa = layer.fx[fxId]?.paramAnim ?? {};
    for (const k of Object.keys(fpa)) if (fpa[k]?.expr?.src) out.push({ path: `fx.${fxId}.paramAnim.${k}`, expr: fpa[k].expr });
  }
  return out;
}

// 식 글에서 layer("옛 이름") 을 layer("새 이름") 으로. 바뀐 게 없으면 원래 글 그대로.
//   새 이름에 " 가 있으면 ' 로 감싸고, 둘 다 있으면 바꾸지 않는다(이 계산기는 따옴표 안 따옴표를 못 읽음).
export function renameLayerInSrc(src, oldName, newName) {
  if (typeof src !== 'string' || oldName === newName) return src;
  const q = !newName.includes('"') ? '"' : !newName.includes("'") ? "'" : null;
  if (!q) return src;
  return src.replace(/layer\s*\(\s*(["'])(.*?)\1\s*\)/g, (m, _qq, name) => (name === oldName ? `layer(${q}${newName}${q})` : m));
}
