// R54 — 3D 조명·그림자를 GPU 원근 셰이더에서: CPU(기준)와 허용 기준(최대 3·평균 0.5·99.5% 가 2 이하,
//   R40 결정: 돌리거나 크기를 바꾼 그림의 가장자리 1픽셀 띠는 최대·99.5% 에서 뺌). 조명 레이어가 실제로 GPU 원근을 탐,
//   조명·그림자 판이 8개를 넘으면 CPU(결과 같음), GPU 에서도 반복 = 같은 픽셀, 루프 frame 0 = frame N.
import { test, expect } from '@playwright/test';

const SETUP = `async () => {
  const { createRenderEngine } = await import('/src/core/render/frame.js');
  const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
  const LG = await import('/src/core/anim/lights.js');
  const T = await import('/src/core/anim/three-d.js');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  const img = mk(200, 140), ix = img.getContext('2d', { willReadFrequently: true });
  for (let y = 0; y < 140; y += 10) for (let x = 0; x < 200; x += 10) { ix.fillStyle = 'hsla(' + (x + y) + ',70%,55%,' + (0.5 + ((x + y) % 50) / 100) + ')'; ix.fillRect(x, y, 10, 10); }
  const bmp = await createImageBitmap(img);
  const assets = { getBitmap: () => bmp, getAnimFrames: () => null };
  const W = 480, H = 320;
  const newDoc = () => { const d = createDoc({ width: W, height: H, fps: 12, frameCount: 12 }); d.meta.background = { type: 'solid', color: '#304050' }; return d; };
  const put3 = (l, t3) => { l.threeD = true; l.transform.z = { value: t3.z ?? 0, keys: [] }; l.transform.rotationX = { value: t3.rx ?? 0, keys: [] }; l.transform.rotationY = { value: t3.ry ?? 0, keys: [] }; };
  const image = (d, x, y, t3, mat) => { const l = createLayer('image', { assetId: 'x' }); l.transform.x.value = x; l.transform.y.value = y; put3(l, t3); if (mat) l.material = { lit: true, cast: false, accept: true, ...mat }; d.layers[l.id] = l; d.order.push(l.id); return l; };
  const rect = (d, color, w, h, x, y, t3, mat) => {
    const s = createLayer('shape', {}); s.shape = { kind: 'rect', w, h, fill: color, stroke: null };
    s.transform.x.value = x; s.transform.y.value = y; put3(s, t3);
    if (mat) s.material = { lit: true, cast: false, accept: true, ...mat };
    d.layers[s.id] = s; d.order.push(s.id); return s;
  };
  const light = (d, kind, o = {}) => {
    const def = LG.lightDefaults(d, kind);
    const L = { id: 'L' + (d.lights3d.length + 1), name: '', kind, color: o.color ?? '#ffffff', on: true, cast: !!o.cast };
    for (const k of LG.LIGHT_PROPS) L[k] = { value: o[k] ?? def[k], keys: [] };
    d.lights3d.push(L); return L;
  };
  const cam = (d, dx, dy) => { const def = T.defaultCamera3DValues(d); const c = T.orbitCamera(def, dx, dy, 'orbit', W); d.camera3d = { on: true, space3d: true }; for (const k of T.CAM3D_KEYS) d.camera3d[k] = { value: c[k], keys: [] }; };
  const render = (doc, renderer, f = 0) => {
    const eng = createRenderEngine({ createCanvas: mk, assets, renderer });
    const c = mk(W, H); const x = c.getContext('2d', { willReadFrequently: true });
    eng.renderFrame(x, doc, f, {});
    const st = eng.stats();
    const d = x.getImageData(0, 0, W, H).data; eng.dispose();
    return { d, st };
  };
  const stat = (A, B, base) => {
    const n = A.length / 4;
    const diffBase = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const j = i * 4; diffBase[i] = (A[j] !== base[j] || A[j + 1] !== base[j + 1] || A[j + 2] !== base[j + 2] || A[j + 3] !== base[j + 3]) ? 1 : 0; }
    let mx = 0, inMax = 0, sum = 0, inCount = 0, inOver2 = 0;
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      let m = Math.abs(A[j + 3] - B[j + 3]);
      for (let k = 0; k < 3; k++) m = Math.max(m, Math.abs(A[j + k] * A[j + 3] - B[j + k] * B[j + 3]) / 255);
      sum += m; if (m > mx) mx = m;
      const x = i % W, y = (i / W) | 0;
      let edge = false;
      if (diffBase[i]) for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        if (!diffBase[yy * W + xx]) { edge = true; break; }
      }
      if (!edge) { inCount++; if (m > inMax) inMax = m; if (m > 2) inOver2++; }
    }
    return { max: mx, inMax, mean: sum / n, inPctOver2: inOver2 / inCount * 100 };
  };
  const same = (a, b) => { let k = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) k++; return k; };
  return { newDoc, image, rect, light, cam, render, stat, same };
}`;

