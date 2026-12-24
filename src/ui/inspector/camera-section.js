// 카메라 섹션(F2-6) — 화면 전체 X·Y·줌 키프레임.
// 카메라는 레이어가 아니라 doc.camera. setCameraProp 명령으로 값·키프레임을 다룬다.
// 타임라인 카메라 행을 누르면(editorState.cameraActive) 또는 키가 있으면 표시.
import { makeSectionShell } from './section-shell.js';
import { createNumberField } from '../controls/number-field.js';
import { evalProp } from '../../core/anim/prop.js';
import { cameraHasKeys } from '../timeline/rows.js';
import { createExprButton, createExprPanel, exprState } from '../controls/expr-editor.js';
import { hasExpr, runExpr } from '../../core/anim/expr.js';
import { exprCtx } from '../../core/anim/evaluate.js';

// R8-1: X/Y = 화면 이동(카메라가 +X 로 가면 그림은 왼쪽으로), 줌 = 화면 가운데 기준.
const PROPS = [
  { key: 'x',    label: '이동 X', min: -9999, max: 9999, step: 1,    def: 0,   mul: 1 },
  { key: 'y',    label: '이동 Y', min: -9999, max: 9999, step: 1,    def: 0,   mul: 1 },
  { key: 'zoom', label: '줌',     min: 10,    max: 1000, step: 1,    def: 100, mul: 100 }, // 표시 %, 저장 배율
];

export function createCameraSection(store, editorState) {
  const { section, body } = makeSectionShell('화면 카메라', false);
  let _batch = false;

  const fields = {}; const diamonds = {}; const exprBtns = {};
  // R44: 카메라 값의 식(문서 경로 camera.x 등, 레이어 id 없음)
  const exprPanel = createExprPanel(store, editorState);
  exprPanel.onChange = () => _refresh();

  for (const pd of PROPS) {
    const f = createNumberField({
      label: pd.label, min: pd.min, max: pd.max, step: pd.step, unit: pd.key === 'zoom' ? '%' : '',
      defaultValue: pd.def,
      onBegin() { if (_batch) return; _batch = true; store.begin('화면 카메라'); },
      onChange(v) { if (_batch) _set(pd.key, v / (pd.mul ?? 1)); },
      onCommit() { _batch = false; store.commit(); },
      onCancel() { _batch = false; store.cancel(); },
    });
    fields[pd.key] = f;
    const row = document.createElement('div'); row.className = 'prop-row';
    row.appendChild(f.el);
    // 키프레임 마름모
    const dia = document.createElement('button'); dia.className = 'kf-diamond';
    dia.title = '현재 프레임 키프레임';
    dia.addEventListener('click', (e) => { e.stopPropagation(); _toggleKey(pd.key); });
    f.el.appendChild(dia);
    diamonds[pd.key] = dia;
    const eb = createExprButton({ label: `화면 카메라 ${pd.label}`, onClick: () => {
      const path = `camera.${pd.key}`, cur = exprPanel.current();
      if (cur && cur.path === path) exprPanel.close(); else exprPanel.open({ id: null, path, label: `화면 카메라 ${pd.label}` });
    } });
    row.appendChild(eb.el);
    exprBtns[pd.key] = { eb, row };
    body.appendChild(row);
  }
  body.appendChild(exprPanel.el);

  function _set(key, value) {
    const es = editorState.get();
    // 키가 있으면 3D 카메라처럼 지금 프레임의 키로 넣는다(값만 바꾸는 명령은 거절된다).
    const keyed = es.autoKey || (store.get().camera?.[key]?.keys ?? []).length > 0;
    store.preview({ type: 'setCameraProp', prop: key, value, ...(keyed ? { f: es.f } : {}) });
  }
  function _toggleKey(key) {
    const es = editorState.get(); const doc = store.get();
    const prop = doc.camera?.[key]; if (!prop) return;
    const has = (prop.keys ?? []).some(k => k.f === es.f);
    if (has) store.apply({ type: 'removeCameraKey', prop: key, f: es.f });
    else store.apply({ type: 'setCameraProp', prop: key, value: evalProp(prop, es.f), f: es.f });
  }

  function _refresh() {
    if (_batch) return;
    const es = editorState.get();
    const doc = store.get();
    const show = es.cameraActive || cameraHasKeys(doc) || ['x', 'y', 'zoom'].some((k) => hasExpr(doc.camera?.[k]));
    section.style.display = show ? '' : 'none';
    if (!show) { if (exprPanel.current()) exprPanel.close(); return; }
    exprPanel.refresh();
    for (const pd of PROPS) {
      const prop = doc.camera?.[pd.key];
      let v = prop ? evalProp(prop, es.f) : pd.def / (pd.mul ?? 1);
      if (hasExpr(prop)) v = runExpr(prop, v, exprCtx(doc, null, `camera.${pd.key}`, es.f, null, prop));
      const st = exprState(doc, `camera.${pd.key}`, null);
      const cur = exprPanel.current();
      exprBtns[pd.key].eb.update({ ...st, open: !!(cur && cur.path === `camera.${pd.key}`) });
      exprBtns[pd.key].row.classList.toggle('has-expr', st.on);
      fields[pd.key].setValue(v * (pd.mul ?? 1));
      const atF = (prop?.keys ?? []).some(k => k.f === es.f);
      const any = (prop?.keys ?? []).length > 0;
      const dia = diamonds[pd.key];
      dia.classList.remove('on', 'other');
      if (atF) dia.classList.add('on'); else if (any) dia.classList.add('other');
    }
  }

  const unsubStore = store.subscribe({ any: true }, _refresh);
  const unsubES    = editorState.subscribe((p) => { if ('cameraActive' in p || 'f' in p || 'autoKey' in p) _refresh(); });
  _refresh();

  function destroy() { unsubStore(); unsubES(); }
  return { el: section, destroy };
}
