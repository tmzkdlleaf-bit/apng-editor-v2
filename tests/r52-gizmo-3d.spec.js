// R52 — 3D 손잡이 맞추기: 3D 로 그려진 레이어의 선택 판정·테두리·손잡이·끌기가 그려진 모습(원근)을 따른다.
//   2D·평평한 3D(기본 시점)는 예전 그대로(투영 없음).
import { test, expect } from '@playwright/test';

const SETUP = `async () => {
  const { createRenderEngine } = await import('/src/core/render/frame.js');
  const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
  const H = await import('/src/ui/canvas/hit.js');
  const T = await import('/src/core/anim/three-d.js');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  const W = 400, HH = 300;
  const newDoc = () => createDoc({ width: W, height: HH, fps: 12, frameCount: 12 });
  const rect = (d, color, w, h, x, y, t3) => {
    const s = createLayer('shape', {}); s.shape = { kind: 'rect', w, h, fill: color, stroke: null };
    s.transform.x.value = x; s.transform.y.value = y;
    if (t3) { s.threeD = true; s.transform.z = { value: t3.z ?? 0, keys: [] }; s.transform.rotationX = { value: t3.rx ?? 0, keys: [] }; s.transform.rotationY = { value: t3.ry ?? 0, keys: [] }; }
    d.layers[s.id] = s; d.order.push(s.id); return s;
  };
  const draw = (doc) => { const eng = createRenderEngine({ createCanvas: mk, assets: { getBitmap: () => null, getAnimFrames: () => null } }); const c = mk(W, HH); const x = c.getContext('2d', { willReadFrequently: true }); eng.renderFrame(x, doc, 0, {}); const d = x.getImageData(0, 0, W, HH).data; eng.dispose(); return d; };
  const alpha = (d, x, y) => d[(Math.floor(y) * W + Math.floor(x)) * 4 + 3];
  return { newDoc, rect, draw, alpha, H, T, W, HH };
}`;