test.describe('R54 조명 GPU', () => {
  test('조명 장면들: GPU ≈ CPU(허용 기준), 조명 레이어가 GPU 원근을 탐', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const scenes = {
        '주변광만(점마다 같은 밝기)': (d) => { S.image(d, 240, 160, { ry: 30 }); S.light(d, 'ambient', { intensity: 60 }); },
        '평행광 + 주변광': (d) => { S.image(d, 240, 160, { rx: -20, ry: 35 }); S.light(d, 'parallel'); S.light(d, 'ambient', { intensity: 20 }); },
        '점광(색) + 판 둘': (d) => { S.rect(d, '#d0b090', 300, 200, 240, 160, { z: 120 }); S.image(d, 220, 150, { ry: -25 }); S.light(d, 'point', { color: '#ffcc88' }); },
        '스포트(가장자리 부드럽게)': (d) => { S.rect(d, '#ffffff', 480, 320, 240, 160, { z: 100 }); S.light(d, 'spot', { cone: 50, feather: 60 }); },
        '그림자(점광·스포트)': (d) => {
          S.rect(d, '#eeeeee', 480, 320, 240, 160, { z: 200 });
          S.image(d, 220, 150, { ry: 20, z: 0 }, { cast: true });
          S.rect(d, '#c04040', 80, 80, 330, 110, { z: -60, rx: 15 }, { cast: true });
          S.light(d, 'point', { cast: true, intensity: 90 }); S.light(d, 'spot', { cast: true, color: '#88aaff' }); S.light(d, 'ambient', { intensity: 15 });
        },
        '평행광 그림자 + 카메라 돌기': (d) => {
          S.rect(d, '#dddddd', 420, 280, 240, 160, { z: 150 }); S.image(d, 240, 160, { ry: 15 }, { cast: true });
          S.light(d, 'parallel', { cast: true }); S.light(d, 'ambient', { intensity: 25 }); S.cam(d, 40, 20);
        },
      };
      const out = [];
      for (const [name, build] of Object.entries(scenes)) {
        const d = S.newDoc(); build(d);
        const base = S.newDoc();
        const c = S.render(d, 'cpu'), g = S.render(d, 'gpu'), b = S.render(base, 'cpu');
        out.push({ name, renderer: g.st.renderer, persps: g.st.gpuComposite?.frame?.persps ?? 0, ...S.stat(c.d, g.d, b.d) });
      }
      return out;
    }, SETUP);
    console.log(JSON.stringify(r, null, 1));
    for (const s of r) {
      expect(s.renderer, s.name).toBe('gpu');
      expect(s.persps, s.name).toBeGreaterThan(0);
      expect(s.inMax, s.name).toBeLessThanOrEqual(3);
      expect(s.mean, s.name).toBeLessThanOrEqual(0.5);
      expect(s.inPctOver2, s.name).toBeLessThanOrEqual(0.5);
    }
  });

  test('조명 9개면 CPU 로(결과 = CPU), GPU 반복 같은 픽셀, GPU 루프 frame 0 = frame N', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const many = S.newDoc(); S.image(many, 240, 160, { ry: 30 });
      for (let i = 0; i < 9; i++) S.light(many, 'point', { intensity: 15, px: 40 + i * 50 });
      const mc = S.render(many, 'cpu'), mg = S.render(many, 'gpu');
      const d = S.newDoc(); S.rect(d, '#eeeeee', 480, 320, 240, 160, { z: 150 }); S.image(d, 240, 160, { ry: 20 }, { cast: true });
      const L = S.light(d, 'spot', { cast: true }); L.intensity.keys = [{ f: 0, v: 40, ease: 'linear' }, { f: 6, v: 140, ease: 'linear' }, { f: 12, v: 40, ease: 'linear' }];
      S.light(d, 'ambient', { intensity: 20 });
      const nd = S.newDoc(); S.rect(nd, '#eeeeee', 480, 320, 240, 160, { z: 150 }); S.image(nd, 240, 160, { ry: 20 }, { cast: false });
      const nl = S.light(nd, 'spot', { cast: true }); nl.intensity.keys = L.intensity.keys; S.light(nd, 'ambient', { intensity: 20 });
      const shadowPx = S.same(S.render(d, 'gpu', 3).d, S.render(nd, 'gpu', 3).d);
      const a = S.render(d, 'gpu', 3), b = S.render(d, 'gpu', 3), g0 = S.render(d, 'gpu', 0), g12 = S.render(d, 'gpu', 12);
      return { manyPersps: mg.st.gpuComposite?.frame?.persps ?? 0, manySame: S.same(mc.d, mg.d), rep: S.same(a.d, b.d), shadowPx, loop: S.same(g0.d, g12.d), persps: a.st.gpuComposite?.frame?.persps ?? 0 };
    }, SETUP);
    expect(r.manyPersps).toBe(0);
    expect(r.manySame).toBe(0);
    expect(r.persps).toBeGreaterThan(0);
    expect(r.shadowPx).toBeGreaterThan(2000);   // GPU 에서도 그림자가 실제로 생김
    expect(r.rep).toBe(0);
    expect(r.loop).toBe(0);
  });
});
