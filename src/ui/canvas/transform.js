// 문서 좌표 ↔ 스테이지 화면 좌표 변환 헬퍼

export function docOrigin(zoom, panX, panY, stageW, stageH, docW, docH) {
  return {
    ox: stageW / 2 - docW * zoom / 2 + panX,
    oy: stageH / 2 - docH * zoom / 2 + panY,
  };
}

export function docToScreen(docX, docY, zoom, panX, panY, stageW, stageH, docW, docH) {
  const { ox, oy } = docOrigin(zoom, panX, panY, stageW, stageH, docW, docH);
  return { x: docX * zoom + ox, y: docY * zoom + oy };
}

export function screenToDoc(screenX, screenY, zoom, panX, panY, stageW, stageH, docW, docH) {
  const { ox, oy } = docOrigin(zoom, panX, panY, stageW, stageH, docW, docH);
  return { x: (screenX - ox) / zoom, y: (screenY - oy) / zoom };
}

// worldTr의 로컬 좌표 (lx, ly) → 화면 좌표 (CSS 픽셀)
// R52: proj(hit.js layerProj3D 결과)를 주면 3D 원근으로 그려진 자리로 옮긴다.
export function localToScreen(lx, ly, worldTr, zoom, panX, panY, W, H, docW, docH, proj = null) {
  const rad = (worldTr.rotation ?? 0) * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const s = worldTr.scale ?? 1;
  // 렌더와 같은 순서: 콘텐츠에 가로·세로 보정(s*scaleX, s*scaleY) 적용 후 회전.
  const px = lx * s * (worldTr.scaleX ?? 1);
  const py = ly * s * (worldTr.scaleY ?? 1);
  const dx = px * cos - py * sin;
  const dy = px * sin + py * cos;
  let X = (worldTr.x ?? 0) + dx, Y = (worldTr.y ?? 0) + dy;
  if (proj) { const p = proj.fwd(X, Y); X = p.x; Y = p.y; }
  return docToScreen(X, Y, zoom, panX, panY, W, H, docW, docH);
}
