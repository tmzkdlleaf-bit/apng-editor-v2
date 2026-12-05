// R46 — 3D 카메라: 꺼짐·기본값이면 R45 와 픽셀 동일, 위치·바라보는 점·화각에 따른 원근, 2D 레이어는 그대로,
//   키·식, 명령·되돌리기, 파일 왕복·v13 → v14, 궤도 수학, 화면(카메라 섹션·궤도 도구·타임라인 줄).
import { test, expect } from '@playwright/test';

const SETUP = `async () => {
  const { createRenderEngine } = await import('/src/core/render/frame.js');
  const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
  const T = await import('/src/core/anim/three-d.js');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  const makeDoc = (t3, cam = null) => {
    const doc = createDoc({ width: 400, height: 300, fps: 12, frameCount: 12 });
    const s = createLayer('shape', {}); s.shape = { kind: 'rect', w: 200, h: 120, fill: '#ff8800', stroke: null };
    s.transform.x.value = 200; s.transform.y.value = 150;
    if (t3) { s.threeD = true; s.transform.z = { value: t3.z ?? 0, keys: [] }; s.transform.rotationX = { value: t3.rx ?? 0, keys: [] }; s.transform.rotationY = { value: t3.ry ?? 0, keys: [] }; }
    doc.layers[s.id] = s; doc.order.push(s.id);
    if (cam) {
      const def = T.defaultCamera3DValues(doc);
      doc.camera3d = { on: true };
      for (const k of T.CAM3D_KEYS) doc.camera3d[k] = { value: cam[k] ?? def[k], keys: [] };
    }
    return { doc, s, def: T.defaultCamera3DValues(doc) };
  };
  const draw = (doc, f = 0, opts = {}, renderer = 'cpu', W = 400, H = 300) => {
    const eng = createRenderEngine({ createCanvas: mk, assets: { getBitmap: () => null, getAnimFrames: () => null }, renderer });
    const c = mk(W, H); const x = c.getContext('2d', { willReadFrequently: true });
    eng.renderFrame(x, doc, f, opts);
    const d = x.getImageData(0, 0, W, H).data; eng.dispose();
    return d;
  };
  const measure = (d, W = 400, H = 300) => {
    let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, n = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 128) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const col = (cx) => { let k = 0; for (let y = 0; y < H; y++) if (d[(y * W + cx) * 4 + 3] > 128) k++; return k; };
    return { box: [x0, y0, x1, y1], n, left: n ? col(x0 + 2) : 0, right: n ? col(x1 - 2) : 0 };
  };
  const same = (a, b) => { let k = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) k++; return k; };
  return { makeDoc, draw, measure, same, createLayer, T };
}`;

