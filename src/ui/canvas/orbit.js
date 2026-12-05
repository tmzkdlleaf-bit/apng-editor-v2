// 궤도 도구(R46) — 화면을 끌어 3D 카메라를 움직인다.
//   끌기 = 바라보는 점을 중심으로 돌기, Shift+끌기 = 옮기기, Alt+끌기 = 다가가기/멀어지기(아래로 끌면 다가감).
//   3D 카메라가 꺼져 있으면 누르는 순간 켠다(같은 되돌리기 1건). begin → 임시 값 → commit.
//   자동 키가 켜져 있거나 그 값에 이미 키가 있으면 지금 프레임에 키로 넣는다.
import { evalCamera3D, orbitCamera, defaultCamera3DValues, CAM3D_KEYS } from '../../core/anim/three-d.js';

export function initOrbitTool(overlayCanvas, store, editorState) {
  let _drag = null;   // { x0, y0, cam0, mode, zoom, pointerId }

  function _onDown(e) {
    if (e.button !== 0 || editorState.get().tool !== 'orbit') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const es = editorState.get(); const doc = store.get();
    store.begin('3D 카메라 궤도');
    if (!doc.camera3d?.on) store.preview({ type: 'setCamera3D', on: true });
    const cam0 = evalCamera3D(store.get(), es.f) ?? defaultCamera3DValues(doc);
    const mode = e.shiftKey ? 'pan' : (e.altKey ? 'dolly' : 'orbit');
    _drag = { x0: e.clientX, y0: e.clientY, cam0, mode, zoom: es.zoom || 1, pointerId: e.pointerId };
    overlayCanvas.setPointerCapture?.(e.pointerId);
    editorState.set({ cameraActive: true, selection: [] });
  }

  function _onMove(e) {
    if (!_drag || e.pointerId !== _drag.pointerId) return;
    const dx = (e.clientX - _drag.x0) / _drag.zoom, dy = (e.clientY - _drag.y0) / _drag.zoom;
    const doc = store.get(); const es = editorState.get();
    const next = orbitCamera(_drag.cam0, dx, dy, _drag.mode, doc.meta.width);
    const values = {};
    for (const k of CAM3D_KEYS) if (k !== 'fov' && Math.abs(next[k] - _drag.cam0[k]) > 1e-9) values[k] = next[k];
    // 처음 위치로 되돌아온 값도 넣어야 하므로, 움직인 적 있는 값은 계속 넣는다.
    for (const k of (_drag.touched ?? [])) if (!(k in values)) values[k] = next[k];
    _drag.touched = [...new Set([...(_drag.touched ?? []), ...Object.keys(values)])];
    if (!Object.keys(values).length) return;
    store.preview({ type: 'setCamera3DValues', values, f: es.f, autoKey: !!es.autoKey });
  }

  function _onUp(e) {
    if (!_drag || e.pointerId !== _drag.pointerId) return;
    _drag = null;
    overlayCanvas.releasePointerCapture?.(e.pointerId);
    store.commit();
  }
  function _onCancel(e) {
    if (!_drag || e.pointerId !== _drag.pointerId) return;
    _drag = null;
    store.cancel();
  }

  overlayCanvas.addEventListener('pointerdown', _onDown, true);
  overlayCanvas.addEventListener('pointermove', _onMove);
  overlayCanvas.addEventListener('pointerup', _onUp);
  overlayCanvas.addEventListener('pointercancel', _onCancel);

  function _updateCursor() { if (editorState.get().tool === 'orbit') overlayCanvas.style.cursor = 'move'; }
  const unsub = editorState.subscribe((p) => { if ('tool' in p) _updateCursor(); });
  _updateCursor();

  return {
    destroy() {
      overlayCanvas.removeEventListener('pointerdown', _onDown, true);
      overlayCanvas.removeEventListener('pointermove', _onMove);
      overlayCanvas.removeEventListener('pointerup', _onUp);
      overlayCanvas.removeEventListener('pointercancel', _onCancel);
      unsub();
    },
  };
}
