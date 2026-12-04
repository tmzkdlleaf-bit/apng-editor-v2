// 익스프레션 편집 조각(R43) — 속성 패널 어디서나 쓰는 "식" 단추와 식 입력 칸.
//   R23 이후 자리를 옮길 수 있게 화면 위치와 분리된 조각으로 만든다.
//
// createExprButton({ label, onClick }) → { el, update({ on, has, error, open, disabled }) }
//   has: 식이 저장돼 있음 / on: 켜져 있음 / error: 식에 오류 / open: 지금 입력 칸이 이 값을 보고 있음
//
// createExprPanel(store, editorState) → { el, open({ id, path, label }), close(), refresh(), current() }
//   id: 레이어 id, path: 'transform.rotation' · 'paramAnim.speed' · 'fx.<id>.paramAnim.speed' 처럼 레이어 안 경로.
//   카메라(R44): id = null, path = 'camera.x' · 'camera.y' · 'camera.zoom' (문서 안 경로).
//   입력을 바꾸면 바로 문법 검사만 하고, 칸을 벗어나거나 Ctrl+Enter 에서 저장(되돌리기 1건).
import { compileExpr, runExpr, lastExprError } from '../../core/anim/expr.js';
import { exprCtx } from '../../core/anim/evaluate.js';
import { evalProp } from '../../core/anim/prop.js';
import { getProp } from '../../core/anim/props.js';

export function createExprButton({ label = '', onClick } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'expr-btn';
  b.textContent = '식';
  b.title = `${label} 식(익스프레션)`;
  b.setAttribute('aria-label', `${label} 식 편집`);
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick?.(); });
  function update({ on = false, has = false, error = false, open = false, disabled = false } = {}) {
    b.classList.toggle('is-on', on);
    b.classList.toggle('is-off', has && !on);
    b.classList.toggle('is-error', error);
    b.classList.toggle('is-open', open);
    b.disabled = disabled;
    b.setAttribute('aria-pressed', open ? 'true' : 'false');
  }
  return { el: b, update };
}

const EXAMPLES = [
  { label: '출렁임', src: 'value + sin(time * 3) * 20' },
  { label: '흔들기', src: 'wiggle(2, 15)' },
  { label: '계속 돌기', src: 'time * 90' },
  { label: '키 되풀이', src: 'loopOut()' },
  { label: '다른 레이어 따라가기', src: 'layer("레이어 이름").x + 100' },
];

