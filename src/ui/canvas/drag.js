import { hitTest, getDocWorldTr, getLayerBounds, getParentWorldTr, worldToLocalInParent, layerProj3D } from './hit.js';
import { screenToDoc, localToScreen } from './transform.js';
import { computeSnap } from './snap.js';
import { buildPropCmd, getStartValue } from './edit-prop.js';

const HANDLE_RADIUS = 10;
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
// 변 가운데 핸들: [ex, ey, axis] — 위(세로)·오른(가로)·아래(세로)·왼(가로)
const EDGE_HANDLES = [[0, -1, 'y'], [1, 0, 'x'], [0, 1, 'y'], [-1, 0, 'x']];

function _dist(x1, y1, x2, y2) {
  return Math.sqrt((x1 - x2) ** 2 + (y1 - y2) ** 2);
}

function _worldDeltaToLocal(ddx, ddy, parentWorldTr) {
  if (!parentWorldTr) return { dx: ddx, dy: ddy };
  const rad = -(parentWorldTr.rotation ?? 0) * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const s = parentWorldTr.scale ?? 1;
  return {
    dx: (ddx * cos - ddy * sin) / s,
    dy: (ddx * sin + ddy * cos) / s,
  };
}

// 세계 좌표 → 부모 로컬 좌표 역변환 (그룹 자식 크기 조절 위치 보정용)
// composeTransforms: worldTr.x = parent.x + parent.scale * ((child.x - parent.x)*cos - (child.y - parent.y)*sin)
// 역산: child.x = parent.x + (dx*cos + dy*sin) / parent.scale  where dx = world.x - parent.x
function _worldToChildLocal(worldX, worldY, parentTr) {
  // R8-1 카메라 아핀(화면=z·local+T, 회전 0): 역은 (world−T)/z.
  if (parentTr?._cam) {
    const s = parentTr.scale ?? 1;
    return { x: (worldX - (parentTr.x ?? 0)) / s, y: (worldY - (parentTr.y ?? 0)) / s };
  }
  const pRad = (parentTr.rotation ?? 0) * Math.PI / 180;
  const pCos = Math.cos(pRad), pSin = Math.sin(pRad);
  const pS   = parentTr.scale ?? 1;
  const dx   = worldX - parentTr.x;
  const dy   = worldY - parentTr.y;
  return {
    x: parentTr.x + (dx * pCos + dy * pSin) / pS,
    y: parentTr.y + (dy * pCos - dx * pSin) / pS,
  };
}

