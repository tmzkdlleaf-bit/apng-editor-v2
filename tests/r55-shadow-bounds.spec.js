// R55 — 그림자 판(드리우는 레이어의 알파 맵)을 그림이 차지하는 자리만 지우고·읽기.
//   결과는 판 전체를 읽던 예전(fullShadowMaps)과 픽셀까지 같아야 한다(CPU·GPU 각각). 여러 종류(그림·도형·외곽선 도형·
//   기울기·회전·크기·앵커·글자=모름→판 전체·화면 밖으로 일부 나감·화면 밖 전체)와 평행광·점광·스포트.
import { test, expect } from '@playwright/test';

const SETUP = `async () => {
  const { createRenderEngine } = await import('/src/core/render/frame.js');
  const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
  const LG = await import('/src/core/anim/lights.js');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  const img = mk(160, 110), ix = img.getContext('2d', { willReadFrequently: true });
  ix.fillStyle = 'rgba(30,140,200,0.8)'; ix.beginPath(); ix.arc(80, 55, 50, 0, 7); ix.fill(); ix.fillStyle = '#e04040'; ix.fillRect(0, 0, 30, 110);
  const bmp = await createImageBitmap(img);
  const assets = { getBitmap: () => bmp, getAnimFrames: () => null };
  const W = 480, H = 320;
  const put3 = (l, t3) => { l.threeD = true; l.transform.z = { value: t3.z ?? 0, keys: [] }; l.transform.rotationX = { value: t3.rx ?? 0, keys: [] }; l.transform.rotationY = { value: t3.ry ?? 0, keys: [] }; };
  const add = (d, l) => { d.layers[l.id] = l; d.order.push(l.id); return l; };
  const light = (d, kind, o = {}) => { const def = LG.lightDefaults(d, kind); const L = { id: 'L' + (d.lights3d.length + 1), name: '', kind, color: '#ffffff', on: true, cast: !!o.cast }; for (const k of LG.LIGHT_PROPS) L[k] = { value: o[k] ?? def[k], keys: [] }; d.lights3d.push(L); };
  const build = (kind) => {
    const d = createDoc({ width: W, height: H, fps: 12, frameCount: 12 }); d.meta.background = { type: 'solid', color: '#203040' };
    const floor = createLayer('shape', {}); floor.shape = { kind: 'rect', w: 520, h: 360, fill: '#eeeeee', stroke: null }; floor.transform.x.value = 240; floor.transform.y.value = 160; put3(floor, { z: 160 }); floor.material = { lit: true, cast: false, accept: true }; add(d, floor);
    const cast = { lit: true, cast: true, accept: true };
    const a = createLayer('image', { assetId: 'x' }); a.transform.x.value = 150; a.transform.y.value = 130; a.transform.rotation.value = 25; a.transform.scale.value = 0.9; a.anchor = { x: 0.2, y: 0.7 }; put3(a, { ry: 20 }); a.material = cast; add(d, a);
    const b = createLayer('shape', {}); b.shape = { kind: 'ellipse', w: 90, h: 70, fill: '#40c060', stroke: { color: '#ffffff', width: 9 } }; b.transform.x.value = 340; b.transform.y.value = 110; b.transform.skewX = { value: 20, keys: [] }; put3(b, { z: -40, rx: 15 }); b.material = cast; add(d, b);
    const t = createLayer('text', {}); t.text = { ...(t.text ?? {}), content: '그림자' }; t.transform.x.value = 260; t.transform.y.value = 250; put3(t, { z: -20 }); t.material = cast; add(d, t);
    const e = createLayer('image', { assetId: 'x' }); e.transform.x.value = 470; e.transform.y.value = 20; e.transform.scale.value = 1.3; put3(e, { z: -10 }); e.material = cast; add(d, e);    // 일부 화면 밖
    const g = createLayer('image', { assetId: 'x' }); g.transform.x.value = 2400; g.transform.y.value = -900; put3(g, {}); g.material = cast; add(d, g);    // 완전히 밖
    light(d, kind, { cast: true, intensity: 110 }); light(d, 'ambient', { intensity: 20 });
    return d;
  };
  const render = (doc, renderer, fullFlat) => {
    const eng = createRenderEngine({ createCanvas: mk, assets, renderer, fullShadowMaps: fullFlat });
    const c = mk(W, H), x = c.getContext('2d', { willReadFrequently: true });
    eng.renderFrame(x, doc, 0, {});
    const d = x.getImageData(0, 0, W, H).data; d.readPx = eng.stats().shadowReadPx; eng.dispose(); return d;
  };
  const same = (a, b) => { let k = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) k++; return k; };
  return { build, render, same };
}`;

test('그림자 판 자리만 읽어도 판 전체와 같은 픽셀(CPU·GPU, 빛 세 종류)', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/');
  const r = await page.evaluate(async (setup) => {
    const S = await eval(setup)();
    const out = [];
    for (const kind of ['parallel', 'point', 'spot']) for (const renderer of ['cpu', 'gpu']) {
      const d = S.build(kind);
      const full = S.render(d, renderer, true), cut = S.render(d, renderer, false);
      // 그림자가 실제로 있나: 드리우기를 끈 그림과 달라야 한다
      const d2 = S.build(kind); for (const id of d2.order) if (d2.layers[id].material) d2.layers[id].material = { ...d2.layers[id].material, cast: false };
      out.push({ kind, renderer, diff: S.same(full, cut), fullPx: full.readPx, cutPx: cut.readPx, shadowPx: S.same(full, S.render(d2, renderer, true)) });
    }
    return out;
  }, SETUP);
  console.log(JSON.stringify(r));
  for (const x of r) {
    expect(x.diff, `${x.kind} ${x.renderer}`).toBe(0);
    expect(x.cutPx, '줄인 쪽이 덜 읽음').toBeLessThan(x.fullPx * 0.5);   // 글자 1장은 판 전체, 화면 밖 1장은 0
    expect(x.shadowPx, `${x.kind} ${x.renderer} 그림자 있음`).toBeGreaterThan(500);
  }
});
