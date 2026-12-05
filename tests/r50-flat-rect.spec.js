// R50 — 3D 판 줄이기: 원근 판(F)을 그림이 차지하는 범위로만. 예전(fullFlat)과 픽셀 단위로 같은지(CPU·GPU 각각),
//   판이 실제로 작아졌는지(빌린 캔버스 넓이), 범위를 모르는 경우(글자·효과·채널·외곽선)는 예전 그대로.
import { test, expect } from '@playwright/test';

const SETUP = `async () => {
  const { createRenderEngine } = await import('/src/core/render/frame.js');
  const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
  const T = await import('/src/core/anim/three-d.js');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  const img = mk(160, 110), ix = img.getContext('2d');
  for (let y = 0; y < 110; y += 10) for (let x = 0; x < 160; x += 10) { ix.fillStyle = 'hsla(' + (x * 2 + y) + ',70%,50%,' + (0.3 + ((x + y) % 70) / 100) + ')'; ix.fillRect(x, y, 10, 10); }
  const frames = [mk(80, 60), mk(100, 70)]; frames.forEach((c, i) => { const x = c.getContext('2d'); x.fillStyle = i ? '#3a8' : '#e63'; x.fillRect(0, 0, c.width, c.height); });
  const assets = { getBitmap: () => img, getAnimFrames: () => ({ frames, delays: [100, 100] }) };
  const W = 480, H = 320;
  const newDoc = () => { const d = createDoc({ width: W, height: H, fps: 12, frameCount: 12 }); d.meta.background = { type: 'solid', color: '#203040' }; return d; };
  const put3 = (l, t3) => { l.threeD = true; l.transform.z = { value: t3.z ?? 0, keys: [] }; l.transform.rotationX = { value: t3.rx ?? 0, keys: [] }; l.transform.rotationY = { value: t3.ry ?? 0, keys: [] }; };
  const add = (d, type, x, y, t3, extra = {}) => {
    const l = createLayer(type, type === 'image' || type === 'anim' ? { assetId: 'a' } : {});
    if (type === 'shape') l.shape = { kind: 'rect', w: 120, h: 80, fill: '#ffaa33', stroke: { color: '#ffffff', width: 6 } };
    if (type === 'text') l.text = { ...l.text, content: '판 글자', size: 40, color: '#ffee88' };
    l.transform.x.value = x; l.transform.y.value = y; put3(l, t3);
    for (const [k, v] of Object.entries(extra)) { if (k.startsWith('tr.')) l.transform[k.slice(3)].value = v; else l[k] = v; }
    d.layers[l.id] = l; d.order.push(l.id); return l;
  };
  const cam = (d, dx, dy) => { const def = T.defaultCamera3DValues(d); const c = T.orbitCamera(def, dx, dy, 'orbit', W); d.camera3d = { on: true, space3d: true }; for (const k of T.CAM3D_KEYS) d.camera3d[k] = { value: c[k], keys: [] }; };
  const render = (doc, renderer, fullFlat, f = 0) => {
    const eng = createRenderEngine({ createCanvas: mk, assets, renderer, fullFlat });
    const c = mk(W, H); const x = c.getContext('2d', { willReadFrequently: true });
    eng.renderFrame(x, doc, f, {});
    const st = eng.stats();
    const d = x.getImageData(0, 0, W, H).data; eng.dispose();
    return { d, st };
  };
  const diff = (a, b) => { let n = 0, mx = 0; for (let i = 0; i < a.length; i++) { const e = Math.abs(a[i] - b[i]); if (e) n++; if (e > mx) mx = e; } return { n, mx }; };
  return { newDoc, add, cam, render, diff };
}`;

const SCENES = {
  '그림 Y 회전': (S, d) => { S.add(d, 'image', 240, 160, { ry: 35 }); },
  '그림 X·Y 회전 + 크기·회전·기울기·앵커': (S, d) => { const l = S.add(d, 'image', 200, 150, { rx: -25, ry: 20, z: 80 }, { 'tr.scale': 1.3, 'tr.rotation': 17 }); l.anchor = { x: 0.2, y: 0.7 }; l.transform.skewX = { value: 12, keys: [] }; },
  '도형(테두리) + 카메라': (S, d) => { S.add(d, 'shape', 260, 170, { ry: -30, z: 40 }); S.cam(d, 50, 25); },
  '움직이는 그림(프레임 크기 다름)': (S, d) => { S.add(d, 'anim', 240, 160, { ry: 25 }); },
  '반쯤 화면 밖·카메라 뒤 걸침': (S, d) => { S.add(d, 'image', 30, 20, { rx: 70, z: -250 }); S.add(d, 'image', 470, 300, { ry: 60 }); },
  '여러 장 + 깊이 순서': (S, d) => { for (let i = 0; i < 4; i++) S.add(d, 'image', 100 + i * 90, 160, { z: (i - 2) * 60, ry: -20 + i * 12 }); },
  '글자(범위 모름 → 예전)': (S, d) => { S.add(d, 'text', 240, 160, { ry: 30 }); },
  '외곽선(범위 모름 → 예전)': (S, d) => { S.add(d, 'image', 240, 160, { ry: 30 }, { outline: { width: 4, color: '#ffffff' } }); },
};

test.describe('R50 3D 판 줄이기', () => {
  test('예전(판 전체)과 픽셀 단위로 같음 — CPU·GPU, 판 넓이는 줄어듦', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/');
    const r = await page.evaluate(async ({ setup, scenes }) => {
      const S = await eval(setup)();
      const out = [];
      for (const [name, src] of Object.entries(scenes)) {
        const build = eval(src);
        const d = S.newDoc(); build(S, d);
        const row = { name };
        for (const renderer of ['cpu', 'gpu']) {
          const a = S.render(d, renderer, true), b = S.render(d, renderer, false);
          row[renderer] = S.diff(a.d, b.d);
          row[renderer + 'Px'] = [a.st.borrowPx, b.st.borrowPx];
        }
        out.push(row);
      }
      return out;
    }, { setup: SETUP, scenes: Object.fromEntries(Object.entries(SCENES).map(([k, v]) => [k, v.toString()])) });
    console.log(JSON.stringify(r, null, 1));
    // 판 원점이 바뀌면 캔버스가 돌린 그림을 그릴 때 좌표 자릿수가 달라져 가장자리 몇 픽셀이 1 다를 수 있다(캔버스 내부 반올림).
    //   기준: 최대 1, 다른 픽셀 0.01% 이하. 범위를 모르는 경우(글자·외곽선)는 판이 같아 완전히 같아야 한다.
    const limit = Math.ceil(480 * 320 * 4 * 0.0001);
    for (const row of r) {
      for (const k of ['cpu', 'gpu']) {
        expect(row[k].mx, row.name + ' ' + k).toBeLessThanOrEqual(1);
        expect(row[k].n, row.name + ' ' + k).toBeLessThanOrEqual(limit);
      }
      if (row.name.includes('예전')) { expect(row.cpu.n).toBe(0); expect(row.cpuPx[0]).toBe(row.cpuPx[1]); }
      else expect(row.cpuPx[1], row.name + ' 판 넓이').toBeLessThan(row.cpuPx[0]);
    }
  });
});