export function createExprPanel(store, editorState) {
  const el = document.createElement('div');
  el.className = 'expr-panel';
  el.hidden = true;

  const head = document.createElement('div'); head.className = 'expr-head';
  const title = document.createElement('span'); title.className = 'expr-title';
  const onLabel = document.createElement('label'); onLabel.className = 'expr-on';
  const onChk = document.createElement('input'); onChk.type = 'checkbox';
  const onText = document.createElement('span'); onText.textContent = '사용';
  onLabel.append(onChk, onText);
  const closeBtn = document.createElement('button'); closeBtn.type = 'button'; closeBtn.className = 'quiet sm'; closeBtn.textContent = '닫기';
  head.append(title, onLabel, closeBtn);

  const ta = document.createElement('textarea');
  ta.className = 'expr-input';
  ta.rows = 3;
  ta.spellcheck = false;
  ta.placeholder = 'value + sin(time * 3) * 20';
  ta.setAttribute('aria-label', '식');

  const status = document.createElement('div'); status.className = 'expr-status'; status.setAttribute('role', 'status');

  const ex = document.createElement('div'); ex.className = 'expr-examples';
  for (const e of EXAMPLES) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'quiet sm'; b.textContent = e.label;
    b.title = e.src;
    b.addEventListener('click', () => { ta.value = e.src; _validate(); _save(true); ta.focus(); });
    ex.appendChild(b);
  }

  const foot = document.createElement('div'); foot.className = 'expr-foot';
  const help = document.createElement('span'); help.className = 'expr-help';
  help.textContent = 'time 초 · frame 프레임 · value 키프레임 값 · wiggle(빈도, 크기) · loopOut() · valueAt(초) · layer("이름").x';
  const clearBtn = document.createElement('button'); clearBtn.type = 'button'; clearBtn.className = 'quiet sm'; clearBtn.textContent = '식 지우기';
  foot.append(help, clearBtn);

  el.append(head, ta, status, ex, foot);

  let target = null;   // { id, path, label }

  function _root() {
    if (!target) return null;
    const doc = store.get();
    return target.id == null ? doc : doc.layers[target.id];
  }
  function _prop() {
    const r = _root();
    return r ? getProp(r, target.path) : null;
  }

  function _validate() {
    const src = ta.value;
    if (!src.trim()) { status.textContent = '식을 넣으면 키프레임 대신 이 식으로 값을 계산합니다.'; status.classList.remove('is-error'); return null; }
    const c = compileExpr(src);
    if (c.error) { status.textContent = `오류: ${c.error}`; status.classList.add('is-error'); return c.error; }
    // 지금 프레임에서 실제로 계산해 보고 값(또는 실행 오류)을 보인다.
    const doc = store.get();
    const f = editorState.get().f;
    const prop = _prop();
    const base = prop ? Number(evalProp(prop, f)) || 0 : 0;
    const v = runExpr({ ...(prop ?? {}), expr: { on: true, src } }, base, exprCtx(doc, target.id, target.path, f, null, prop));
    const err = lastExprError(target.id, target.path);
    if (err) { status.textContent = `오류: ${err}`; status.classList.add('is-error'); return err; }
    status.textContent = `지금 프레임 값: ${Math.round(v * 1000) / 1000}`;
    status.classList.remove('is-error');
    return null;
  }

  function _save(forceOn = false) {
    if (!target) return;
    const prop = _prop();
    const src = ta.value;
    const cur = prop?.expr;
    if (!src.trim()) {
      if (cur) store.apply({ type: 'setExpr', id: target.id, path: target.path, expr: null });
      onChk.checked = false;
      return;
    }
    const on = forceOn || !cur ? true : onChk.checked;
    if (cur && cur.src === src && cur.on === on) return;
    store.apply({ type: 'setExpr', id: target.id, path: target.path, expr: { on, src } });
    onChk.checked = on;
  }

  ta.addEventListener('input', () => _validate());
  ta.addEventListener('change', () => _save());
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();   // 편집 중 단축키(삭제·재생 등)가 먹지 않게
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); _save(); _validate(); }
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  onChk.addEventListener('change', () => {
    if (!target) return;
    const src = ta.value;
    if (!src.trim()) { onChk.checked = false; return; }
    store.apply({ type: 'setExpr', id: target.id, path: target.path, expr: { on: onChk.checked, src } });
  });
  clearBtn.addEventListener('click', () => {
    if (!target) return;
    if (_prop()?.expr) store.apply({ type: 'setExpr', id: target.id, path: target.path, expr: null });
    ta.value = ''; onChk.checked = false; _validate();
  });
  closeBtn.addEventListener('click', () => close());

  function open(t) {
    target = t;
    title.textContent = `식 · ${t.label}`;
    const e = _prop()?.expr;
    ta.value = e?.src ?? '';
    onChk.checked = !!e?.on;
    el.hidden = false;
    _validate();
    onChange?.();
  }
  function close() {
    if (target && ta.value !== (_prop()?.expr?.src ?? '')) _save();
    target = null;
    el.hidden = true;
    onChange?.();
  }
  // 문서·프레임이 바뀌면(다른 곳에서 되돌리기 등) 칸을 맞춘다. 입력 중이면 글은 건드리지 않는다.
  function refresh() {
    if (!target) return;
    if (!_root()) { close(); return; }
    const e = _prop()?.expr;
    if (document.activeElement !== ta) ta.value = e?.src ?? '';
    onChk.checked = !!e?.on;
    _validate();
  }
  let onChange = null;
  return {
    el, open, close, refresh,
    current: () => target,
    set onChange(fn) { onChange = fn; },
  };
}

// 한 값의 식 상태(단추 표시용). root = 레이어(카메라면 문서), layerId 는 카메라면 null.
export function exprState(root, path, layerId = root?.id) {
  const p = root ? getProp(root, path) : null;
  const e = p?.expr;
  if (!e || !e.src) return { has: false, on: false, error: false };
  const c = compileExpr(e.src);
  return { has: true, on: !!e.on, error: !!c.error || !!(e.on && lastExprError(layerId ?? null, path)) };
}