test.describe('R46 3D 카메라', () => {
  test('꺼짐·기본값은 R45 와 픽셀 동일, 2D 레이어는 카메라와 무관', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const rot = { ry: 35, rx: -20, z: 80 };
      const base = S.draw(S.makeDoc(rot).doc);
      const flat2d = S.draw(S.makeDoc(null).doc);
      const noField = S.makeDoc(rot).doc; delete noField.camera3d;
      return {
        noField: S.same(base, S.draw(noField)),
        onDefault: S.same(base, S.draw(S.makeDoc(rot, {}).doc)),
        flatOnDefault: S.same(flat2d, S.draw(S.makeDoc({}, {}).doc)),        // 평평한 3D + 기본 시점 = 2D
        twoDMoved: S.same(flat2d, S.draw(S.makeDoc(null, { px: 50, pz: -300, fov: 70 }).doc)), // 2D 레이어는 안 바뀜
      };
    }, SETUP);
    expect(r).toEqual({ noField: 0, onDefault: 0, flatOnDefault: 0, twoDMoved: 0 });
  });

  test('원근: 다가가면 커짐, 화각 좁히면 커짐, 옆으로 돌면 사다리꼴, 뒤로 돌면 안 보임', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const { def } = S.makeDoc({}, {});
      const W = (m) => m.box[2] - m.box[0] + 1;
      const flat = S.measure(S.draw(S.makeDoc({}, {}).doc));
      const near = S.measure(S.draw(S.makeDoc({}, { pz: def.pz / 2 }).doc));
      const tele = S.measure(S.draw(S.makeDoc({}, { fov: 20 }).doc));
      const side = S.T.orbitCamera(def, 100, 0, 'orbit', 400);           // 40° 돌기
      const sideM = S.measure(S.draw(S.makeDoc({}, side).doc));
      const back = S.T.orbitCamera(def, 450, 0, 'orbit', 400);           // 180° → 뒤에서 봄(판 뒷면이 보임)
      const behind = S.measure(S.draw(S.makeDoc({}, { pz: 300, tz: 600 }).doc));   // 판이 카메라 뒤
      const pan = S.measure(S.draw(S.makeDoc({}, S.T.orbitCamera(def, 30, 0, 'pan', 400)).doc));
      return { flatW: W(flat), nearW: W(near), teleW: W(tele), side: sideM, backN: S.measure(S.draw(S.makeDoc({}, back).doc)).n, behindN: behind.n, panX0: pan.box[0], flatX0: flat.box[0] };
    }, SETUP);
    expect(r.flatW).toBe(200);
    expect(r.nearW).toBeGreaterThan(380);                 // 거리 절반 → 두 배(화면 밖으로 잘림)
    expect(r.teleW).toBeGreaterThan(380);
    expect(Math.abs(r.side.left - r.side.right)).toBeGreaterThan(10);
    expect(r.backN).toBeGreaterThan(1000);                // 뒷면도 보인다(R45 판은 양면)
    expect(r.behindN).toBe(0);
    expect(Math.abs((r.panX0 - r.flatX0) - 30)).toBeLessThanOrEqual(1);   // 옮기기: 끈 만큼 그림이 따라 움직임
  });

  test('키·식·결정론·루프·GPU 미리보기 허용 기준', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const a = S.makeDoc({ ry: 10 }, {});
      a.doc.camera3d.px.keys = [{ f: 0, v: 200, ease: 'linear' }, { f: 6, v: 420, ease: 'linear' }, { f: 12, v: 200, ease: 'linear' }];
      const k1 = S.draw(a.doc, 3), k2 = S.draw(a.doc, 3);
      const loop = S.same(S.draw(a.doc, 0), S.draw(a.doc, 12));
      const b = S.makeDoc({ ry: 10 }, { px: 310 });                       // 3 프레임 = 200 + 110
      const keyEq = S.same(k1, S.draw(b.doc, 0));
      const c = S.makeDoc({ ry: 10 }, {}); c.doc.camera3d.px.expr = { on: true, src: 'value + frame * 10' };
      const exprEq = S.same(S.draw(c.doc, 11), S.draw(b.doc, 0));
      const bg = S.createLayer('shape', {}); bg.shape = { kind: 'rect', w: 400, h: 300, fill: '#224466', stroke: null }; bg.transform.x.value = 200; bg.transform.y.value = 150;
      b.doc.layers[bg.id] = bg; b.doc.order.unshift(bg.id);
      const cc = S.draw(b.doc, 0, {}, 'cpu'), gg = S.draw(b.doc, 0, {}, 'gpu');
      let mx = 0, sum = 0; for (let i = 0; i < cc.length; i++) { const e = Math.abs(cc[i] - gg[i]); mx = Math.max(mx, e); sum += e; }
      return { rep: S.same(k1, k2), loop, keyEq, exprEq, mx, mean: sum / cc.length };
    }, SETUP);
    expect(r.rep).toBe(0);
    expect(r.loop).toBe(0);
    expect(r.keyEq).toBe(0);
    expect(r.exprEq).toBe(0);
    expect(r.mx).toBeLessThanOrEqual(3);
    expect(r.mean).toBeLessThanOrEqual(0.5);
  });

  test('궤도 수학: 돌아도 거리 같음, 위아래 ±85°, 옮기기는 둘 다, 다가가기는 위치만', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const T = await import('/src/core/anim/three-d.js');
      const c = { px: 200, py: 150, pz: -555.56, tx: 200, ty: 150, tz: 0, fov: 39.6 };
      const dist = (o) => Math.hypot(o.px - o.tx, o.py - o.ty, o.pz - o.tz);
      const o = T.orbitCamera(c, 123, 45, 'orbit', 400);
      const up = T.orbitCamera(c, 0, 10000, 'orbit', 400);
      const pitch = Math.atan2(-(up.py - up.ty), Math.hypot(up.px - up.tx, up.pz - up.tz)) * 180 / Math.PI;
      const p = T.orbitCamera(c, 20, -10, 'pan', 400);
      const d = T.orbitCamera(c, 0, 100, 'dolly', 400);
      const zero = T.orbitCamera(c, 0, 0, 'orbit', 400);
      return {
        dist0: dist(c), dist1: dist(o), pitch,
        panSame: Math.abs((p.px - p.tx) - (c.px - c.tx)) < 1e-9 && Math.abs((p.pz - p.tz) - (c.pz - c.tz)) < 1e-9, panMoved: p.tx !== c.tx,
        dollyCloser: dist(d) < dist(c), dollyT: [d.tx, d.ty, d.tz],
        zero: Math.abs(zero.px - c.px) + Math.abs(zero.py - c.py) + Math.abs(zero.pz - c.pz),
      };
    });
    expect(Math.abs(r.dist1 - r.dist0)).toBeLessThan(1e-6);
    expect(Math.abs(r.pitch - 85)).toBeLessThan(1e-6);
    expect(r.panSame).toBe(true); expect(r.panMoved).toBe(true);
    expect(r.dollyCloser).toBe(true); expect(r.dollyT).toEqual([200, 150, 0]);
    expect(r.zero).toBeLessThan(1e-9);
  });

  test('명령: 켜기 1건·값 채움, 키 넣기·빼기, 여러 값 한 번에, 캔버스 크기 바꾸기, 파일 왕복·v13 → v14', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { createStore } = await import('/src/core/doc/store.js');
      const { createDoc } = await import('/src/core/doc/schema.js');
      const { buildProjectFile, importProjectFile } = await import('/src/core/io/project-file.js');
      const { migrate, CURRENT_VERSION } = await import('/src/core/io/migrate.js');
      const doc = createDoc({ width: 400, height: 300, fps: 12, frameCount: 12 });
      const store = createStore(doc);
      const d0 = store.undoDepth();
      store.apply({ type: 'setCamera3D', on: true });
      const c = store.get().camera3d;
      const seeded = { on: c.on, px: c.px.value, py: c.py.value, pz: Math.round(c.pz.value * 100) / 100, tz: c.tz.value, fov: Math.round(c.fov.value * 10) / 10 };
      store.apply({ type: 'setCameraProp', cam: '3d', prop: 'px', value: 260, f: 4 });
      const keyed = store.get().camera3d.px.keys.map((k) => [k.f, k.v]);
      store.apply({ type: 'removeCameraKey', cam: '3d', prop: 'px', f: 4 });
      const unkeyed = store.get().camera3d.px.keys.length;
      store.apply({ type: 'setCamera3DValues', values: { px: 111, pz: -900 }, f: 2, autoKey: false });
      const vals = [store.get().camera3d.px.value, store.get().camera3d.pz.value, store.get().camera3d.px.keys.length];
      store.apply({ type: 'setCamera3DValues', values: { py: 77 }, f: 2, autoKey: true });
      const auto = store.get().camera3d.py.keys.map((k) => [k.f, k.v]);
      store.apply({ type: 'setExpr', id: null, path: 'camera3d.fov', expr: { on: true, src: 'value * 2' } });
      store.apply({ type: 'resizeCanvas', width: 500, height: 300, recenter: true });
      const moved = [store.get().camera3d.px.value, store.get().camera3d.tx.value];
      store.apply({ type: 'setCamera3D', on: false });
      const offKeeps = store.get().camera3d.px.value;
      const file = JSON.parse(JSON.stringify(await buildProjectFile(store.get())));
      const { doc: back } = await importProjectFile(file);
      const old = JSON.parse(JSON.stringify(createDoc({ width: 400, height: 300 }))); old.version = 13; delete old.camera3d;
      const up = migrate(old);
      const brokenOn = migrate({ ...JSON.parse(JSON.stringify(old)), camera3d: { on: true, px: 5 } });
      const depth = store.undoDepth() - d0;
      for (let i = 0; i < depth; i++) store.undo();
      return {
        seeded, keyed, unkeyed, vals, auto, moved, offKeeps,
        back: { on: back.camera3d.on, px: back.camera3d.px.value, expr: back.camera3d.fov.expr },
        ver: up.version, cur: CURRENT_VERSION, upCam: up.camera3d,
        broken: { px: brokenOn.camera3d.px.value, tx: brokenOn.camera3d.tx.value, n: Object.keys(brokenOn.camera3d).length },
        undone: store.get().camera3d,
      };
    });
    expect(r.seeded).toEqual({ on: true, px: 200, py: 150, pz: -555.56, tz: 0, fov: 39.6 });
    expect(r.keyed).toEqual([[4, 260]]);
    expect(r.unkeyed).toBe(0);
    expect(r.vals).toEqual([111, -900, 0]);
    expect(r.auto).toEqual([[2, 77]]);
    expect(r.moved).toEqual([161, 250]);
    expect(r.offKeeps).toBe(161);
    expect(r.back).toEqual({ on: false, px: 161, expr: { on: true, src: 'value * 2' } });
    expect(r.ver).toBe(15);   // R47: 최신 15
    expect(r.cur).toBe(15);
    expect(r.upCam).toEqual({ on: false, space3d: true });   // R47: 3D 레이어 없는 파일은 공간 규칙 켬
    expect(r.broken).toEqual({ px: 5, tx: 200, n: 9 });
    expect(r.undone).toEqual({ on: false, space3d: true });
  });

  test('화면: 카메라 단추 → 3D 카메라 섹션 → 켜기 · 궤도 도구 끌기 1건 · 타임라인 카메라 줄', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage));
    await page.evaluate(() => window.__editorState.set({ cameraActive: true, selection: [], f: 0 }));
    const sec = page.locator('.inspector-section', { has: page.locator('.inspector-section-title', { hasText: /^3D 카메라$/ }) });
    await expect(sec).toBeVisible();
    await expect(page.locator('.inspector-section-title', { hasText: /^화면 카메라$/ })).toBeVisible();
    await sec.locator('.three-d-switch', { hasText: '3D 카메라 켜기' }).locator('input').check();
    expect(await page.evaluate(() => window.__store.get().camera3d.on)).toBe(true);
    const fov = sec.locator('.num-field', { hasText: '화각' }).locator('input');
    await fov.fill('50'); await fov.press('Enter');
    expect(await page.evaluate(() => window.__store.get().camera3d.fov.value)).toBe(50);

    // 궤도 도구: 도구 막대에서 고르고 캔버스를 끈다 → 위치만 바뀌고 되돌리기 1건
    await page.locator('.toolbar-btn[data-tool="orbit"]').click();
    const before = await page.evaluate(() => ({ d: window.__store.undoDepth(), c: JSON.parse(JSON.stringify(window.__store.get().camera3d)) }));
    const box = await page.locator('canvas.stage-overlay').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy); await page.mouse.down();
    await page.mouse.move(cx + 40, cy + 10, { steps: 4 }); await page.mouse.move(cx + 80, cy + 20, { steps: 4 });
    await page.mouse.up();
    const after = await page.evaluate(() => ({ d: window.__store.undoDepth(), c: window.__store.get().camera3d }));
    expect(after.d - before.d).toBe(1);
    expect(after.c.px.value).not.toBe(before.c.px.value);
    expect(after.c.tx.value).toBe(before.c.tx.value);
    await page.evaluate(() => window.__store.undo());
    expect(await page.evaluate(() => window.__store.get().camera3d.px.value)).toBe(before.c.px.value);

    // 키를 넣으면 타임라인 카메라 줄이 생긴다
    expect(await page.locator('.tl-row-camera').count()).toBe(0);
    await sec.locator('.num-field', { hasText: '위치 X' }).locator('.kf-diamond').click();
    await expect(page.locator('.tl-row-camera')).toHaveCount(1);
    expect(errors).toEqual([]);
  });
});
