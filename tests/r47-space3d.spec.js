// R47 — 3D 공간 규칙: 깊이 순서(먼 것부터, 2D 는 경계, 같으면 레이어 순서), 3D 그룹·3D 따라가기 대상의 깊이·회전 물려받기,
//   예전(v14, 3D 있던) 파일은 규칙 꺼짐 = 예전과 같은 그림, 명령·되돌리기·왕복, 화면(그룹 3D·규칙 스위치).
import { test, expect } from '@playwright/test';

const SETUP = `async () => {
  const { createRenderEngine } = await import('/src/core/render/frame.js');
  const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
  const T = await import('/src/core/anim/three-d.js');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  const newDoc = () => createDoc({ width: 400, height: 300, fps: 12, frameCount: 12 });
  const rect = (doc, color, w, h, x, y, t3 = null, parent = null) => {
    const s = createLayer('shape', {}); s.shape = { kind: 'rect', w, h, fill: color, stroke: null };
    s.transform.x.value = x; s.transform.y.value = y;
    if (t3) { s.threeD = true; s.transform.z = { value: t3.z ?? 0, keys: [] }; s.transform.rotationX = { value: t3.rx ?? 0, keys: [] }; s.transform.rotationY = { value: t3.ry ?? 0, keys: [] }; }
    doc.layers[s.id] = s;
    if (parent) { s.parentId = parent.id; parent.childOrder.push(s.id); } else doc.order.push(s.id);
    return s;
  };
  const group = (doc, x, y, t3 = null) => {
    const g = createLayer('group', {}); g.transform.x.value = x; g.transform.y.value = y;
    if (t3) { g.threeD = true; g.transform.z = { value: t3.z ?? 0, keys: [] }; g.transform.rotationX = { value: t3.rx ?? 0, keys: [] }; g.transform.rotationY = { value: t3.ry ?? 0, keys: [] }; }
    doc.layers[g.id] = g; doc.order.push(g.id); return g;
  };
  const draw = (doc, f = 0, renderer = 'cpu') => {
    const eng = createRenderEngine({ createCanvas: mk, assets: { getBitmap: () => null, getAnimFrames: () => null }, renderer });
    const c = mk(400, 300); const x = c.getContext('2d', { willReadFrequently: true });
    eng.renderFrame(x, doc, f, {});
    const d = x.getImageData(0, 0, 400, 300).data; eng.dispose(); return d;
  };
  const px = (d, x, y) => { const i = (y * 400 + x) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
  const same = (a, b) => { let k = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) k++; return k; };
  const area = (d) => { let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++; return n; };
  return { newDoc, rect, group, draw, px, same, area, T };
}`;
const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255], GREEN = [0, 255, 0, 255];

