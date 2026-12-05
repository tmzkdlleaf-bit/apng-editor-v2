// R48 — 3D GPU 미리보기: 3D 레이어 원근을 GPU 셰이더로(평평한 판만 CPU 로 그려 올림).
//   CPU(기준)와 허용 기준(최대 3·평균 0.5·99.5% 가 2 이하, R40 결정: 돌리거나 크기를 바꾼 그림의 가장자리 1픽셀 띠는 최대·99.5% 에서 뺌),
//   실제로 GPU 원근을 썼는지, 섞기 모드·그룹 안은 CPU 로(결과 같음), 3D 레이어 앞뒤 순서.
import { test, expect } from '@playwright/test';

const SETUP = `async () => {
  const { createRenderEngine } = await import('/src/core/render/frame.js');
  const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
  const T = await import('/src/core/anim/three-d.js');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  const img = mk(200, 140), ix = img.getContext('2d');
  for (let y = 0; y < 140; y += 10) for (let x = 0; x < 200; x += 10) { ix.fillStyle = 'hsla(' + (x + y) + ',70%,50%,' + (0.4 + ((x + y) % 60) / 100) + ')'; ix.fillRect(x, y, 10, 10); }
  const assets = { getBitmap: () => img, getAnimFrames: () => null };
  const W = 480, H = 320;
  const newDoc = () => { const d = createDoc({ width: W, height: H, fps: 12, frameCount: 12 }); d.meta.background = { type: 'solid', color: '#204060' }; return d; };
  const put3 = (l, t3) => { l.threeD = true; l.transform.z = { value: t3.z ?? 0, keys: [] }; l.transform.rotationX = { value: t3.rx ?? 0, keys: [] }; l.transform.rotationY = { value: t3.ry ?? 0, keys: [] }; };
  const image = (d, x, y, t3, extra = {}) => { const l = createLayer('image', { assetId: 'x' }); l.transform.x.value = x; l.transform.y.value = y; if (t3) put3(l, t3); Object.assign(l, extra); d.layers[l.id] = l; d.order.push(l.id); return l; };
  const shape = (d, color, w, h, x, y, t3) => { const s = createLayer('shape', {}); s.shape = { kind: 'rect', w, h, fill: color, stroke: null }; s.transform.x.value = x; s.transform.y.value = y; if (t3) put3(s, t3); d.layers[s.id] = s; d.order.push(s.id); return s; };
  const text = (d, x, y, t3) => { const t = createLayer('text', {}); t.text = { ...t.text, content: '원근 글자 3D', size: 48, color: '#ffee88' }; t.transform.x.value = x; t.transform.y.value = y; if (t3) put3(t, t3); d.layers[t.id] = t; d.order.push(t.id); return t; };
  const cam = (d, dx, dy, mode = 'orbit') => {
    const def = T.defaultCamera3DValues(d); const c = T.orbitCamera(def, dx, dy, mode, W);
    d.camera3d = { on: true, space3d: true }; for (const k of T.CAM3D_KEYS) d.camera3d[k] = { value: c[k], keys: [] };
  };
  const render = (doc, renderer, f = 0) => {
    const eng = createRenderEngine({ createCanvas: mk, assets, renderer });
    const c = mk(W, H); const x = c.getContext('2d', { willReadFrequently: true });
    eng.renderFrame(x, doc, f, {});
    const st = eng.stats();
    const d = x.getImageData(0, 0, W, H).data; eng.dispose();
    return { d, st };
  };
  // 비교: 보이는 값(색×알파, 알파). 가장자리 띠 = 바탕만 그린 그림과 다른 픽셀 중 이웃(8방향)에 바탕과 같은 픽셀이 있는 곳.
  const stat = (A, B, base) => {
    const n = A.length / 4;
    const diffBase = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const j = i * 4; diffBase[i] = (A[j] !== base[j] || A[j + 1] !== base[j + 1] || A[j + 2] !== base[j + 2] || A[j + 3] !== base[j + 3]) ? 1 : 0; }
    let mx = 0, inMax = 0, sum = 0, over2 = 0, inCount = 0, inOver2 = 0;
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      let m = Math.abs(A[j + 3] - B[j + 3]);
      for (let k = 0; k < 3; k++) m = Math.max(m, Math.abs(A[j + k] * A[j + 3] - B[j + k] * B[j + 3]) / 255);
      sum += m; if (m > mx) mx = m; if (m > 2) over2++;
      const x = i % W, y = (i / W) | 0;
      let edge = false;
      if (diffBase[i]) for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        if (!diffBase[yy * W + xx]) { edge = true; break; }
      }
      if (!edge) { inCount++; if (m > inMax) inMax = m; if (m > 2) inOver2++; }
    }
    return { max: mx, inMax, mean: sum / n, pctOver2: over2 / n * 100, inPctOver2: inOver2 / inCount * 100 };
  };
  return { newDoc, image, shape, text, cam, render, stat, createLayer, W, H };
}`;

