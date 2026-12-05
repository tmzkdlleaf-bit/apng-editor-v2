// 문서 설정 명령 — 메타·캔버스 크기·에셋·문서 교체·부품 넣기·세트·카메라 키.
//   (R23d item 12: commands.js 에서 종류별로 떼어냄, 동작 동일)
import { _pa, _get } from '../patch.js';
import { CAM3D_KEYS, defaultCamera3DValues } from '../../anim/three-d.js';
import { LIGHT_KINDS, LIGHT_PROPS, LIGHT_KIND_LABEL, lightDefaults } from '../../anim/lights.js';
import { newId } from '../schema.js';

export const docCommands = {
  // R37: 장면 표시 하나 넣기/빼기(그 프레임에 있으면 빼고, 없으면 넣는다).
  toggleMarker(doc, cmd, patches) {
    const f = Math.max(0, Math.round(cmd.f));
    const cur = Array.isArray(doc.markers) ? doc.markers : [];
    const has = cur.some((m) => m.f === f);
    const next = has ? cur.filter((m) => m.f !== f) : [...cur, { f }].sort((a, b) => a.f - b.f);
    _pa(doc, patches, ['markers'], next);
  },
  // R37: 장면 표시 전부 바꾸기(지우기 등)
  setMarkers(doc, cmd, patches) {
    const next = [...new Set((cmd.markers ?? []).map((m) => Math.max(0, Math.round(m.f ?? m))))].sort((a, b) => a - b).map((f) => ({ f }));
    _pa(doc, patches, ['markers'], next);
  },

  setMeta(doc, cmd, patches) {
    for (const [k, v] of Object.entries(cmd.patch)) {
      _pa(doc, patches, ['meta', k], v);
    }
  },

  resizeCanvas(doc, cmd, patches) {
    const { width, height, recenter = false } = cmd;
    const oldW = doc.meta.width;
    const oldH = doc.meta.height;
    _pa(doc, patches, ['meta', 'width'], width);
    _pa(doc, patches, ['meta', 'height'], height);
    if (recenter) {
      const dx = (width - oldW) / 2;
      const dy = (height - oldH) / 2;
      if (dx !== 0 || dy !== 0) {
        // 값만이 아니라 키프레임 v 도 같이 옮긴다(키가 있으면 value 는 무시되므로).
        // prop 객체를 통째로 새로 만들어 교체한다(되돌리기 1건에 원래 객체로 복원).
        const offsetAxis = (propPath, prop, delta) => {
          if (!prop) return;
          const np = { ...prop, value: (prop.value ?? 0) + delta };
          if (prop.keys?.length) np.keys = prop.keys.map(k => ({ ...k, v: k.v + delta }));
          _pa(doc, patches, propPath, np);
        };
        for (const id of Object.keys(doc.layers)) {
          const t = doc.layers[id].transform;
          offsetAxis(['layers', id, 'transform', 'x'], t.x, dx);
          offsetAxis(['layers', id, 'transform', 'y'], t.y, dy);
        }
        // 카메라 X/Y 는 줌 중심점 — 같이 옮겨야 화면 framing 이 유지된다(줌 1 이면 무해).
        offsetAxis(['camera', 'x'], doc.camera?.x, dx);
        offsetAxis(['camera', 'y'], doc.camera?.y, dy);
        // R46: 3D 카메라 위치·바라보는 점도 같이 옮긴다(레이어와 같은 거리 유지).
        for (const [k, dd] of [['px', dx], ['tx', dx], ['py', dy], ['ty', dy]]) offsetAxis(['camera3d', k], doc.camera3d?.[k], dd);
        // R49: 조명 위치·바라보는 점도 같이 옮긴다
        if (Array.isArray(doc.lights3d) && doc.lights3d.length) {
          const sh = (p, dd) => (p ? { ...p, value: (p.value ?? 0) + dd, ...(p.keys?.length ? { keys: p.keys.map((k) => ({ ...k, v: k.v + dd })) } : {}) } : p);
          _pa(doc, patches, ['lights3d'], doc.lights3d.map((L) => ({ ...L, px: sh(L.px, dx), tx: sh(L.tx, dx), py: sh(L.py, dy), ty: sh(L.ty, dy) })));
        }
      }
    }
  },

  setCameraProp(doc, cmd, patches) {
    // 카메라(doc.camera.x/y/zoom) 값·키프레임. prop 은 { value, keys }.
    //   R46: cam: '3d' 이면 3D 카메라(doc.camera3d.px … fov).
    const { prop: which, value, f, ease } = cmd;
    const root = cmd.cam === '3d' ? 'camera3d' : 'camera';
    if (!(root === 'camera3d' ? CAM3D_KEYS : ['x', 'y', 'zoom']).includes(which)) return;
    const propPath = [root, which];
    const prop = _get(doc, propPath);
    if (!prop) return;
    if (f !== undefined) {
      const keys = [...(prop.keys ?? [])];
      const idx = keys.findIndex(k => k.f === f);
      if (idx !== -1) {
        const nk = { ...keys[idx], v: value };
        if (ease !== undefined) nk.ease = ease;
        keys[idx] = nk;
      } else {
        keys.push({ f, v: value, ease: ease ?? 'linear' });
        keys.sort((a, b) => a.f - b.f);
      }
      _pa(doc, patches, [...propPath, 'keys'], keys);
    } else {
      if (prop.keys?.length) throw new Error('키프레임이 있는 카메라 값은 f를 지정');
      _pa(doc, patches, [...propPath, 'value'], value);
    }
  },

  removeCameraKey(doc, cmd, patches) {
    const { prop: which, f } = cmd;
    const root = cmd.cam === '3d' ? 'camera3d' : 'camera';
    if (!(root === 'camera3d' ? CAM3D_KEYS : ['x', 'y', 'zoom']).includes(which)) return;
    const prop = _get(doc, [root, which]);
    if (!prop?.keys) return;
    _pa(doc, patches, [root, which, 'keys'], prop.keys.filter(k => k.f !== f));
  },

  // R46: 3D 카메라 켜기/끄기. 처음 켤 때 비어 있는 값은 지금 문서 크기의 기본 시점으로 채운다(켠 순간 화면이 안 바뀜).
  setCamera3D(doc, cmd, patches) {
    const on = !!cmd.on;
    const cur = doc.camera3d ?? { on: false };
    const next = { ...cur, on };
    if (on) {
      const def = defaultCamera3DValues(doc);
      for (const k of CAM3D_KEYS) if (!next[k]) next[k] = { value: def[k], keys: [] };
    }
    _pa(doc, patches, ['camera3d'], next);
  },

  // ── R49: 3D 조명 — 목록은 통째로 바꾼다(되돌리기 1건) ─────────────────
  addLight(doc, cmd, patches) {
    const kind = LIGHT_KINDS.includes(cmd.kind) ? cmd.kind : 'point';
    const list = Array.isArray(doc.lights3d) ? doc.lights3d : [];
    const def = lightDefaults(doc, kind);
    const n = list.filter((L) => L.kind === kind).length + 1;
    const L = { id: cmd.id ?? newId('lgt_'), name: `${LIGHT_KIND_LABEL[kind]} ${n}`, kind, color: '#ffffff', on: true, cast: false };
    for (const k of LIGHT_PROPS) L[k] = { value: def[k], keys: [] };
    _pa(doc, patches, ['lights3d'], [...list, L]);
  },
  removeLight(doc, cmd, patches) {
    const list = Array.isArray(doc.lights3d) ? doc.lights3d : [];
    if (!list.some((L) => L.id === cmd.id)) return;
    _pa(doc, patches, ['lights3d'], list.filter((L) => L.id !== cmd.id));
  },
  // 움직이지 않는 값: name · kind · color · on · cast
  setLight(doc, cmd, patches) {
    const list = Array.isArray(doc.lights3d) ? doc.lights3d : [];
    const i = list.findIndex((L) => L.id === cmd.id);
    if (i < 0) return;
    const p = {};
    for (const [k, v] of Object.entries(cmd.patch ?? {})) {
      if (k === 'kind' && LIGHT_KINDS.includes(v)) p.kind = v;
      else if (k === 'color' && /^#[0-9a-fA-F]{6}$/.test(v)) p.color = v;
      else if (k === 'name') p.name = String(v);
      else if (k === 'on' || k === 'cast') p[k] = !!v;
    }
    if (!Object.keys(p).length) return;
    const next = [...list]; next[i] = { ...list[i], ...p };
    _pa(doc, patches, ['lights3d'], next);
  },
  // 움직일 수 있는 값(세기·위치·바라보는 점·원뿔·가장자리·그림자 진하기). f 가 있으면 키.
  setLightProp(doc, cmd, patches) {
    const list = Array.isArray(doc.lights3d) ? doc.lights3d : [];
    const i = list.findIndex((L) => L.id === cmd.id);
    if (i < 0 || !LIGHT_PROPS.includes(cmd.prop) || !Number.isFinite(cmd.value)) return;
    const prop = list[i][cmd.prop] ?? { value: cmd.value, keys: [] };
    let np;
    if (cmd.f !== undefined) {
      const keys = [...(prop.keys ?? [])];
      const idx = keys.findIndex((k) => k.f === cmd.f);
      if (idx !== -1) keys[idx] = { ...keys[idx], v: cmd.value, ...(cmd.ease !== undefined ? { ease: cmd.ease } : {}) };
      else { keys.push({ f: cmd.f, v: cmd.value, ease: cmd.ease ?? 'linear' }); keys.sort((a, b) => a.f - b.f); }
      np = { ...prop, keys };
    } else {
      if (prop.keys?.length) throw new Error('키프레임이 있는 조명 값은 f를 지정');
      np = { ...prop, value: cmd.value };
    }
    const next = [...list]; next[i] = { ...list[i], [cmd.prop]: np };
    _pa(doc, patches, ['lights3d'], next);
  },
  removeLightKey(doc, cmd, patches) {
    const list = Array.isArray(doc.lights3d) ? doc.lights3d : [];
    const i = list.findIndex((L) => L.id === cmd.id);
    if (i < 0 || !LIGHT_PROPS.includes(cmd.prop)) return;
    const prop = list[i][cmd.prop];
    if (!prop?.keys?.some((k) => k.f === cmd.f)) return;
    const next = [...list]; next[i] = { ...list[i], [cmd.prop]: { ...prop, keys: prop.keys.filter((k) => k.f !== cmd.f) } };
    _pa(doc, patches, ['lights3d'], next);
  },

  // R47: 3D 공간 규칙(깊이 순서·3D 부모) 켜기/끄기
  setSpace3D(doc, cmd, patches) {
    const cur = doc.camera3d ?? { on: false };
    _pa(doc, patches, ['camera3d'], { ...cur, space3d: !!cmd.on });
  },

  // R46: 3D 카메라 여러 값을 한 번에(궤도 도구). values = { px: n, ... }, f 가 있으면 키로(키가 있는 값은 항상 키로).
  setCamera3DValues(doc, cmd, patches) {
    const cam = doc.camera3d;
    if (!cam) return;
    const { values, f, ease } = cmd;
    for (const [k, v] of Object.entries(values ?? {})) {
      if (!CAM3D_KEYS.includes(k) || !Number.isFinite(v)) continue;
      const prop = cam[k];
      if (!prop) { _pa(doc, patches, ['camera3d', k], { value: v, keys: [] }); continue; }
      const useKey = f !== undefined && (cmd.autoKey || prop.keys?.length);
      if (useKey) {
        const keys = [...(prop.keys ?? [])];
        const idx = keys.findIndex(kk => kk.f === f);
        if (idx !== -1) keys[idx] = { ...keys[idx], v };
        else { keys.push({ f, v, ease: ease ?? 'linear' }); keys.sort((a, b) => a.f - b.f); }
        _pa(doc, patches, ['camera3d', k, 'keys'], keys);
      } else {
        _pa(doc, patches, ['camera3d', k, 'value'], v);
      }
    }
  },

  addAsset(doc, cmd, patches) {
    const { id, asset } = cmd;
    if (!doc.assets) doc.assets = {};
    _pa(doc, patches, ['assets', id], structuredClone(asset));
  },

  removeAsset(doc, cmd, patches) {
    const { id } = cmd;
    _pa(doc, patches, ['assets', id], undefined);
  },

  replaceDoc(doc, cmd, patches) {
    // 문서 전체 교체(저장 시점 되돌리기, R12-3) — 되돌리기 기록 1건.
    // 최상위 키(meta·camera·order·layers·assets)를 통째로 바꾼다. version 등 나머지도 반영.
    const nd = cmd.doc;
    if (!nd || typeof nd !== 'object') return;
    const keys = new Set([...Object.keys(doc), ...Object.keys(nd)]);
    keys.delete('layers'); // layers 는 아래에서 키별로 처리(없어진 레이어 삭제 포함)
    for (const k of keys) _pa(doc, patches, [k], nd[k]);
    const oldLayers = doc.layers ?? {};
    const newLayers = nd.layers ?? {};
    for (const id of new Set([...Object.keys(oldLayers), ...Object.keys(newLayers)])) {
      _pa(doc, patches, ['layers', id], newLayers[id]); // 새로 없으면 undefined → 삭제
    }
  },

  insertPart(doc, cmd, patches) {
    // 내 부품(library) 넣기(R14-3) — 이미 새 id 로 remap 된 레이어 묶음을 넣는다. 되돌리기 기록 1건.
    //   cmd.layers: { id → layer }(remap 완료), cmd.rootId: 최상위로 넣을 레이어, cmd.assets: { id → meta }.
    for (const [id, layer] of Object.entries(cmd.layers ?? {})) {
      _pa(doc, patches, ['layers', id], layer);
    }
    if (cmd.assets) {
      if (!doc.assets) doc.assets = {};
      for (const [aid, meta] of Object.entries(cmd.assets)) {
        if (!doc.assets[aid]) _pa(doc, patches, ['assets', aid], meta);
      }
    }
    if (cmd.rootId) _pa(doc, patches, ['order'], [...doc.order, cmd.rootId]);
  },

  setVariants(doc, cmd, patches) {
    // 세트(바리에이션) 정의 전체 교체 — 되돌리기 기록 1건(R13-1).
    // value 가 null/undefined 면 세트를 지운다. 슬롯·행을 통째로 바꾼다.
    _pa(doc, patches, ['variants'], cmd.variants ?? undefined);
  },
};
