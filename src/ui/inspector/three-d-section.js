// 인스펙터 3D 섹션(R45) — "3D 레이어" 스위치 + 깊이(Z)·X 회전·Y 회전(키프레임 마름모·식 단추).
//   그림 종류(이미지·움직이는 그림·글자·도형)를 고른 때만 보인다. 스위치는 set3D 명령(되돌리기 1건).
//   R23 이후 자리를 옮길 수 있게 화면 위치와 분리된 조각으로 만든다.
import { makeSectionShell } from './section-shell.js';
import { createNumberField } from '../controls/number-field.js';
import { createKeyToggle } from '../controls/key-toggle.js';
import { buildPropCmd } from '../canvas/edit-prop.js';
import { evalProp } from '../../core/anim/prop.js';
import { getProp } from '../../core/anim/props.js';
import { THREE_D_TYPES } from '../../core/anim/three-d.js';
import { materialOf } from '../../core/anim/lights.js';
import { createExprButton, createExprPanel, exprState } from '../controls/expr-editor.js';
import { hasExpr, runExpr } from '../../core/anim/expr.js';
import { exprCtx } from '../../core/anim/evaluate.js';

const PROPS = [
  { path: 'transform.z',         label: '깊이(Z)', step: 1, min: -99999, max: 99999, unit: '' },
  { path: 'transform.rotationX', label: 'X 회전',  step: 1, min: -3600,  max: 3600,  unit: '°' },
  { path: 'transform.rotationY', label: 'Y 회전',  step: 1, min: -3600,  max: 3600,  unit: '°' },
];