test.describe('R47 3D 공간 규칙', () => {
  test('깊이 순서: 먼 것부터, 거리가 같으면 레이어 순서, 2D 는 경계, 규칙 끄면 레이어 순서', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      // 아래 빨강(가까움) · 위 파랑(멂) → 빨강이 앞
      const a = S.newDoc(); S.rect(a, '#ff0000', 160, 120, 200, 150, { z: -100 }); S.rect(a, '#0000ff', 160, 120, 200, 150, { z: 100 });
      const sorted = S.px(S.draw(a), 200, 150);
      a.camera3d.space3d = false;
      const off = S.px(S.draw(a), 200, 150);
      // 같은 깊이 → 위 레이어(파랑)
      const b = S.newDoc(); S.rect(b, '#ff0000', 160, 120, 200, 150, { z: 0, ry: 20 }); S.rect(b, '#0000ff', 160, 120, 200, 150, { z: 0, ry: -20 });
      const tie = S.px(S.draw(b), 200, 150);
      // 가까운 빨강 · 2D 초록 · 먼 파랑 → 2D 가 경계라 파랑이 맨 위
      const c = S.newDoc(); S.rect(c, '#ff0000', 160, 120, 200, 150, { z: -100 }); S.rect(c, '#00ff00', 40, 40, 200, 150); S.rect(c, '#0000ff', 60, 60, 200, 150, { z: 100 });
      const barrier = S.px(S.draw(c), 200, 150);
      // 카메라를 옆으로 돌리면 z 가 같아도 가까운 쪽이 앞(왼쪽 판이 카메라 쪽)
      const d = S.newDoc(); const l = S.rect(d, '#ff0000', 200, 200, 150, 150, { z: 0 }); const rr = S.rect(d, '#0000ff', 200, 200, 250, 150, { z: 0 });
      const def = S.T.defaultCamera3DValues(d); const cam = S.T.orbitCamera(def, 150, 0, 'orbit', 400);
      d.camera3d = { on: true, space3d: true }; for (const k of S.T.CAM3D_KEYS) d.camera3d[k] = { value: cam[k], keys: [] };
      const dd = S.draw(d);
      let red = 0, blue = 0; for (let x = 0; x < 400; x++) { const p = S.px(dd, x, 150); if (p[0] > 200 && p[2] < 50) red++; if (p[2] > 200 && p[0] < 50) blue++; }
      return { sorted, off, tie, barrier, camLeftX: cam.px < def.px, red, blue };
    }, SETUP);
    expect(r.sorted).toEqual(RED);
    expect(r.off).toEqual(BLUE);
    expect(r.tie).toEqual(BLUE);
    expect(r.barrier).toEqual(BLUE);
    expect(r.camLeftX).toBe(true);
    expect(r.red).toBeGreaterThan(r.blue);   // 겹친 곳에서 카메라 쪽(왼쪽) 빨강이 더 많이 보인다
  });

  test('3D 그룹: 안의 3D 레이어가 그룹 깊이·회전을 물려받음, 2D 자식은 평면 그대로, 그룹도 바깥 순서에 낌', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const own = S.newDoc(); S.rect(own, '#ff8800', 200, 120, 200, 150, { ry: 50, z: 60 });
      const grp = S.newDoc(); const g = S.group(grp, 200, 150, { ry: 50, z: 60 }); S.rect(grp, '#ff8800', 200, 120, 200, 150, { z: 0 }, g);   // 그룹 x·y 는 기준점(자식 위치는 문서 좌표)
      const flatOwn = S.newDoc(); S.rect(flatOwn, '#ff8800', 200, 120, 200, 150);
      const g2d = S.newDoc(); const gg = S.group(g2d, 200, 150, { ry: 50, z: 60 }); S.rect(g2d, '#ff8800', 200, 120, 200, 150, null, gg);
      // 빨강 3D 그룹(먼 z=200) 위에 놓아도, 아래 레이어 순서인 파랑(z=0)이 더 가까워 앞
      const o = S.newDoc(); S.rect(o, '#0000ff', 60, 60, 200, 150, { z: 0 }); const go = S.group(o, 200, 150, { z: 200 }); S.rect(o, '#ff0000', 300, 220, 200, 150, { z: 0 }, go);
      const og = S.draw(o);
      return {
        inherit: S.same(S.draw(own), S.draw(grp)), area: S.area(S.draw(grp)), flatArea: S.area(S.draw(flatOwn)),
        twoD: S.same(S.draw(flatOwn), S.draw(g2d)),
        outer: S.px(og, 200, 150), outerEdge: S.px(og, 110, 150),
      };
    }, SETUP);
    expect(r.inherit).toBe(0);
    expect(r.area).toBeLessThan(r.flatArea);
    expect(r.twoD).toBe(0);
    expect(r.outer).toEqual(BLUE);
    expect(r.outerEdge).toEqual(RED);
  });

  test('3D 따라가기 대상: 대상의 깊이·회전을 물려받음, 대상이 2D 면 예전 그대로', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const own = S.newDoc(); S.rect(own, '#ff8800', 200, 120, 200, 150, { ry: 40, rx: 15, z: 80 });
      const fol = S.newDoc(); const t = S.rect(fol, '#000000', 2, 2, 200, 150, { ry: 40, rx: 15, z: 80 }); t.visible = false;
      const c = S.rect(fol, '#ff8800', 200, 120, 0, 0, { z: 0 }); c.followId = t.id;
      const flat = S.newDoc(); const t2 = S.rect(flat, '#000000', 2, 2, 200, 150); t2.visible = false;
      const c2 = S.rect(flat, '#ff8800', 200, 120, 0, 0, { z: 0 }); c2.followId = t2.id;
      const plain = S.newDoc(); S.rect(plain, '#ff8800', 200, 120, 200, 150);
      const fo = S.draw(fol), ow = S.draw(own);
      let mx = 0; for (let i = 0; i < fo.length; i++) mx = Math.max(mx, Math.abs(fo[i] - ow[i]));
      return { mx, flat: S.same(S.draw(flat), S.draw(plain)) };
    }, SETUP);
    expect(r.mx).toBeLessThanOrEqual(1);
    expect(r.flat).toBe(0);
  });

  test('예전 파일(v14, 3D 있음)은 규칙 꺼짐 = 레이어 순서 그대로, 3D 없던 파일은 켬 · 명령 1건 · 왕복 · GPU 허용 기준', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const { migrate } = await import('/src/core/io/migrate.js');
      const { createStore } = await import('/src/core/doc/store.js');
      const { buildProjectFile, importProjectFile } = await import('/src/core/io/project-file.js');
      const a = S.newDoc(); S.rect(a, '#ff0000', 160, 120, 200, 150, { z: -100 }); S.rect(a, '#0000ff', 160, 120, 200, 150, { z: 100 });
      const old = JSON.parse(JSON.stringify(a)); old.version = 14; old.camera3d = { on: false };
      const up = migrate(old);
      const upPx = S.px(S.draw(up), 200, 150);
      const plain = JSON.parse(JSON.stringify(S.newDoc())); plain.version = 14; plain.camera3d = { on: false };
      const upPlain = migrate(plain).camera3d;
      const store = createStore(up);
      const d0 = store.undoDepth();
      store.apply({ type: 'setSpace3D', on: true });
      const onPx = S.px(S.draw(store.get()), 200, 150);
      const depth = store.undoDepth() - d0;
      const file = JSON.parse(JSON.stringify(await buildProjectFile(store.get())));
      const { doc: back } = await importProjectFile(file);
      store.undo();
      // GPU: 깊이 순서 + 3D 그룹 장면
      const g = S.newDoc();
      const bg = S.rect(g, '#224466', 400, 300, 200, 150);
      S.rect(g, '#ff0000', 160, 120, 180, 140, { z: -50, ry: 25 }); const gr = S.group(g, 220, 160, { ry: -30, z: 40 }); S.rect(g, '#00cc88', 150, 100, 220, 160, { rx: 20 }, gr);
      const cc = S.draw(g, 0, 'cpu'), gg = S.draw(g, 0, 'gpu');
      let mx = 0, sum = 0; for (let i = 0; i < cc.length; i++) { const e = Math.abs(cc[i] - gg[i]); mx = Math.max(mx, e); sum += e; }
      return { space: up.camera3d.space3d, upPx, upPlain, onPx, depth, back: back.camera3d.space3d, undone: store.get().camera3d.space3d, mx, mean: sum / cc.length };
    }, SETUP);
    expect(r.space).toBe(false);
    expect(r.upPx).toEqual(BLUE);
    expect(r.upPlain).toEqual({ on: false, space3d: true });
    expect(r.onPx).toEqual(RED);
    expect(r.depth).toBe(1);
    expect(r.back).toBe(true);
    expect(r.undone).toBe(false);
    expect(r.mx).toBeLessThanOrEqual(3);
    expect(r.mean).toBeLessThanOrEqual(0.5);
  });

  test('화면: 그룹을 고르면 3D 칸(그룹 안내), 카메라 칸의 깊이 순서 스위치', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage));
    const gid = await page.evaluate(() => {
      const st = window.__store.get();
      const ids = st.order.filter((k) => ['image', 'shape'].includes(st.layers[k].type)).slice(0, 2);
      window.__store.apply({ type: 'group', ids });
      const g = Object.values(window.__store.get().layers).find((l) => l.type === 'group');
      window.__editorState.set({ selection: [g.id] });
      return g.id;
    });
    const sec = page.locator('.inspector-section', { has: page.locator('.inspector-section-title', { hasText: /^3D$/ }) });
    await expect(sec).toBeVisible();
    await sec.locator('.three-d-switch', { hasText: '3D 레이어' }).locator('input').check();   // R49: 재질 스위치와 구별
    await expect(sec.locator('.three-d-hint')).toHaveText('안의 3D 레이어가 깊이와 회전을 물려받습니다');
    expect(await page.evaluate((id) => !!window.__store.get().layers[id].threeD, gid)).toBe(true);
    await page.evaluate(() => window.__editorState.set({ selection: [], cameraActive: true }));
    const cam = page.locator('.inspector-section', { has: page.locator('.inspector-section-title', { hasText: /^3D 카메라$/ }) });
    const sp = cam.locator('.three-d-switch', { hasText: '깊이 순서' }).locator('input');
    await expect(sp).toBeChecked();
    await sp.uncheck();
    expect(await page.evaluate(() => window.__store.get().camera3d.space3d)).toBe(false);
    expect(errors).toEqual([]);
  });
});