test.describe('R48 3D GPU 미리보기', () => {
  test('여러 3D 장면: GPU ≈ CPU(허용 기준), GPU 원근을 실제로 씀', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const scenes = {
        'Y 회전 이미지': (d) => { S.image(d, 240, 160, { ry: 35 }); },
        'X·Y 회전 + 깊이 + 불투명도': (d) => { const l = S.image(d, 220, 150, { rx: -25, ry: 20, z: 120 }); l.transform.alpha.value = 0.6; },
        '도형·글자 + 카메라 돌기': (d) => { S.shape(d, '#ff8800', 220, 140, 240, 160, { z: 40 }); S.text(d, 240, 170, { ry: -20 }); S.cam(d, 60, 30); },
        '카메라 뒤로 걸침': (d) => { S.image(d, 240, 160, { rx: 75, z: -300 }); },
        '앞뒤 순서 + 2D 사이': (d) => { S.image(d, 200, 150, { z: 150, ry: 10 }); S.shape(d, '#22cc66', 80, 80, 240, 160); S.image(d, 280, 170, { z: -80, ry: -15 }); },
        '화면 카메라(줌) + 3D': (d) => { d.camera.zoom.value = 1.4; d.camera.x.value = 30; S.image(d, 240, 160, { ry: 25 }); },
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
      expect(s.mean, s.name).toBeLessThanOrEqual(0.5);
      expect(s.inMax, s.name).toBeLessThanOrEqual(3);
      expect(s.inPctOver2, s.name).toBeLessThanOrEqual(0.5);
    }
  });

  test('섞기 모드 3D·그룹 안 3D·평평한 3D 는 CPU 경로(결과 같음), 매 프레임 크기가 달라도 텍스처가 늘지 않음', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const d1 = S.newDoc(); const l1 = S.image(d1, 240, 160, { ry: 30 }); l1.blend = 'screen';
      const d2 = S.newDoc(); const g = S.createLayer('group', {}); g.transform.x.value = 240; g.transform.y.value = 160; d2.layers[g.id] = g; d2.order.push(g.id);
      const c = S.createLayer('shape', {}); c.shape = { kind: 'rect', w: 160, h: 100, fill: '#ff0000', stroke: null }; c.transform.x.value = 240; c.transform.y.value = 160;
      c.threeD = true; c.transform.z = { value: 0, keys: [] }; c.transform.rotationX = { value: 0, keys: [] }; c.transform.rotationY = { value: 30, keys: [] };
      c.parentId = g.id; g.childOrder.push(c.id); d2.layers[c.id] = c;
      const d3 = S.newDoc(); S.image(d3, 240, 160, { z: 0 });
      const res = [];
      for (const d of [d1, d2, d3]) {
        const cpu = S.render(d, 'cpu'), gpu = S.render(d, 'gpu');
        let mx = 0; for (let i = 0; i < cpu.d.length; i++) mx = Math.max(mx, Math.abs(cpu.d[i] - gpu.d[i]));
        res.push({ persps: gpu.st.gpuComposite?.frame?.persps ?? 0, mx });
      }
      // 텍스처 수: z 가 프레임마다 달라 F 크기가 바뀌어도 풀이 커지지 않는다
      const { createRenderEngine } = await import('/src/core/render/frame.js');
      const mk = (w, h) => { const cc = document.createElement('canvas'); cc.width = w; cc.height = h; return cc; };
      const d4 = S.newDoc(); const l4 = S.image(d4, 240, 160, { ry: 20 });
      l4.transform.z.keys = [{ f: 0, v: -200, ease: 'linear' }, { f: 11, v: 300, ease: 'linear' }];
      const eng = createRenderEngine({ createCanvas: mk, assets: { getBitmap: () => { const i = mk(200, 140); i.getContext('2d').fillRect(0, 0, 200, 140); return i; }, getAnimFrames: () => null }, renderer: 'gpu' });
      const out = mk(S.W, S.H).getContext('2d');
      const created = [];
      for (let f = 0; f < 12; f++) { eng.renderFrame(out, d4, f, {}); created.push(eng.stats().gpuComposite?.created ?? null); }
      eng.dispose();
      return { res, created };
    }, SETUP);
    expect(r.res[0].persps).toBe(0);           // 섞기 모드 → CPU
    expect(r.res[1].persps).toBe(0);           // 그룹 안 → CPU
    expect(r.res[2].persps).toBe(0);           // 평평한 3D(기본 시점) → 2D 경로
    for (const x of r.res) expect(x.mx).toBeLessThanOrEqual(3);
    console.log('textures created per frame', JSON.stringify(r.created));
    expect(r.created.every((v) => typeof v === 'number')).toBe(true);
    expect(r.created[11] - r.created[3]).toBeLessThanOrEqual(2);
  });
});