export function createThreeDSection(store, editorState) {
  const { section, body } = makeSectionShell('3D', false);

  const swRow = document.createElement('label');
  swRow.className = 'prop-row three-d-switch';
  const sw = document.createElement('input'); sw.type = 'checkbox';
  const swText = document.createElement('span'); swText.textContent = '3D 레이어';
  const swHint = document.createElement('span'); swHint.className = 'three-d-hint';
  swHint.textContent = '깊이와 기울기로 원근이 생깁니다';
  swRow.append(sw, swText, swHint);
  body.appendChild(swRow);

  const fieldsWrap = document.createElement('div');
  body.appendChild(fieldsWrap);
  const fields = {}, kts = {}, ebs = {};
  const exprPanel = createExprPanel(store, editorState);
  exprPanel.onChange = () => _refresh();
  let _batch = false;

  const _ids = () => {
    const doc = store.get();
    return editorState.get().selection.filter((id) => doc.layers[id] && THREE_D_TYPES.has(doc.layers[id].type));
  };

  for (const pd of PROPS) {
    const fo = createNumberField({
      label: pd.label, step: pd.step, min: pd.min, max: pd.max, unit: pd.unit, defaultValue: 0,
      onBegin() { if (_batch) return; _batch = true; store.begin('3D'); },
      onChange(v) {
        if (!_batch) return;
        const es = editorState.get(); const doc = store.get();
        const cmds = _ids().map((id) => buildPropCmd(doc, id, pd.path, v, es.f, es.autoKey));
        if (cmds.length) store.preview(cmds.length === 1 ? cmds[0] : { type: 'batch', cmds });
      },
      onCommit() { _batch = false; store.commit(); },
      onCancel() { _batch = false; store.cancel(); },
    });
    const kt = createKeyToggle({ onDiamond: () => _toggleKey(pd.path) });
    fo.el.appendChild(kt.el);
    const eb = createExprButton({ label: pd.label, onClick: () => {
      const ids = _ids(); if (ids.length !== 1) return;
      const cur = exprPanel.current();
      if (cur && cur.id === ids[0] && cur.path === pd.path) exprPanel.close();
      else exprPanel.open({ id: ids[0], path: pd.path, label: pd.label });
    } });
    kt.el.appendChild(eb.el);
    const row = document.createElement('div'); row.className = 'prop-row';
    row.appendChild(fo.el);
    fieldsWrap.appendChild(row);
    fields[pd.path] = fo; kts[pd.path] = kt; ebs[pd.path] = eb;
  }
  fieldsWrap.appendChild(exprPanel.el);

  sw.addEventListener('change', () => {
    const ids = _ids(); if (!ids.length) return;
    store.apply({ type: 'set3D', ids, on: sw.checked });
  });

  // R49: 재질 — 빛 받기 · 그림자 드리우기 · 그림자 받기(그룹 빼고, 3D 가 켜졌을 때)
  const matWrap = document.createElement('div'); matWrap.className = 'three-d-material';
  const MATS = [['lit', '빛 받기'], ['cast', '그림자 드리우기'], ['accept', '그림자 받기']];
  const matBoxes = {};
  for (const [key, label] of MATS) {
    const lab = document.createElement('label'); lab.className = 'prop-row three-d-switch';
    const box = document.createElement('input'); box.type = 'checkbox'; box.dataset.mat = key;
    const t = document.createElement('span'); t.textContent = label;
    lab.append(box, t);
    matWrap.appendChild(lab);
    box.addEventListener('change', () => store.apply({ type: 'setMaterial', ids: _ids().filter((id) => store.get().layers[id]?.type !== 'group'), key, value: box.checked }));
    matBoxes[key] = box;
  }
  body.appendChild(matWrap);

  function _toggleKey(path) {
    const es = editorState.get(); const doc = store.get();
    const ids = _ids(); if (!ids.length) return;
    const f = es.f;
    const allAt = ids.every((id) => (getProp(doc.layers[id], path)?.keys ?? []).some((k) => k.f === f));
    const cmds = [];
    for (const id of ids) {
      const prop = getProp(doc.layers[id], path); if (!prop) continue;
      const at = (prop.keys ?? []).some((k) => k.f === f);
      if (allAt) { if (at) cmds.push({ type: 'removeKey', id, path, f }); }
      else if (!at) cmds.push({ type: 'setProp', id, path, value: evalProp(prop, f), f });
    }
    if (cmds.length) store.apply(cmds.length === 1 ? cmds[0] : { type: 'batch', cmds });
  }

  function _refresh() {
    if (_batch) return;
    const ids = _ids();
    const all = editorState.get().selection;
    const show = ids.length > 0 && ids.length === all.length;
    section.style.display = show ? '' : 'none';
    if (!show) { if (exprPanel.current()) exprPanel.close(); return; }
    const doc = store.get(); const f = editorState.get().f;
    // R47: 그룹은 자신을 판으로 그리지 않고 안의 3D 레이어에 깊이·회전을 물려준다
    swHint.textContent = ids.every((id) => doc.layers[id].type === 'group')
      ? '안의 3D 레이어가 깊이와 회전을 물려받습니다' : '깊이와 기울기로 원근이 생깁니다';
    const ons = ids.map((id) => !!doc.layers[id].threeD);
    const allOn = ons.every(Boolean), anyOn = ons.some(Boolean);
    sw.checked = allOn; sw.indeterminate = anyOn && !allOn;
    fieldsWrap.style.display = allOn ? '' : 'none';
    const cur = exprPanel.current();
    if (cur && (ids.length !== 1 || cur.id !== ids[0] || !allOn)) exprPanel.close(); else exprPanel.refresh();
    const leafIds = ids.filter((id) => doc.layers[id].type !== 'group');
    matWrap.style.display = (allOn && leafIds.length) ? '' : 'none';
    for (const [key] of MATS) {
      const vs = leafIds.map((id) => materialOf(doc.layers[id])[key]);
      matBoxes[key].checked = vs.length > 0 && vs.every(Boolean);
      matBoxes[key].indeterminate = vs.some(Boolean) && !vs.every(Boolean);
    }
    if (!allOn) return;
    for (const pd of PROPS) {
      const vals = ids.map((id) => {
        const p = getProp(doc.layers[id], pd.path);
        let v = p ? Number(evalProp(p, f)) || 0 : 0;
        if (hasExpr(p)) v = runExpr(p, v, exprCtx(doc, id, pd.path, f, null, p));
        return v;
      });
      if (vals.every((v) => Math.abs(v - vals[0]) < 1e-6)) fields[pd.path].setValue(vals[0]); else fields[pd.path].setMixed(vals[0]);
      const props = ids.map((id) => getProp(doc.layers[id], pd.path));
      kts[pd.path].update({ diamond: props.every((p) => (p?.keys ?? []).some((k) => k.f === f)) ? 'on' : (props.some((p) => (p?.keys ?? []).length) ? 'other' : ''), hasKeys: props.some((p) => (p?.keys ?? []).length) });
      const st = ids.length === 1 ? exprState(doc.layers[ids[0]], pd.path) : { has: false, on: false, error: false };
      const c2 = exprPanel.current();
      ebs[pd.path].update({ ...st, open: !!(c2 && c2.path === pd.path), disabled: ids.length !== 1 });
      fields[pd.path].el.classList.toggle('has-expr', st.on);
    }
  }

  const unsubStore = store.subscribe({ any: true }, _refresh);
  const unsubES = editorState.subscribe((p) => { if ('selection' in p || 'f' in p) _refresh(); });
  _refresh();
  return { el: section, destroy() { unsubStore(); unsubES(); } };
}
