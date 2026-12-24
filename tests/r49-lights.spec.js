// R49 — 3D 조명·그림자: 조명이 없거나 빛 받기를 끄면 예전 그대로, 주변광·평행광·점광·스포트라이트 밝기,
//   판이 판에 드리우는 그림자(드리우기·받기 스위치), 뒷면, 키·결정론, GPU 켜도 같음, 명령·되돌리기·왕복·v15 → v16.
import { test, expect } from '@playwright/test';

const SETUP = `async () => {
  const { createRenderEngine } = await import('/src/core/render/frame.js');
  const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
  const LG = await import('/src/core/anim/lights.js');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  const W = 400, H = 300;
  const newDoc = () => { const d = createDoc({ width: W, height: H, fps: 12, frameCount: 12 }); return d; };
  const rect = (d, color, w, h, x, y, t3, mat) => {
    const s = createLayer('shape', {}); s.shape = { kind: 'rect', w, h, fill: color, stroke: null };
    s.transform.x.value = x; s.transform.y.value = y;
    if (t3) { s.threeD = true; s.transform.z = { value: t3.z ?? 0, keys: [] }; s.transform.rotationX = { value: t3.rx ?? 0, keys: [] }; s.transform.rotationY = { value: t3.ry ?? 0, keys: [] }; }
    if (mat) s.material = { lit: true, cast: false, accept: true, ...mat };
    d.layers[s.id] = s; d.order.push(s.id); return s;
  };
  const light = (d, kind, o = {}) => {
    const def = LG.lightDefaults(d, kind);
    const L = { id: 'L' + (d.lights3d.length + 1), name: '', kind, color: o.color ?? '#ffffff', on: true, cast: !!o.cast };
    for (const k of LG.LIGHT_PROPS) L[k] = { value: o[k] ?? def[k], keys: [] };
    d.lights3d.push(L); return L;
  };
  const draw = (doc, f = 0, renderer = 'cpu') => {
    const eng = createRenderEngine({ createCanvas: mk, assets: { getBitmap: () => null, getAnimFrames: () => null }, renderer });
    const c = mk(W, H); const x = c.getContext('2d', { willReadFrequently: true });
    eng.renderFrame(x, doc, f, {});
    const st = eng.stats();
    const d = x.getImageData(0, 0, W, H).data; eng.dispose();
    d.st = st; return d;
  };
  const px = (d, x, y) => { const i = (y * W + x) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
  const same = (a, b) => { let k = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) k++; return k; };
  return { newDoc, rect, light, draw, px, same, W, H };
}`;