export function initDrag(overlayCanvas, store, editorState, onSnapLines, onDraftMode = () => {}, shouldDraft = () => false, assets = null) {
  let _drag = null;
  let _draftActive = false;

  function _cssSize() {
    const r = overlayCanvas.getBoundingClientRect();
    return { W: r.width, H: r.height };
  }

  function _canvasCoord(e) {
    const rect = overlayCanvas.getBoundingClientRect();
    return { cx: e.clientX - rect.left, cy: e.clientY - rect.top };
  }

  function _toDoc(cx, cy) {
    const { W, H } = _cssSize();
    const es  = editorState.get();
    const doc = store.get();
    return screenToDoc(cx, cy, es.zoom, es.panX, es.panY, W, H, doc.meta.width, doc.meta.height);
  }

  function _checkHandleHit(cx, cy) {
    const es = editorState.get();
    const { selection, f, zoom, panX, panY } = es;

    if (selection.length === 1) {
      const id  = selection[0];
      const doc = store.get();
      const layer = doc.layers[id];
      if (!layer) return null;
      const worldTr = getDocWorldTr(doc, id, f);
      const bounds  = getLayerBounds(layer, assets);
      if (!worldTr || !bounds) return null;

      const { W, H } = _cssSize();
      const { width: docW, height: docH } = doc.meta;
      const { hw, hh, ox = 0, oy = 0 } = bounds;
      const proj = layerProj3D(doc, id, f);   // R52: 3D 면 손잡이도 그려진 자리에

      const rotH = localToScreen(ox, oy - hh - 20, worldTr, zoom, panX, panY, W, H, docW, docH, proj);
      if (_dist(cx, cy, rotH.x, rotH.y) <= HANDLE_RADIUS) {
        return { type: 'rotate', id };
      }

      for (let i = 0; i < 4; i++) {
        const [sx, sy] = CORNERS[i];
        const sp = localToScreen(ox + sx * hw, oy + sy * hh, worldTr, zoom, panX, panY, W, H, docW, docH, proj);
        if (_dist(cx, cy, sp.x, sp.y) <= HANDLE_RADIUS) {
          return { type: 'corner', cornerIdx: i, id };
        }
      }
      // 변 가운데 핸들(한 방향만): 위·아래 = 세로(scaleY), 좌·우 = 가로(scaleX).
      for (const [ex, ey, axis] of EDGE_HANDLES) {
        const sp = localToScreen(ox + ex * hw, oy + ey * hh, worldTr, zoom, panX, panY, W, H, docW, docH, proj);
        if (_dist(cx, cy, sp.x, sp.y) <= HANDLE_RADIUS) {
          return { type: 'edge', axis, id };
        }
      }
      return null;
    }

    if (selection.length > 1) {
      const doc = store.get();
      const { f, zoom, panX, panY } = es;
      const { W, H } = _cssSize();
      const { width: docW, height: docH } = doc.meta;

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const id of selection) {
        const layer = doc.layers[id];
        if (!layer) continue;
        const worldTr = getDocWorldTr(doc, id, f);
        const bounds  = getLayerBounds(layer, assets);
        if (!worldTr || !bounds) continue;
        const { hw, hh, ox = 0, oy = 0 } = bounds;
        const proj = layerProj3D(doc, id, f);   // R52
        for (const [lx, ly] of [[ox-hw,oy-hh],[ox+hw,oy-hh],[ox+hw,oy+hh],[ox-hw,oy+hh]]) {
          const sp = localToScreen(lx, ly, worldTr, zoom, panX, panY, W, H, docW, docH, proj);
          if (sp.x < minX) minX = sp.x;
          if (sp.y < minY) minY = sp.y;
          if (sp.x > maxX) maxX = sp.x;
          if (sp.y > maxY) maxY = sp.y;
        }
      }
      if (minX < Infinity) {
        const aabbCorners = [[minX,minY],[maxX,minY],[maxX,maxY],[minX,maxY]];
        for (let i = 0; i < 4; i++) {
          const [scx, scy] = aabbCorners[i];
          if (_dist(cx, cy, scx, scy) <= HANDLE_RADIUS) {
            return { type: 'aabb-corner', cornerIdx: i, aabb: { minX, minY, maxX, maxY } };
          }
        }
      }
    }

    return null;
  }

  function _onPointerDown(e) {
    if (e.button !== 0) return;
    const es = editorState.get();
    editorState.set({ focusRegion: 'canvas' });
    if (es.tool !== 'select') return;

    const { cx, cy } = _canvasCoord(e);

    const handleHit = _checkHandleHit(cx, cy);
    if (handleHit) {
      _startHandleDrag(e, handleHit, cx, cy);
      return;
    }

    const doc = store.get();
    const { f, groupEdit, selection } = es;
    const docPos = _toDoc(cx, cy);

    const layerId = hitTest(doc, docPos.x, docPos.y, f, groupEdit, assets);
    if (!layerId) {
      if (!e.shiftKey) editorState.set({ selection: [] });
      return;
    }

    if (e.detail === 2 && doc.layers[layerId]?.type === 'group') {
      editorState.set({ groupEdit: layerId, selection: [] });
      return;
    }

    let newSelection;
    if (e.shiftKey) {
      if (selection.includes(layerId)) {
        newSelection = selection.filter(id => id !== layerId);
      } else {
        newSelection = [...selection, layerId];
      }
    } else {
      if (selection.length > 1 && selection.includes(layerId)) {
        newSelection = selection;
      } else {
        newSelection = [layerId];
      }
    }
    editorState.set({ selection: newSelection });

    if (!newSelection.length) return;

    _startMoveDrag(e, newSelection, docPos, doc, f, layerId);
  }

  function _startMoveDrag(e, ids, docPos, doc, f, hitId = null) {
    const origPositions = ids.map(id => {
      // 최상위 레이어의 부모 = 카메라 변환. 화면 이동량을 카메라 줌·회전만큼 되돌려 레이어 값에 더한다.
      const parentWorldTr = getParentWorldTr(doc, id, f);
      return {
        id,
        x: getStartValue(doc, id, 'transform.x', f),
        y: getStartValue(doc, id, 'transform.y', f),
        parentWorldTr,
      };
    });

    // R52: 잡은 레이어가 3D 로 그려져 있으면 화면 점을 "기준점 깊이의 수평면" 위 점으로 바꿔 잰다(커서를 따라가게).
    const proj = hitId ? layerProj3D(doc, hitId, f) : null;
    const mv = proj ? { inv: (x, y) => proj.moveAt(x, y) } : null;
    const st = mv ? mv.inv(docPos.x, docPos.y) : docPos;
    _drag = { type: 'move', ids, origPositions, startDocX: st.x, startDocY: st.y, proj: (mv && st.front !== false) ? mv : null };
    overlayCanvas.setPointerCapture(e.pointerId);
    store.begin('이동');
    e.preventDefault();
  }

  function _startHandleDrag(e, handleHit, cx, cy) {
    const doc = store.get();
    const es  = editorState.get();
    const { f } = es;
    const docPos = _toDoc(cx, cy);

    if (handleHit.type === 'aabb-corner') {
      const { aabb, cornerIdx } = handleHit;
      const ids = es.selection;
      const oppIdx = (cornerIdx + 2) % 4;
      const aabbCorners = [
        [aabb.minX, aabb.minY], [aabb.maxX, aabb.minY],
        [aabb.maxX, aabb.maxY], [aabb.minX, aabb.maxY],
      ];
      const [pivotSX, pivotSY] = aabbCorners[oppIdx];
      const [dragSX, dragSY]   = aabbCorners[cornerIdx];

      const pivotDoc  = _toDoc(pivotSX, pivotSY);
      const dragScrDX = dragSX - pivotSX;
      const dragScrDY = dragSY - pivotSY;
      const origDist  = Math.sqrt(dragScrDX ** 2 + dragScrDY ** 2) || 1;

      _drag = {
        type: 'aabb-scale',
        ids,
        pivotSX, pivotSY,
        pivotDoc,
        origDist,
        dirX: dragScrDX / origDist,
        dirY: dragScrDY / origDist,
        origScales: ids.map(id => ({
          id,
          scale: getStartValue(doc, id, 'transform.scale', f),
          x: getStartValue(doc, id, 'transform.x', f),
          y: getStartValue(doc, id, 'transform.y', f),
          worldTr: getDocWorldTr(doc, id, f),
        })),
      };
      overlayCanvas.setPointerCapture(e.pointerId);
      store.begin('크기 조절');
      e.preventDefault();
      return;
    }

    const { id } = handleHit;
    const layer = doc.layers[id];
    if (!layer) return;
    // R52: 3D 로 그려진 레이어의 손잡이 — 화면 점을 그 판 위의 평평한 점으로 바꿔서 기존 계산을 그대로 쓴다.
    const proj3 = layerProj3D(doc, id, f);
    if (proj3) { const p = proj3.inv(docPos.x, docPos.y); if (p.front) { docPos.x = p.x; docPos.y = p.y; } }

    const worldTr = getDocWorldTr(doc, id, f);
    const bounds  = getLayerBounds(layer, assets);
    if (!worldTr || !bounds) return;

    // 변 핸들: 한 방향만(scaleX 또는 scaleY). 중심 고정 스트레치. (item 1)
    if (handleHit.type === 'edge') {
      _drag = {
        type: 'stretch', id, axis: handleHit.axis,
        worldTr, hw: bounds.hw, hh: bounds.hh,
      };
      store.begin('가로·세로 크기');
      overlayCanvas.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }

    if (handleHit.type === 'rotate') {
      const startAngle = Math.atan2(docPos.y - worldTr.y, docPos.x - worldTr.x);
      _drag = {
        type: 'rotate',
        id,
        origRot: getStartValue(doc, id, 'transform.rotation', f),
        centerDocX: worldTr.x,
        centerDocY: worldTr.y,
        lastAngle: startAngle,
        accRot: 0,
      };
      store.begin('회전');
    } else {
      const { hw, hh, ox = 0, oy = 0 } = bounds;
      const ci  = handleHit.cornerIdx;
      const [csx, csy] = CORNERS[ci];
      const [osx, osy] = CORNERS[(ci + 2) % 4];

      const rad = (worldTr.rotation ?? 0) * Math.PI / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      const s   = worldTr.scale ?? 1;

      const pivotLx = ox + osx * hw;
      const pivotLy = oy + osy * hh;
      const pivotDocX = worldTr.x + s * (pivotLx * cos - pivotLy * sin);
      const pivotDocY = worldTr.y + s * (pivotLx * sin + pivotLy * cos);

      const dragLx = ox + csx * hw;
      const dragLy = oy + csy * hh;
      const dragDocX = worldTr.x + s * (dragLx * cos - dragLy * sin);
      const dragDocY = worldTr.y + s * (dragLx * sin + dragLy * cos);

      const origCornerDX = dragDocX - pivotDocX;
      const origCornerDY = dragDocY - pivotDocY;
      const origDist = Math.sqrt(origCornerDX ** 2 + origCornerDY ** 2) || 1;

      const centerLx = ox, centerLy = oy;
      const centerDocX = worldTr.x + s * (centerLx * cos - centerLy * sin);
      const centerDocY = worldTr.y + s * (centerLx * sin + centerLy * cos);
      const centerCornerDX = dragDocX - centerDocX;
      const centerCornerDY = dragDocY - centerDocY;
      const origCenterDist = Math.sqrt(centerCornerDX ** 2 + centerCornerDY ** 2) || 1;

      // 부모 world transform 저장(위치 역변환용). 최상위는 카메라 변환이 부모.
      const parentWorldTr = getParentWorldTr(doc, id, f);

      _drag = {
        type: 'scale',
        id,
        origLocalScale:  getStartValue(doc, id, 'transform.scale', f),
        origLocalX:      getStartValue(doc, id, 'transform.x', f),
        origLocalY:      getStartValue(doc, id, 'transform.y', f),
        origAnchorDocX:  worldTr.x,
        origAnchorDocY:  worldTr.y,
        isRoot:          !layer.parentId,
        parentWorldTr,
        pivotDocX, pivotDocY,
        origDist,
        dirX: origCornerDX / origDist,
        dirY: origCornerDY / origDist,
        centerDocX, centerDocY,
        origCenterDist,
        centerDirX: centerCornerDX / origCenterDist,
        centerDirY: centerCornerDY / origCenterDist,
      };
      store.begin('크기 조절');
    }

    overlayCanvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  function _onPointerMove(e) {
    if (!_drag) return;
    if (_drag.type !== 'move' && _drag.type !== 'aabb-scale' && _drag.proj === undefined) {
      // R52: 손잡이 끌기는 시작할 때의 판으로 계속 잰다(끄는 동안 판이 바뀌어도 기준이 흔들리지 않게)
      const id = _drag.id;
      _drag.proj = id ? (() => { const p = layerProj3D(store.get(), id, editorState.get().f); return p ? { inv: (x, y) => p.inv(x, y) } : null; })() : null;
    }

    if (!_draftActive && shouldDraft()) {
      _draftActive = true;
      onDraftMode(true);
    }

    const { cx, cy } = _canvasCoord(e);
    let docPos = _toDoc(cx, cy);
    if (_drag.proj) { const p = _drag.proj.inv(docPos.x, docPos.y); if (p.front === false) return; docPos = { x: p.x, y: p.y }; }
    const es  = editorState.get();
    const { f, autoKey } = es;

    if (_drag.type === 'move') {
      _onMoveMove(docPos, es, f, autoKey, e);
    } else if (_drag.type === 'scale') {
      _onScaleMove(docPos, f, autoKey, e.shiftKey);
    } else if (_drag.type === 'rotate') {
      _onRotateMove(docPos, f, autoKey, e.shiftKey);
    } else if (_drag.type === 'aabb-scale') {
      _onAabbScaleMove(e, f, autoKey);
    } else if (_drag.type === 'stretch') {
      _onStretchMove(docPos, f, autoKey);
    }
  }

  // 변 핸들 드래그 → scaleX 또는 scaleY 만 변경(중심 고정). 커서의 로컬 좌표 ÷ 반폭.
  function _onStretchMove(docPos, f, autoKey) {
    const { id, axis, worldTr, hw, hh } = _drag;
    const rad = -(worldTr.rotation ?? 0) * Math.PI / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const s = worldTr.scale ?? 1;
    const dx = docPos.x - (worldTr.x ?? 0);
    const dy = docPos.y - (worldTr.y ?? 0);
    // 회전·전체 scale 되돌림 → 이 공간에서 변은 (반폭 × scaleX) 위치에 있다.
    const lx = (dx * cos - dy * sin) / s;
    const ly = (dx * sin + dy * cos) / s;
    const currentDoc = store.get();
    let cmd;
    if (axis === 'x') cmd = buildPropCmd(currentDoc, id, 'transform.scaleX', Math.max(0.01, Math.abs(lx) / (hw || 1)), f, autoKey);
    else              cmd = buildPropCmd(currentDoc, id, 'transform.scaleY', Math.max(0.01, Math.abs(ly) / (hh || 1)), f, autoKey);
    store.preview(cmd);
  }

  function _onMoveMove(docPos, es, f, autoKey, e) {
    const { ids, origPositions, startDocX, startDocY } = _drag;
    let ddx = docPos.x - startDocX;
    let ddy = docPos.y - startDocY;

    if (e.shiftKey) {
      if (Math.abs(ddx) > Math.abs(ddy)) ddy = 0; else ddx = 0;
    }

    if (ids.length === 1) {
      const { id, x: origX, y: origY, parentWorldTr } = origPositions[0];
      const { dx, dy } = _worldDeltaToLocal(ddx, ddy, parentWorldTr);
      const localX = origX + dx;
      const localY = origY + dy;

      let finalX, finalY;
      if (parentWorldTr) {
        const rad = (parentWorldTr.rotation ?? 0) * Math.PI / 180;
        const cos = Math.cos(rad), sin = Math.sin(rad);
        const sv  = parentWorldTr.scale ?? 1;
        const worldX = parentWorldTr.x + sv * (localX * cos - localY * sin);
        const worldY = parentWorldTr.y + sv * (localX * sin + localY * cos);
        // R52: 3D 로 그려진 레이어는 붙이기(스냅)를 끈다 — 붙임선은 평평한 자리 기준이라 화면과 맞지 않는다
        const snapResult = computeSnap(worldX, worldY, store.get(), es, [id], e.altKey || !!_drag.proj);
        onSnapLines(snapResult.lines);
        const { dx: ldx, dy: ldy } = _worldDeltaToLocal(snapResult.x - worldX, snapResult.y - worldY, parentWorldTr);
        finalX = localX + ldx;
        finalY = localY + ldy;
      } else {
        const snapResult = computeSnap(localX, localY, store.get(), es, [id], e.altKey || !!_drag.proj);   // R52
        onSnapLines(snapResult.lines);
        finalX = snapResult.x;
        finalY = snapResult.y;
      }

      store.preview(buildPropCmd(store.get(), id, 'transform.x', finalX, f, autoKey));
      store.preview(buildPropCmd(store.get(), id, 'transform.y', finalY, f, autoKey));
    } else {
      onSnapLines([]);
      const currentDoc = store.get();
      const cmds = [];
      for (const { id, x: origX, y: origY, parentWorldTr } of origPositions) {
        const layer = currentDoc.layers[id];
        if (!layer || layer.locked) continue;
        const { dx, dy } = _worldDeltaToLocal(ddx, ddy, parentWorldTr);
        cmds.push(buildPropCmd(currentDoc, id, 'transform.x', origX + dx, f, autoKey));
        cmds.push(buildPropCmd(currentDoc, id, 'transform.y', origY + dy, f, autoKey));
      }
      if (cmds.length) store.preview({ type: 'batch', cmds });
    }
  }

  function _onScaleMove(docPos, f, autoKey, shiftKey) {
    const {
      id, origLocalScale, origAnchorDocX, origAnchorDocY, isRoot, parentWorldTr,
      pivotDocX, pivotDocY, origDist, dirX, dirY,
      centerDocX, centerDocY, origCenterDist, centerDirX, centerDirY,
    } = _drag;

    const ePivotX   = shiftKey ? centerDocX   : pivotDocX;
    const ePivotY   = shiftKey ? centerDocY   : pivotDocY;
    const eDirX     = shiftKey ? centerDirX   : dirX;
    const eDirY     = shiftKey ? centerDirY   : dirY;
    const eOrigDist = shiftKey ? origCenterDist : origDist;

    const ndx = docPos.x - ePivotX;
    const ndy = docPos.y - ePivotY;
    const signedDist = ndx * eDirX + ndy * eDirY;
    const k = Math.max(0.05, signedDist / eOrigDist);

    const newLocalScale = origLocalScale * k;
    const currentDoc = store.get();
    const cmds = [buildPropCmd(currentDoc, id, 'transform.scale', newLocalScale, f, autoKey)];

    // 원하는 앵커 세계 좌표(카메라 월드) → 부모(최상위는 카메라) 로컬로 역변환.
    // 카메라가 기본값이면 parentWorldTr 가 항등이라 결과가 전과 같다.
    const newWorldX = shiftKey ? origAnchorDocX : (ePivotX + k * (origAnchorDocX - ePivotX));
    const newWorldY = shiftKey ? origAnchorDocY : (ePivotY + k * (origAnchorDocY - ePivotY));
    const localPos = _worldToChildLocal(newWorldX, newWorldY, parentWorldTr);
    cmds.push(buildPropCmd(currentDoc, id, 'transform.x', localPos.x, f, autoKey));
    cmds.push(buildPropCmd(currentDoc, id, 'transform.y', localPos.y, f, autoKey));

    store.preview({ type: 'batch', cmds });
  }

  function _onAabbScaleMove(e, f, autoKey) {
    const { ids, pivotSX, pivotSY, origDist, dirX, dirY, origScales } = _drag;
    const rect = overlayCanvas.getBoundingClientRect();
    const curSX = e.clientX - rect.left;
    const curSY = e.clientY - rect.top;

    const ndx = curSX - pivotSX;
    const ndy = curSY - pivotSY;
    const signedDist = ndx * dirX + ndy * dirY;
    const k = Math.max(0.05, signedDist / origDist);

    const currentDoc = store.get();
    const cmds = [];
    for (const { id, scale: origScale, worldTr } of origScales) {
      const layer = currentDoc.layers[id];
      if (!layer || layer.locked) continue;
      cmds.push(buildPropCmd(currentDoc, id, 'transform.scale', origScale * k, f, autoKey));
      if (!layer.parentId && worldTr) {
        // 피벗 기준 세계 좌표 스케일 후 부모(카메라) 로컬로 역변환(카메라 줌에서도 반대쪽 고정).
        const pivotDoc = _drag.pivotDoc;
        const wx = pivotDoc.x + k * (worldTr.x - pivotDoc.x);
        const wy = pivotDoc.y + k * (worldTr.y - pivotDoc.y);
        const loc = worldToLocalInParent(wx, wy, getParentWorldTr(currentDoc, id, f));
        cmds.push(buildPropCmd(currentDoc, id, 'transform.x', loc.x, f, autoKey));
        cmds.push(buildPropCmd(currentDoc, id, 'transform.y', loc.y, f, autoKey));
      }
    }
    if (cmds.length) store.preview({ type: 'batch', cmds });
  }

  function _onRotateMove(docPos, f, autoKey, shiftKey) {
    const { id, origRot, centerDocX, centerDocY } = _drag;

    const currentAngle = Math.atan2(docPos.y - centerDocY, docPos.x - centerDocX);
    let diff = currentAngle - _drag.lastAngle;
    if (diff > Math.PI)  diff -= 2 * Math.PI;
    if (diff < -Math.PI) diff += 2 * Math.PI;
    _drag.lastAngle = currentAngle;
    _drag.accRot += diff;

    let newRot = origRot + _drag.accRot * 180 / Math.PI;
    if (shiftKey) newRot = Math.round(newRot / 15) * 15;

    store.preview(buildPropCmd(store.get(), id, 'transform.rotation', newRot, f, autoKey));
  }

  function _endDrag(commit) {
    if (!_drag) return;
    if (commit) store.commit(); else store.cancel();
    _drag = null;
    onSnapLines([]);
    if (_draftActive) { _draftActive = false; onDraftMode(false); }
  }

  function _onPointerUp(e) {
    if (!_drag) return;
    _endDrag(true);
    try { overlayCanvas.releasePointerCapture(e.pointerId); } catch {}
  }

  function _onPointerCancel() {
    if (!_drag) return;
    _endDrag(false);
  }

  function _onKeyDown(e) {
    if (e.key === 'Escape' && _drag) {
      _endDrag(false);
      e.stopImmediatePropagation();
    }
  }

  overlayCanvas.addEventListener('pointerdown',        _onPointerDown);
  overlayCanvas.addEventListener('pointermove',        _onPointerMove);
  overlayCanvas.addEventListener('pointerup',          _onPointerUp);
  overlayCanvas.addEventListener('pointercancel',      _onPointerCancel);
  overlayCanvas.addEventListener('lostpointercapture', _onPointerCancel);
  document.addEventListener('keydown', _onKeyDown);

  return {
    cleanup() {
      overlayCanvas.removeEventListener('pointerdown',        _onPointerDown);
      overlayCanvas.removeEventListener('pointermove',        _onPointerMove);
      overlayCanvas.removeEventListener('pointerup',          _onPointerUp);
      overlayCanvas.removeEventListener('pointercancel',      _onPointerCancel);
      overlayCanvas.removeEventListener('lostpointercapture', _onPointerCancel);
      document.removeEventListener('keydown', _onKeyDown);
    },
    isDragging() { return _drag !== null; },
  };
}
