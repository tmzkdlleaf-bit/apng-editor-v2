// 3D 공간 규칙(R47) — 깊이 순서와 3D 부모. DOM 없음. 렌더(frame.js·group.js·instance.js)가 쓴다.
//
//   3D 부모: 3D 레이어는 3D 를 켠 그룹(안에 든 레이어 전체)과 3D 를 켠 따라가기 대상의 깊이·X/Y 회전을 물려받는다.
//            그룹·대상의 기준점(앵커 위치)을 중심으로 같이 돌고 같이 밀린다. 2D 레이어는 물려받지 않는다(평면 그대로).
//   깊이 순서: 같은 층(맨 위 또는 한 그룹 안)에서 연달아 놓인 3D 레이어·3D 그룹은 카메라에서 먼 것부터 그린다.
//            2D 레이어(보정·화면 전체 효과 포함)는 경계 — 그 위아래로는 섞이지 않는다. 거리가 같으면 레이어 순서 그대로.
//            그룹 안은 그룹 안에서만 정렬한다(그룹은 한 장으로 합쳐져 바깥 순서에 끼어든다).
//   doc.camera3d.space3d === false 이면 둘 다 끈다(R47 전 파일 — 예전과 픽셀 동일).
import { is3D, eval3D, localAff, composeAff, affPoint, viewDepth, space3DOn, isIdentityAff } from './three-d.js';
import { innerFrame } from './time.js';
import { localWithFollow } from './world.js';
import { composeTransforms } from '../render/matrix.js';

// 3D 판 정보: { P(문서 기준점), t3({ z, rx, ry }), aff(부모를 합친 아핀 | null = 부모 없음) }. 3D 가 아니면 null.
//   parentTr = 이 레이어가 놓인 층의 2D 부모 변형, par3 = 바깥 3D 그룹들이 합쳐 준 아핀(없으면 null).
export function plane3D(doc, layer, f, motions, parentTr, par3, P = null) {
  if (!is3D(layer)) return null;
  const t3 = eval3D(doc, layer, f);
  if (!P) {
    const w = composeTransforms(parentTr, localWithFollow(doc, layer.id, f, motions));
    P = { x: w.x ?? 0, y: w.y ?? 0 };
  }
  if (!space3DOn(doc)) return { P, t3, aff: null };
  // 따라가기 대상 줄(가까운 대상부터). 3D 인 대상만 변환을 보탠다.
  const chain = [];
  const seen = new Set([layer.id]);
  let fid = layer.followId;
  while (fid && !seen.has(fid) && doc.layers[fid]) {
    seen.add(fid);
    const tl = doc.layers[fid];
    if (is3D(tl)) {
      const w = composeTransforms(parentTr, localWithFollow(doc, fid, f, motions));
      chain.push(localAff({ x: w.x ?? 0, y: w.y ?? 0 }, eval3D(doc, tl, f)));
    }
    fid = tl.followId;
  }
  if (!par3 && !chain.length) return { P, t3, aff: null };
  let aff = par3 ?? null;
  for (let i = chain.length - 1; i >= 0; i--) aff = composeAff(aff, chain[i]);
  aff = composeAff(aff, localAff(P, t3));
  return { P, t3, aff };
}

// 판 기준점의 세계 위치
export function planeAnchor(pl) {
  return pl.aff ? affPoint(pl.aff, pl.P.x, pl.P.y, 0) : [pl.P.x, pl.P.y, pl.t3.z ?? 0];
}

// 그릴 순서(아래 → 위). 3D 가 없거나 규칙이 꺼져 있으면 ids 를 그대로 돌려준다.
//   get(id) = 레이어(인스턴스는 덮어쓴 값 포함). 숨긴 레이어는 그대로 두고(그리지 않음) 줄을 끊지 않는다.
export function depthOrder(doc, ids, f, motions, parentTr, par3, view, get = (id) => doc.layers[id]) {
  if (!ids || ids.length < 2 || !space3DOn(doc) || !view) return ids;
  let n3 = 0;
  for (const id of ids) { const l = get(id); if (l && l.visible !== false && is3D(l)) n3++; }
  if (n3 < 2) return ids;
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length > 1) {
      const items = run.map((id, i) => {
        const pl = plane3D(doc, get(id), f, motions, parentTr, par3);
        return { id, i, d: viewDepth(view, planeAnchor(pl)) };
      });
      items.sort((a, b) => (b.d - a.d) || (a.i - b.i));
      for (const it of items) out.push(it.id);
    } else out.push(...run);
    run = [];
  };
  for (const id of ids) {
    const l = get(id);
    if (!l || l.visible === false) { (run.length ? run : out).push(id); continue; }
    if (is3D(l)) run.push(id);
    else { flush(); out.push(id); }
  }
  flush();
  return out;
}

// ── 화면 도구용(R52): 레이어 하나의 3D 공간 — 렌더와 같은 부모 변형·3D 부모를 문서에서 거슬러 구한다 ──
//   렌더는 그리면서 위에서 아래로 넘겨주지만(parentTr·par3), 선택·손잡이는 레이어 하나만 알고 시작하므로 따로 구한다.
//   돌려주는 것: { parentTr(카메라 없는 문서 단위), par3(바깥 3D 그룹이 합쳐 준 아핀 | null), f(이 레이어가 사는 프레임) }

const _ID_TR = { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0, alpha: 1 };

export function layerSpace(doc, id, f, motions) {
  const chain = [];
  let cur = doc.layers[id]?.parentId;
  while (cur && doc.layers[cur]) { chain.unshift(cur); cur = doc.layers[cur].parentId; }
  let parentTr = _ID_TR, par3 = null, fc = f;
  const frameCount = doc?.meta?.frameCount;
  for (const gid of chain) {
    const g = doc.layers[gid];
    const wtr = composeTransforms(parentTr, localWithFollow(doc, gid, fc, motions));
    if (is3D(g) && space3DOn(doc)) {
      const pl = plane3D(doc, g, fc, motions, parentTr, par3, { x: wtr.x ?? 0, y: wtr.y ?? 0 });
      const a = pl.aff ?? localAff(pl.P, pl.t3);
      if (!isIdentityAff(a)) par3 = a;
    }
    parentTr = { ...wtr, alpha: 1 };
    if (g.time) fc = innerFrame(g, fc, frameCount);
  }
  return { parentTr, par3, f: fc };
}