test.describe('R49 3D 조명·그림자', () => {
  test('조명 없음·빛 받기 끔·2D 레이어는 예전 그대로, 주변광 100% = 원래 색', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const base = S.newDoc(); S.rect(base, '#c08040', 200, 120, 200, 150, { ry: 30 }); S.rect(base, '#3060a0', 60, 60, 80, 60);
      const ref = S.draw(base);
      const off = S.newDoc(); S.rect(off, '#c08040', 200, 120, 200, 150, { ry: 30 }, { lit: false }); S.rect(off, '#3060a0', 60, 60, 80, 60); S.light(off, 'point');
      const amb = S.newDoc(); S.rect(amb, '#c08040', 200, 120, 200, 150, { ry: 30 }); S.rect(amb, '#3060a0', 60, 60, 80, 60); S.light(amb, 'ambient', { intensity: 100 });
      const dim = S.newDoc(); S.rect(dim, '#c08040', 200, 120, 200, 150, { ry: 30 }); S.rect(dim, '#3060a0', 60, 60, 80, 60); S.light(dim, 'ambient', { intensity: 50 });
      const offL = S.newDoc(); S.rect(offL, '#c08040', 200, 120, 200, 150, { ry: 30 }); S.rect(offL, '#3060a0', 60, 60, 80, 60); S.light(offL, 'point').on = false;
      const dd = S.draw(dim);
      return { off: S.same(ref, S.draw(off)), amb: S.same(ref, S.draw(amb)), lightOff: S.same(ref, S.draw(offL)), dimC: S.px(dd, 200, 150), dim2d: S.px(dd, 80, 60), refC: S.px(ref, 200, 150) };
    }, SETUP);
    expect(r.off).toBe(0);
    expect(r.amb).toBe(0);
    expect(r.lightOff).toBe(0);
    expect(r.dimC.slice(0, 3)).toEqual(r.refC.slice(0, 3).map((v) => Math.round(v / 2)));
    expect(r.dim2d).toEqual([0x30, 0x60, 0xa0, 255]);     // 2D 레이어는 조명과 무관
  });

  test('평행광 각도, 점광 가운데가 밝음, 스포트 원뿔 밖은 어두움, 뒤에서 비추면 검정, 색 조명', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const plane = (d) => S.rect(d, '#ffffff', 300, 200, 200, 150, { z: 0 });
      const front = S.newDoc(); plane(front); S.light(front, 'parallel', { px: 200, py: 150, pz: -500, tx: 200, ty: 150, tz: 0 });
      const side = S.newDoc(); plane(side); S.light(side, 'parallel', { px: 200 - 500 * Math.sin(Math.PI / 3), py: 150, pz: -500 * Math.cos(Math.PI / 3), tx: 200, ty: 150, tz: 0 });
      const back = S.newDoc(); plane(back); S.light(back, 'parallel', { px: 200, py: 150, pz: 500, tx: 200, ty: 150, tz: 0 });
      const pt = S.newDoc(); plane(pt); S.light(pt, 'point', { px: 200, py: 150, pz: -100 });
      const sp = S.newDoc(); plane(sp); S.light(sp, 'spot', { px: 200, py: 150, pz: -200, tx: 200, ty: 150, tz: 0, cone: 30, feather: 0 });
      const col = S.newDoc(); plane(col); S.light(col, 'ambient', { intensity: 100, color: '#ff8000' });
      const p = S.draw(pt), s = S.draw(sp);
      return {
        front: S.px(S.draw(front), 200, 150), side: S.px(S.draw(side), 200, 150), back: S.px(S.draw(back), 200, 150),
        ptC: S.px(p, 200, 150)[0], ptE: S.px(p, 60, 60)[0],
        spC: S.px(s, 200, 150)[0], spE: S.px(s, 80, 70)[0], col: S.px(S.draw(col), 200, 150),
      };
    }, SETUP);
    expect(r.front).toEqual([255, 255, 255, 255]);
    expect(Math.abs(r.side[0] - 128)).toBeLessThanOrEqual(1);     // cos 60° = 0.5
    expect(r.back).toEqual([0, 0, 0, 255]);
    expect(r.ptC).toBe(255);
    expect(r.ptE).toBeLessThan(150);
    expect(r.spC).toBe(255);
    expect(r.spE).toBe(0);
    expect(r.col).toEqual([255, 128, 0, 255]);
  });

  test('그림자: 드리우기 켠 판이 뒤 판을 가림, 드리우기·받기·조명 그림자 끄면 없음, 진하기 50%', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const build = (o = {}) => {
        const d = S.newDoc();
        S.rect(d, '#ffffff', 400, 300, 200, 150, { z: 200 }, { accept: o.accept ?? true });              // 받는 판(뒤)
        S.rect(d, '#ff0000', 60, 60, 120, 150, { z: 0 }, { cast: o.cast ?? true });                       // 드리우는 판(앞, 왼쪽)
        S.light(d, 'parallel', { px: 200, py: 150, pz: -600, tx: 200, ty: 150, tz: 0, cast: o.lcast ?? true, dark: o.dark ?? 100 });
        return d;
      };
      // 앞 판(z 0)은 정면 평행광에 그림자를 바로 뒤 판(z 200)에 드리운다. 화면에서는 원근 때문에 그림자가 가운데 쪽으로 작게
      //   보여 앞 판 오른쪽 옆으로 일부가 드러난다. 검은(불투명) 픽셀 수로 센다.
      const sample = (d) => { const p = S.draw(d); let n = 0; for (let y = 0; y < S.H; y++) for (let x = 0; x < S.W; x++) { const q = S.px(p, x, y); if (q[3] === 255 && q[0] < 40 && q[1] < 40 && q[2] < 40) n++; } return n; };
      const half = (d) => { const p = S.draw(d); let n = 0; for (let y = 0; y < S.H; y++) for (let x = 0; x < S.W; x++) { const q = S.px(p, x, y); if (q[3] === 255 && Math.abs(q[0] - 128) <= 2 && Math.abs(q[1] - 128) <= 2 && Math.abs(q[2] - 128) <= 2) n++; } return n; };
      return { on: sample(build()), noCast: sample(build({ cast: false })), noAccept: sample(build({ accept: false })), noLight: sample(build({ lcast: false })), halfN: half(build({ dark: 50 })) };
    }, SETUP);
    expect(r.on).toBeGreaterThan(300);      // 검은 그림자 픽셀이 보인다(앞 판보다 작아 가장자리 일부는 앞 판 밖)
    expect(r.noCast).toBe(0);
    expect(r.noAccept).toBe(0);
    expect(r.noLight).toBe(0);
    expect(r.halfN).toBeGreaterThan(300);   // 진하기 50% → 회색
  });

  test('키·결정론·루프, GPU 켜면 조명 레이어도 GPU 원근(R54) — CPU 와 허용 기준 안', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const d = S.newDoc(); S.rect(d, '#e0c0a0', 260, 180, 200, 150, { ry: 25 }, { cast: true }); S.rect(d, '#ffffff', 400, 300, 200, 150, { z: 150 });
      const L = S.light(d, 'spot', { cast: true }); L.intensity.keys = [{ f: 0, v: 40, ease: 'linear' }, { f: 6, v: 140, ease: 'linear' }, { f: 12, v: 40, ease: 'linear' }];
      S.light(d, 'ambient');
      const a = S.draw(d, 3), b = S.draw(d, 3), c0 = S.draw(d, 0), c12 = S.draw(d, 12), c6 = S.draw(d, 6);
      const g = S.draw(d, 3, 'gpu');
      let mx = 0; for (let i = 0; i < a.length; i++) mx = Math.max(mx, Math.abs(a[i] - g[i]));
      return { rep: S.same(a, b), loop: S.same(c0, c12), changes: S.same(c0, c6) > 1000, mx, persps: g.st.gpuComposite?.frame?.persps ?? 0 };
    }, SETUP);
    expect(r.rep).toBe(0);
    expect(r.loop).toBe(0);
    expect(r.changes).toBe(true);
    expect(r.persps).toBeGreaterThan(0);   // R54: 조명 레이어도 GPU 에서
    expect(r.mx).toBeLessThanOrEqual(3);
  });

  test('명령: 조명 추가·값·키·지우기 각 1건, 재질 스위치, 캔버스 크기 바꾸기, 파일 왕복, v15 → v16', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { createStore } = await import('/src/core/doc/store.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const { buildProjectFile, importProjectFile } = await import('/src/core/io/project-file.js');
      const { migrate, CURRENT_VERSION } = await import('/src/core/io/migrate.js');
      const doc = createDoc({ width: 400, height: 300, fps: 12, frameCount: 12 });
      const s = createLayer('shape', {}); s.threeD = true; doc.layers[s.id] = s; doc.order.push(s.id);
      const g = createLayer('group', {}); doc.layers[g.id] = g; doc.order.push(g.id);
      const store = createStore(doc);
      const d0 = store.undoDepth();
      store.apply({ type: 'addLight', kind: 'spot', id: 'L1' });
      const added = store.get().lights3d.map((L) => [L.id, L.kind, L.name, L.intensity.value, L.cone.value]);
      store.apply({ type: 'setLightProp', id: 'L1', prop: 'intensity', value: 70 });
      store.apply({ type: 'setLightProp', id: 'L1', prop: 'px', value: 50, f: 3 });
      store.apply({ type: 'setLight', id: 'L1', patch: { color: '#ff0000', cast: true, kind: 'bogus' } });
      const L = store.get().lights3d[0];
      const vals = { I: L.intensity.value, keys: L.px.keys.map((k) => [k.f, k.v]), color: L.color, cast: L.cast, kind: L.kind };
      store.apply({ type: 'removeLightKey', id: 'L1', prop: 'px', f: 3 });
      const unkeyed = store.get().lights3d[0].px.keys.length;
      store.apply({ type: 'setMaterial', ids: [s.id, g.id], key: 'cast', value: true });
      const mat = [store.get().layers[s.id].material, store.get().layers[g.id].material ?? null];
      store.apply({ type: 'resizeCanvas', width: 500, height: 300, recenter: true });
      const shifted = [store.get().lights3d[0].px.value, store.get().lights3d[0].tx.value];
      const file = JSON.parse(JSON.stringify(await buildProjectFile(store.get())));
      const { doc: back } = await importProjectFile(file);
      store.apply({ type: 'removeLight', id: 'L1' });
      const removed = store.get().lights3d.length;
      const depth = store.undoDepth() - d0;
      for (let i = 0; i < depth; i++) store.undo();
      const old = JSON.parse(JSON.stringify(createDoc({ width: 400, height: 300 }))); old.version = 15; delete old.lights3d;
      const up = migrate(old);
      const broken = migrate({ ...JSON.parse(JSON.stringify(old)), lights3d: [{ kind: 'point' }, { kind: 'nope' }, null, { id: 'x', kind: 'ambient', color: 'red' }] });
      return {
        added, vals, unkeyed, mat, shifted, removed, depth, undone: store.get().lights3d,
        back: { n: back.lights3d.length, color: back.lights3d[0].color, I: back.lights3d[0].intensity.value, mat: back.layers[s.id].material },
        ver: up.version, cur: CURRENT_VERSION, upL: up.lights3d,
        broken: broken.lights3d.map((x) => [x.kind, x.color, x.intensity.value, typeof x.id]),
      };
    });
    expect(r.added).toEqual([['L1', 'spot', '스포트라이트 1', 100, 90]]);
    expect(r.vals).toEqual({ I: 70, keys: [[3, 50]], color: '#ff0000', cast: true, kind: 'spot' });
    expect(r.unkeyed).toBe(0);
    expect(r.mat).toEqual([{ lit: true, cast: true, accept: true }, null]);
    expect(r.shifted).toEqual([170, 250]);
    expect(r.removed).toBe(0);
    expect(r.depth).toBe(8);
    expect(r.undone).toEqual([]);
    expect(r.back).toEqual({ n: 1, color: '#ff0000', I: 70, mat: { lit: true, cast: true, accept: true } });
    expect(r.ver).toBe(16);
    expect(r.cur).toBe(16);
    expect(r.upL).toEqual([]);
    expect(r.broken).toEqual([['point', '#ffffff', 100, 'string'], ['ambient', '#ffffff', 30, 'string']]);
  });

  test('화면: 카메라 단추 → 조명 칸 · 조명 추가 · 세기 · 키 → 타임라인 카메라 줄 · 3D 칸 재질 스위치', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage));
    await page.evaluate(() => window.__editorState.set({ cameraActive: true, selection: [], f: 0 }));
    const sec = page.locator('.inspector-section:has(.inspector-section-title:text-is("조명"))');
    await expect(sec).toBeVisible();
    await sec.locator('.light-add button', { hasText: '조명 추가' }).click();
    expect(await page.evaluate(() => window.__store.get().lights3d.map((L) => L.kind))).toEqual(['point']);
    await expect(sec.locator('.light-block')).toHaveCount(1);
    const inten = sec.locator('.num-field[data-light-prop="intensity"] input');
    await inten.fill('80'); await inten.press('Enter');
    expect(await page.evaluate(() => window.__store.get().lights3d[0].intensity.value)).toBe(80);
    await expect(sec.locator('.num-field[data-light-prop="cone"]')).toHaveCount(0);   // 점광은 원뿔 없음
    expect(await page.locator('.tl-row-camera').count()).toBe(0);
    await sec.locator('.num-field[data-light-prop="px"] .kf-diamond').click();
    await expect(page.locator('.tl-row-camera')).toHaveCount(1);
    // 그림자 진하기는 그림자 드리우기를 켜야 보인다
    await expect(sec.locator('.num-field[data-light-prop="dark"]')).toBeHidden();
    await sec.locator('.three-d-switch', { hasText: '그림자 드리우기' }).locator('input').check();
    await expect(sec.locator('.num-field[data-light-prop="dark"]')).toBeVisible();
    // 레이어를 고르고 3D 를 켜면 재질 스위치
    const id = await page.evaluate(() => { const st = window.__store.get(); const id = st.order.find((k) => st.layers[k].type === 'image'); window.__store.apply({ type: 'set3D', ids: [id], on: true }); window.__editorState.set({ selection: [id], cameraActive: false }); return id; });
    const td = page.locator('.inspector-section:has(.inspector-section-title:text-is("3D"))');
    await expect(td.locator('input[data-mat="lit"]')).toBeChecked();
    await expect(td.locator('input[data-mat="cast"]')).not.toBeChecked();
    await td.locator('input[data-mat="cast"]').check();
    expect(await page.evaluate((i) => window.__store.get().layers[i].material, id)).toEqual({ lit: true, cast: true, accept: true });
    // 조명 칸은 조명이 있으니 카메라 단추를 꺼도 보인다
    await expect(sec).toBeVisible();
    await sec.locator('.light-head button', { hasText: '지우기' }).click();
    expect(await page.evaluate(() => window.__store.get().lights3d.length)).toBe(0);
    expect(errors).toEqual([]);
  });
});
