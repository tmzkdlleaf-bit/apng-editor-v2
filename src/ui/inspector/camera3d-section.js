// 인스펙터 3D 카메라 섹션(R46) — "3D 카메라" 스위치 + 위치 X/Y/Z · 바라보는 점 X/Y/Z · 화각(키프레임 마름모·식 단추).
//   카메라는 레이어가 아니라 doc.camera3d. 타임라인 "카메라" 단추(editorState.cameraActive)를 켜거나,
//   3D 카메라가 켜져 있으면 보인다. 3D 레이어만 이 카메라로 보인다(2D 레이어는 그대로).
//   R23 이후 자리를 옮길 수 있게 화면 위치와 분리된 조각으로 만든다.
import { makeSectionShell } from './section-shell.js';
import { createNumberField } from '../controls/number-field.js';
import { createKeyToggle } from '../controls/key-toggle.js';
import { evalProp } from '../../core/anim/prop.js';
import { CAM3D_KEYS } from '../../core/anim/three-d.js';
import { createExprButton, createExprPanel, exprState } from '../controls/expr-editor.js';
import { hasExpr, runExpr } from '../../core/anim/expr.js';
import { exprCtx } from '../../core/anim/evaluate.js';

const LABELS = {
  px: '위치 X', py: '위치 Y', pz: '위치 Z',
  tx: '바라보는 점 X', ty: '바라보는 점 Y', tz: '바라보는 점 Z',
  fov: '화각',
};
const PROPS = CAM3D_KEYS.map((key) => (key === 'fov'
  ? { key, label: LABELS[key], min: 1, max: 170, step: 0.1, unit: '°' }
  : { key, label: LABELS[key], min: -99999, max: 99999, step: 1, unit: '' }));

export function camera3DHasKeys(doc) {
  const c = doc?.camera3d; if (!c) return false;
  return CAM3D_KEYS.some((k) => (c[k]?.keys ?? []).length > 0);
}

export function createCamera3DSection(store, editorState) {
  const { section, body } = makeSectionShell('3D 카메라', false);

  const swRow = document.createElement('label');
  swRow.className = 'prop-row three-d-switch';
  const sw = document.createElement('input'); sw.type = 'checkbox';
  const swText = document.createElement('span'); swText.textContent = '3D 카메라 켜기';
  const swHint = document.createElement('span'); swHint.className = 'three-d-hint';
  swHint.textContent = '3D 레이어만 이 카메라로 보입니다';
  swRow.append(sw, swText, swHint);
  body.appendChild(swRow);

  // R47: 3D 공간 규칙(깊이 순서·3D 부모) — 카메라 켜기와 따로. R47 전에 3D 를 쓰던 파일은 꺼져 있다.
  const spRow = document.createElement('label');
  spRow.className = 'prop-row three-d-switch';
  const sp = document.createElement('input'); sp.type = 'checkbox';
  const spText = document.createElement('span'); spText.textContent = '깊이 순서·3D 부모';
  const spHint = document.createElement('span'); spHint.className = 'three-d-hint';
  spHint.textContent = '먼 3D 레이어부터 그리고, 3D 그룹·대상의 회전을 물려받습니다';
  spRow.append(sp, spText, spHint);
  body.appendChild(spRow);
  sp.addEventListener('change', () => { store.apply({ type: 'setSpace3D', on: sp.checked }); });

  const fieldsWrap = document.createElement('div');
  body.appendChild(fieldsWrap);
  const fields = {}, kts = {}, ebs = {};
  const exprPanel = createExprPanel(store, editorState);
  exprPanel.onChange = () => _refresh();
  let _batch = false;

  for (const pd of PROPS) {
    const fo = createNumberField({
      label: pd.label, step: pd.step, min: pd.min, max: pd.max, unit: pd.unit, defaultValue: 0,
      onBegin() { if (_batch) return; _batch = true; store.begin('3D 카메라'); },
      onChange(v) {
        if (!_batch) return;
        const es = editorState.get();
        const prop = store.get().camera3d?.[pd.key];
        const keyed = es.autoKey || (prop?.keys ?? []).length > 0;
        store.preview({ type: 'setCameraProp', cam: '3d', prop: pd.key, value: v, ...(keyed ? { f: es.f } : {}) });
      },
      onCommit() { _batch = false; store.commit(); },
      onCancel() { _batch = false; store.cancel(); },
    });
    fo.el.dataset.cam3d = pd.key;
    const kt = createKeyToggle({ onDiamond: () => _toggleKey(pd.key) });
    fo.el.appendChild(kt.el);
    const eb = createExprButton({ label: `3D 카메라 ${pd.label}`, onClick: () => {
      const path = `camera3d.${pd.key}`, cur = exprPanel.current();
      if (cur && cur.path === path) exprPanel.close(); else exprPanel.open({ id: null, path, label: `3D 카메라 ${pd.label}` });
    } });
    kt.el.appendChild(eb.el);
    const row = document.createElement('div'); row.className = 'prop-row';
    row.appendChild(fo.el);
    fieldsWrap.appendChild(row);
    fields[pd.key] = fo; kts[pd.key] = kt; ebs[pd.key] = eb;
  }
  fieldsWrap.appendChild(exprPanel.el);

  sw.addEventListener('change', () => { store.apply({ type: 'setCamera3D', on: sw.checked }); });

  function _toggleKey(key) {
    const es = editorState.get(); const doc = store.get();
    const prop = doc.camera3d?.[key]; if (!prop) return;
    const has = (prop.keys ?? []).some((k) => k.f === es.f);
    if (has) store.apply({ type: 'removeCameraKey', cam: '3d', prop: key, f: es.f });
    else store.apply({ type: 'setCameraProp', cam: '3d', prop: key, value: Number(evalProp(prop, es.f)), f: es.f });
  }

  function _refresh() {
    if (_batch) return;
    const es = editorState.get();
    const doc = store.get();
    const on = !!doc.camera3d?.on;
    const show = es.cameraActive || on || camera3DHasKeys(doc);
    section.style.display = show ? '' : 'none';
    if (!show) { if (exprPanel.current()) exprPanel.close(); return; }
    sw.checked = on;
    sp.checked = doc.camera3d?.space3d !== false;
    fieldsWrap.style.display = on ? '' : 'none';
    if (!on) { if (exprPanel.current()) exprPanel.close(); return; }
    exprPanel.refresh();
    for (const pd of PROPS) {
      const prop = doc.camera3d?.[pd.key];
      let v = prop ? Number(evalProp(prop, es.f)) : 0;
      const path = `camera3d.${pd.key}`;
      if (hasExpr(prop)) v = runExpr(prop, v, exprCtx(doc, null, path, es.f, null, prop));
      fields[pd.key].setValue(pd.key === 'fov' ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100);
      const keys = prop?.keys ?? [];
      kts[pd.key].update({ diamond: keys.some((k) => k.f === es.f) ? 'on' : (keys.length ? 'other' : ''), hasKeys: keys.length > 0 });
      const st = exprState(doc, path, null);
      const cur = exprPanel.current();
      ebs[pd.key].update({ ...st, open: !!(cur && cur.path === path) });
      fields[pd.key].el.classList.toggle('has-expr', st.on);
    }
  }

  const unsubStore = store.subscribe({ any: true }, _refresh);
  const unsubES = editorState.subscribe((p) => { if ('cameraActive' in p || 'f' in p || 'autoKey' in p) _refresh(); });
  _refresh();
  return { el: section, destroy() { unsubStore(); unsubES(); } };
}
