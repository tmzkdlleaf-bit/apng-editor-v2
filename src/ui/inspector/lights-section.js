// 인스펙터 조명 섹션(R49) — 3D 조명 목록(doc.lights3d). 종류 고르고 "조명 추가", 조명마다 켜기·색·종류·지우기와
//   움직일 수 있는 값(세기·위치·바라보는 점·원뿔·가장자리·그림자 진하기, 키프레임 마름모).
//   타임라인 "카메라" 단추(editorState.cameraActive)를 켜거나 조명이 하나라도 있으면 보인다. 3D 레이어만 조명을 받는다.
//   R23 이후 자리를 옮길 수 있게 화면 위치와 분리된 조각으로 만든다.
import { makeSectionShell } from './section-shell.js';
import { createNumberField } from '../controls/number-field.js';
import { createKeyToggle } from '../controls/key-toggle.js';
import { createDropdown } from '../controls/dropdown.js';
import { createColorField } from '../controls/color-field.js';
import { evalProp } from '../../core/anim/prop.js';
import { LIGHT_KINDS, LIGHT_KIND_LABEL } from '../../core/anim/lights.js';

const KIND_OPTS = LIGHT_KINDS.map((k) => ({ value: k, label: LIGHT_KIND_LABEL[k] }));
// 종류별로 보이는 값
const FIELDS = [
  { key: 'intensity', label: '세기', unit: '%', min: 0, max: 1000, step: 1, kinds: LIGHT_KINDS },
  { key: 'px', label: '위치 X', min: -99999, max: 99999, step: 1, kinds: ['parallel', 'point', 'spot'] },
  { key: 'py', label: '위치 Y', min: -99999, max: 99999, step: 1, kinds: ['parallel', 'point', 'spot'] },
  { key: 'pz', label: '위치 Z', min: -99999, max: 99999, step: 1, kinds: ['parallel', 'point', 'spot'] },
  { key: 'tx', label: '바라보는 점 X', min: -99999, max: 99999, step: 1, kinds: ['parallel', 'spot'] },
  { key: 'ty', label: '바라보는 점 Y', min: -99999, max: 99999, step: 1, kinds: ['parallel', 'spot'] },
  { key: 'tz', label: '바라보는 점 Z', min: -99999, max: 99999, step: 1, kinds: ['parallel', 'spot'] },
  { key: 'cone', label: '원뿔 각도', unit: '°', min: 1, max: 179, step: 1, kinds: ['spot'] },
  { key: 'feather', label: '가장자리 흐림', unit: '%', min: 0, max: 100, step: 1, kinds: ['spot'] },
  { key: 'dark', label: '그림자 진하기', unit: '%', min: 0, max: 100, step: 1, kinds: ['parallel', 'point', 'spot'], shadow: true },
];

function _row(labelText, controlEl) {
  const row = document.createElement('div'); row.className = 'prop-row';
  const label = document.createElement('label'); label.className = 'num-label'; label.textContent = labelText;
  row.append(label, controlEl);
  return row;
}

