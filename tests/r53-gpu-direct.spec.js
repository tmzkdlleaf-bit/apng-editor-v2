// R53 — GPU 미리보기 바로 보여주기: GPU 로 다 그린 프레임을 일반 캔버스로 되가져오지 않고 그림(ImageBitmap)으로 넘겨 화면에 띄운다.
//   엔진: 넘긴 그림 = 예전 방식(되가져와 ctx 에 그림)과 같은 픽셀, 못 쓰는 경우(보통 캔버스·CPU·GPU 판 비어 있음)는 예전 그대로.
//   화면: GPU 켬 → 전용 캔버스(stage-gpu)에 띄움, 보이는 그림·색 읽기가 GPU 끔과 같음(허용 기준), 끄면 숨김.
import { test, expect } from '@playwright/test';

const SETUP = `async () => {
  const { createRenderEngine } = await import('/src/core/render/frame.js');
  const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  const off = (w, h) => new OffscreenCanvas(Math.max(1, w | 0), Math.max(1, h | 0));
  const img = mk(120, 90); const ix = img.getContext('2d'); ix.fillStyle = 'rgba(200,80,40,0.7)'; ix.fillRect(0, 0, 120, 90); ix.fillStyle = '#3366cc'; ix.fillRect(20, 20, 60, 40);
  const bmp = await createImageBitmap(img);
  const assets = { getBitmap: () => bmp, getAnimFrames: () => null };
  const W = 320, H = 240;
  const docWith = (n3d) => {
    const d = createDoc({ width: W, height: H, fps: 12, frameCount: 12 }); d.meta.background = { type: 'solid', color: '#223344' };
    for (let i = 0; i < 3; i++) {
      const l = createLayer('image', { assetId: 'a' }); l.transform.x.value = 80 + i * 80; l.transform.y.value = 120; l.transform.scale.value = 1.1;
      if (i < n3d) { l.threeD = true; l.transform.z = { value: i * 40, keys: [] }; l.transform.rotationX = { value: 0, keys: [] }; l.transform.rotationY = { value: 30, keys: [] }; }
      d.layers[l.id] = l; d.order.push(l.id);
    }
    return d;
  };
  const render = (doc, { renderer = 'gpu', glOff = true, direct = false } = {}) => {
    const eng = createRenderEngine({ createCanvas: mk, createGLCanvas: glOff ? off : undefined, assets, renderer });
    const c = mk(W, H), x = c.getContext('2d', { willReadFrequently: true });
    eng.renderFrame(x, doc, 0, { gpuDirect: direct });
    const b = eng.takeDirect();
    let d;
    if (b) { const t = mk(W, H), tx = t.getContext('2d', { willReadFrequently: true }); tx.drawImage(b, 0, 0); d = tx.getImageData(0, 0, W, H).data; }
    else d = x.getImageData(0, 0, W, H).data;
    const again = eng.takeDirect();
    eng.dispose();
    return { d, direct: !!b, again: !!again };
  };
  const diff = (a, b) => { let n = 0, mx = 0; for (let i = 0; i < a.length; i++) { const e = Math.abs(a[i] - b[i]); if (e) n++; if (e > mx) mx = e; } return { n, mx }; };
  return { docWith, render, diff };
}`;

test('엔진: 바로 넘긴 그림 = 예전 방식, 못 쓰는 경우는 예전 그대로', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(async (setup) => {
    const S = await eval(setup)();
    const d = S.docWith(2);
    const old = S.render(d, { direct: false });
    const dir = S.render(d, { direct: true });
    const htmlGl = S.render(d, { direct: true, glOff: false });
    const cpu = S.render(d, { direct: true, renderer: 'cpu' });
    const cpuRef = S.render(d, { renderer: 'cpu' });
    return { dirUsed: dir.direct, again: dir.again, same: S.diff(old.d, dir.d), htmlGl: htmlGl.direct, htmlSame: S.diff(old.d, htmlGl.d), cpu: cpu.direct, cpuSame: S.diff(cpuRef.d, cpu.d), oldUsed: old.direct };
  }, SETUP);
  expect(r.dirUsed).toBe(true);
  expect(r.again).toBe(false);          // 한 번 가져가면 비움
  expect(r.oldUsed).toBe(false);
  expect(r.same).toEqual({ n: 0, mx: 0 });
  expect(r.htmlGl).toBe(false);         // 보통 캔버스면 넘기기 못 함 → 예전대로 ctx 에
  expect(r.htmlSame).toEqual({ n: 0, mx: 0 });
  expect(r.cpu).toBe(false);
  expect(r.cpuSame).toEqual({ n: 0, mx: 0 });
});

test('화면: GPU 켜면 전용 캔버스에 바로 띄우고, 보이는 색은 GPU 끔과 같으며, 끄면 숨김', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?demo=1');
  await page.waitForFunction(() => !!(window.__store && window.__stage));
  await page.evaluate(() => { const S = window.__store; const st = S.get(); const ids = st.order.filter((k) => st.layers[k].type === 'image').slice(0, 4); S.apply({ type: 'set3D', ids, on: true }); ids.forEach((id, i) => S.apply({ type: 'setProp', id, path: 'transform.rotationY', value: 20 + i * 10 })); window.__editorState.set({ playing: false, f: 0, selection: [] }); });
  await page.waitForTimeout(400);
  const pts = await page.evaluate(() => {
    const st = window.__stage; const c = st.sceneCanvas; const out = [];
    for (let i = 0; i < 40; i++) out.push([Math.floor(c.width * (0.3 + 0.4 * ((i * 37) % 40) / 40)), Math.floor(c.height * (0.25 + 0.5 * ((i * 13) % 40) / 40))]);
    return out;
  });
  const read = () => page.evaluate((pts) => pts.map(([x, y]) => Array.from(window.__stage.readPixel(x, y))), pts);
  const cpuPx = await read();
  const vis0 = await page.evaluate(() => getComputedStyle(window.__stage.gpuView).display);
  await page.locator('label', { hasText: 'GPU 가속(시험)' }).locator('input').check();
  await page.waitForTimeout(800);
  const st = await page.evaluate(() => ({ disp: getComputedStyle(window.__stage.gpuView).display, w: window.__stage.gpuView.width, renderer: window.__stage.engine.stats().renderer }));
  const gpuPx = await read();
  await page.locator('label', { hasText: 'GPU 가속(시험)' }).locator('input').uncheck();
  await page.waitForTimeout(600);
  const vis2 = await page.evaluate(() => getComputedStyle(window.__stage.gpuView).display);
  let mx = 0; for (let i = 0; i < pts.length; i++) for (let k = 0; k < 4; k++) mx = Math.max(mx, Math.abs(cpuPx[i][k] - gpuPx[i][k]));
  expect(vis0).toBe('none');
  expect(st.renderer).toBe('gpu');
  expect(st.disp).toBe('block');
  expect(st.w).toBeGreaterThan(10);
  expect(mx).toBeLessThanOrEqual(3);
  expect(vis2).toBe('none');
  expect(errors).toEqual([]);
});