test.describe('R52 3D 손잡이', () => {
  test('투영: 2D·평평한 3D 는 없음, 앞뒤 변환이 서로 되돌림, 그린 그림과 판정이 맞음', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const d = S.newDoc();
      const a = S.rect(d, '#f00', 200, 120, 200, 150);                    // 2D
      const b = S.rect(d, '#0f0', 100, 80, 80, 60, { z: 0 });           // 평평한 3D
      const c = S.rect(d, '#00f', 200, 140, 230, 160, { ry: 55, z: 60 }); // 돌린 3D
      const none = [S.H.layerProj3D(d, a.id, 0), S.H.layerProj3D(d, b.id, 0)];
      const p = S.H.layerProj3D(d, c.id, 0);
      const f = p.fwd(170, 120), back = p.inv(f.x, f.y);
      // 판정 대 그림: 돌린 판만 남긴 문서를 그려, 화면 픽셀마다 "그림이 있음 ⇔ 판정됨" 이 맞는 비율
      const only = S.newDoc(); only.layers[c.id] = c; only.order = [c.id];
      const img = S.draw(only);
      let agree = 0, n = 0, inside = 0;
      for (let y = 2; y < S.HH; y += 3) for (let x = 2; x < S.W; x += 3) {
        const drawn = S.alpha(img, x + 0.5, y + 0.5) > 200, empty = S.alpha(img, x + 0.5, y + 0.5) === 0;
        if (!drawn && !empty) continue;      // 가장자리(반투명)는 빼고
        const hit = S.H.hitTest(only, x + 0.5, y + 0.5, 0) === c.id;
        n++; if (hit === drawn) agree++; if (drawn) inside++;
      }
      // 예전 방식(평평한 상자)이었다면 맞는 비율
      return { none, round: [Math.abs(back.x - 170), Math.abs(back.y - 120)], front: f.front, agree: agree / n, inside };
    }, SETUP);
    expect(r.none).toEqual([null, null]);
    expect(r.round[0]).toBeLessThan(1e-6); expect(r.round[1]).toBeLessThan(1e-6);
    expect(r.front).toBe(true);
    expect(r.inside).toBeGreaterThan(500);
    expect(r.agree).toBeGreaterThanOrEqual(0.999);
  });

  test('겹친 3D 레이어는 앞에 보이는 것(깊이 순서)이 잡힘, 카메라 뒤는 안 잡힘', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const d = S.newDoc();
      const near = S.rect(d, '#f00', 160, 120, 200, 150, { z: -100 });   // 아래 레이어지만 가까움 → 앞에 그려짐
      const far = S.rect(d, '#00f', 160, 120, 200, 150, { z: 200 });
      const img = S.draw(d);
      const top = S.H.hitTest(d, 200, 150, 0);
      const d2 = S.newDoc(); S.rect(d2, '#f00', 300, 200, 200, 150, { z: -700 });   // 카메라(−555) 뒤
      return { top, nearId: near.id, farId: far.id, color: [img[(150 * 400 + 200) * 4], img[(150 * 400 + 200) * 4 + 2]], behind: S.H.hitTest(d2, 200, 150, 0) };
    }, SETUP);
    expect(r.color).toEqual([255, 0]);
    expect(r.top).toBe(r.nearId);
    expect(r.behind).toBe(null);
  });

  test('화면: 돌린 3D 레이어를 그려진 자리에서 잡아 끌면 커서를 따라가고, 모서리 손잡이로 크기 조절, 각 되돌리기 1건', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage));
    const info = await page.evaluate(async () => {
      const { createLayer } = await import('/src/core/doc/schema.js');
      const S = window.__store; const st = S.get(); const W = st.meta.width, Hh = st.meta.height;
      const l = createLayer('shape', { name: '판' }); l.shape = { kind: 'rect', w: W * 0.3, h: Hh * 0.3, fill: '#e04040', stroke: null };
      l.transform.x.value = W * 0.4; l.transform.y.value = Hh * 0.5;
      S.apply({ type: 'addLayer', layer: l });
      S.apply({ type: 'set3D', ids: [l.id], on: true });
      S.apply({ type: 'setProp', id: l.id, path: 'transform.rotationY', value: 55 });
      S.apply({ type: 'setProp', id: l.id, path: 'transform.z', value: 120 });
      window.__editorState.set({ selection: [l.id], tool: 'select', f: 0 });
      return { id: l.id, W, Hh };
    });
    await page.waitForTimeout(300);
    const geo = async () => page.evaluate(async (id) => {
      const H = await import('/src/ui/canvas/hit.js');
      const { docToScreen } = await import('/src/ui/canvas/transform.js');
      const S = window.__store, doc = S.get(), es = window.__editorState.get();
      const cv = document.querySelector('canvas.stage-overlay'); const rect = cv.getBoundingClientRect();
      const W = rect.width, Hh = rect.height;
      const p = H.layerProj3D(doc, id, es.f), wt = H.getDocWorldTr(doc, id, es.f), b = H.getLayerBounds(doc.layers[id]);
      const toScr = (x, y) => { const s = docToScreen(x, y, es.zoom, es.panX, es.panY, W, Hh, doc.meta.width, doc.meta.height); return { x: rect.left + s.x, y: rect.top + s.y }; };
      const a = p.fwd(wt.x, wt.y);
      const r = (wt.rotation ?? 0) * Math.PI / 180, s = wt.scale ?? 1;
      const c = p.fwd(wt.x + (b.ox + b.hw) * s, wt.y + (b.oy + b.hh) * s);   // 오른쪽 아래 모서리
      return { anchor: toScr(a.x, a.y), corner: toScr(c.x, c.y), x: doc.layers[id].transform.x.value, scale: doc.layers[id].transform.scale.value, depth: S.undoDepth(), zoom: es.zoom };
    }, info.id);
    const g0 = await geo();
    // 그려진 기준점(원근으로 옮겨진 자리)을 잡고 오른쪽으로 80px
    await page.mouse.move(g0.anchor.x, g0.anchor.y); await page.mouse.down();
    await page.mouse.move(g0.anchor.x + 40, g0.anchor.y, { steps: 3 }); await page.mouse.move(g0.anchor.x + 80, g0.anchor.y, { steps: 3 });
    await page.mouse.up();
    const g1 = await geo();
    // 모서리 손잡이(그려진 자리)를 잡고 바깥으로
    await page.mouse.move(g1.corner.x, g1.corner.y); await page.mouse.down();
    await page.mouse.move(g1.corner.x + 30, g1.corner.y + 20, { steps: 4 });
    await page.mouse.up();
    const g2 = await geo();
    expect(g1.depth - g0.depth).toBe(1);
    expect(Math.abs(g1.anchor.x - (g0.anchor.x + 80))).toBeLessThan(1.5);   // 커서를 따라감
    expect(Math.abs(g1.anchor.y - g0.anchor.y)).toBeLessThan(1.5);
    expect(g2.depth - g1.depth).toBe(1);
    expect(g2.scale).toBeGreaterThan(g1.scale);
    expect(errors).toEqual([]);
  });
});