export function createLightsSection(store, editorState) {
  const { section, body } = makeSectionShell('조명', false);

  // 추가 줄: 종류 + 단추
  const addRow = document.createElement('div'); addRow.className = 'prop-row light-add';
  let addKind = 'point';
  const kindDd = createDropdown({ ariaLabel: '추가할 조명 종류', options: KIND_OPTS, value: addKind, onChange: (v) => { addKind = v; } });
  const addBtn = document.createElement('button'); addBtn.type = 'button'; addBtn.className = 'quiet sm'; addBtn.textContent = '조명 추가';
  addBtn.addEventListener('click', () => store.apply({ type: 'addLight', kind: addKind }));
  addRow.append(kindDd.el, addBtn);
  body.appendChild(addRow);

  const hint = document.createElement('div'); hint.className = 'three-d-hint light-hint';
  hint.textContent = '조명은 3D 레이어만 비춥니다. 조명이 없으면 원래 밝기 그대로입니다.';
  body.appendChild(hint);

  const listEl = document.createElement('div'); listEl.className = 'light-list';
  body.appendChild(listEl);

  let _blocks = [];      // [{ id, kind, el, refresh(), destroy() }]
  let _sig = '';
  let _batch = false;

  function _build() {
    for (const b of _blocks) b.destroy();
    _blocks = [];
    listEl.textContent = '';
    for (const L of (store.get().lights3d ?? [])) _blocks.push(_makeBlock(L.id, L.kind));
    for (const b of _blocks) listEl.appendChild(b.el);
  }

  function _makeBlock(id, kind) {
    const el = document.createElement('div'); el.className = 'light-block'; el.dataset.lightId = id;
    const get = () => (store.get().lights3d ?? []).find((L) => L.id === id);

    const head = document.createElement('div'); head.className = 'prop-row light-head';
    const onLab = document.createElement('label'); onLab.className = 'three-d-switch';
    const onBox = document.createElement('input'); onBox.type = 'checkbox';
    const name = document.createElement('span'); name.className = 'light-name';
    onLab.append(onBox, name);
    const del = document.createElement('button'); del.type = 'button'; del.className = 'quiet sm'; del.textContent = '지우기';
    head.append(onLab, del);
    el.appendChild(head);
    onBox.addEventListener('change', () => store.apply({ type: 'setLight', id, patch: { on: onBox.checked } }));
    del.addEventListener('click', () => store.apply({ type: 'removeLight', id }));

    const kdd = createDropdown({ ariaLabel: '조명 종류', options: KIND_OPTS, value: kind, onChange: (v) => store.apply({ type: 'setLight', id, patch: { kind: v } }) });
    el.appendChild(_row('종류', kdd.el));
    const col = createColorField({
      value: '#ffffff',
      onInput: (hex) => { if (!_batch) { _batch = true; store.begin('조명 색'); } store.preview({ type: 'setLight', id, patch: { color: hex } }); },
      onChange: (hex) => { if (!_batch) { _batch = true; store.begin('조명 색'); } store.preview({ type: 'setLight', id, patch: { color: hex } }); _batch = false; store.commit(); },
    });
    el.appendChild(_row('색', col.el));

    let castBox = null;
    if (kind !== 'ambient') {
      const castLab = document.createElement('label'); castLab.className = 'prop-row three-d-switch';
      castBox = document.createElement('input'); castBox.type = 'checkbox';
      const t = document.createElement('span'); t.textContent = '그림자 드리우기';
      const h = document.createElement('span'); h.className = 'three-d-hint'; h.textContent = '그림자 드리우기를 켠 3D 레이어가 가립니다';
      castLab.append(castBox, t, h);
      el.appendChild(castLab);
      castBox.addEventListener('change', () => store.apply({ type: 'setLight', id, patch: { cast: castBox.checked } }));
    }

    const fields = [];
    for (const fd of FIELDS.filter((x) => x.kinds.includes(kind))) {
      const fo = createNumberField({
        label: fd.label, step: fd.step, min: fd.min, max: fd.max, unit: fd.unit ?? '', defaultValue: 0,
        onBegin() { if (_batch) return; _batch = true; store.begin('조명'); },
        onChange(v) {
          if (!_batch) return;
          const es = editorState.get(); const prop = get()?.[fd.key];
          const keyed = es.autoKey || (prop?.keys ?? []).length > 0;
          store.preview({ type: 'setLightProp', id, prop: fd.key, value: v, ...(keyed ? { f: es.f } : {}) });
        },
        onCommit() { _batch = false; store.commit(); },
        onCancel() { _batch = false; store.cancel(); },
      });
      fo.el.dataset.lightProp = fd.key;
      const kt = createKeyToggle({ onDiamond: () => {
        const es = editorState.get(); const prop = get()?.[fd.key]; if (!prop) return;
        if ((prop.keys ?? []).some((k) => k.f === es.f)) store.apply({ type: 'removeLightKey', id, prop: fd.key, f: es.f });
        else store.apply({ type: 'setLightProp', id, prop: fd.key, value: Number(evalProp(prop, es.f)), f: es.f });
      } });
      fo.el.appendChild(kt.el);
      const row = document.createElement('div'); row.className = 'prop-row'; row.appendChild(fo.el);
      el.appendChild(row);
      fields.push({ fd, fo, kt, row });
    }

    return {
      id, kind, el,
      refresh() {
        const L = get(); if (!L) return;
        const es = editorState.get();
        name.textContent = L.name || LIGHT_KIND_LABEL[L.kind];
        onBox.checked = L.on !== false;
        kdd.setValue(L.kind);
        col.setValue(L.color);
        if (castBox) castBox.checked = !!L.cast;
        for (const { fd, fo, kt, row } of fields) {
          const prop = L[fd.key];
          const v = prop ? Number(evalProp(prop, es.f)) : 0;
          fo.setValue(Math.round(v * 100) / 100);
          const keys = prop?.keys ?? [];
          kt.update({ diamond: keys.some((k) => k.f === es.f) ? 'on' : (keys.length ? 'other' : ''), hasKeys: keys.length > 0 });
          if (fd.shadow) row.style.display = L.cast ? '' : 'none';
        }
      },
      destroy() { kdd.destroy?.(); col.destroy?.(); },
    };
  }

  function _refresh() {
    if (_batch) return;
    const es = editorState.get();
    const list = store.get().lights3d ?? [];
    const show = es.cameraActive || list.length > 0;
    section.style.display = show ? '' : 'none';
    if (!show) return;
    const sig = list.map((L) => `${L.id}:${L.kind}`).join('|');
    if (sig !== _sig) { _sig = sig; _build(); }
    for (const b of _blocks) b.refresh();
  }

  const unsubStore = store.subscribe({ any: true }, _refresh);
  const unsubES = editorState.subscribe((p) => { if ('cameraActive' in p || 'f' in p || 'autoKey' in p) _refresh(); });
  _refresh();
  return { el: section, destroy() { unsubStore(); unsubES(); for (const b of _blocks) b.destroy(); kindDd.destroy?.(); } };
}
