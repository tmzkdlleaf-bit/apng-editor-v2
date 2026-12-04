// R42 — 효과 카메라 후처리(입자감·빛 번짐·얹기)를 GPU 에서: CPU(기준)와 허용 기준 안, 실제로 GPU 경로를 썼는지.
//   실사 그림체 비·반짝임(빛 번짐·입자감 기본값, 둘 다 끔, 하나씩), 불투명도 0.6, 위치 이동, 그 위에 이미지 한 장.
import { test, expect } from '@playwright/test';

const STAT = `(A, B) => {
  let mx = 0, sum = 0, over2 = 0;
  const n = A.length / 4;
  for (let i = 0; i < A.length; i += 4) {
    let m = Math.abs(A[i + 3] - B[i + 3]);
    for (let k = 0; k < 3; k++) m = Math.max(m, Math.abs(A[i + k] * A[i + 3] - B[i + k] * B[i + 3]) / 255);
    sum += m; if (m > 2) over2++; if (m > mx) mx = m;
  }
  return { max: mx, mean: sum / n, pctOver2: over2 / n * 100 };
}`;

test.describe('R42 GPU 카메라 후처리', () => {
  test('비·반짝임(실사): GPU ≈ CPU, GPU 후처리를 씀', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/');
    const r = await page.evaluate(async (statSrc) => {
      const stat = eval(statSrc);
      const { createRenderEngine } = await import('/src/core/render/frame.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const { effects } = await import('/src/effects/registry.js');
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
      const W = 640, H = 360;
      const bg = mk(W, H), bx = bg.getContext('2d');
      const gr = bx.createLinearGradient(0, 0, W, H); gr.addColorStop(0, '#1b2a44'); gr.addColorStop(1, '#5a3d2b'); bx.fillStyle = gr; bx.fillRect(0, 0, W, H);
      const pic = mk(80, 60); pic.getContext('2d').fillStyle = '#e05050'; pic.getContext('2d').fillRect(0, 0, 80, 60);
      const assets = { getBitmap: (id) => (id === 'bg' ? bg : pic), getAnimFrames: () => null };
      const out = [];
      const cases = [
        ['rain', {}], ['rain', { bloom: 0 }], ['rain', { grain: 0 }], ['rain', { grain: 0.6, bloom: 1 }],
        ['sparkle', {}], ['sparkle', { grain: 0.5 }], ['sparkle', {}, { opacity: 0.6 }], ['sparkle', {}, { x: 20, y: -10 }],
      ];
      for (const [id, extra, lay = {}] of cases) {
        const doc = createDoc({ width: W, height: H, fps: 12, frameCount: 24 });
        const add = (l) => { doc.layers[l.id] = l; doc.order.push(l.id); return l; };
        const b = add(createLayer('image', { assetId: 'bg' })); b.transform.x.value = W / 2; b.transform.y.value = H / 2;
        const fx = createLayer('effect', { effectId: id }); fx.params = {}; for (const d of effects.get(id).params) fx.params[d.key] = d.default; Object.assign(fx.params, extra);
        if (lay.opacity != null) fx.opacity = lay.opacity;
        if (lay.x != null) { fx.transform.x.value += lay.x; fx.transform.y.value += lay.y; }
        add(fx);
        const p2 = add(createLayer('image', { assetId: 'pic' })); p2.transform.x.value = 500; p2.transform.y.value = 80;
        for (const f of [3, 17]) {
          const draw = (renderer) => { const eng = createRenderEngine({ createCanvas: mk, effects, assets, renderer }); const c = mk(W, H), x = c.getContext('2d', { willReadFrequently: true }); eng.renderFrame(x, doc, f); const st = eng.stats(); const px = x.getImageData(0, 0, W, H).data; eng.dispose(); return { px, st }; };
          const c = draw('cpu'), g = draw('gpu');
          out.push({ name: `${id} ${JSON.stringify(extra)} ${JSON.stringify(lay)} f${f}`, ...stat(c.px, g.px), frame: g.st.gpuComposite?.frame });
        }
      }
      return out;
    }, STAT);
    console.log(r.map((s) => `${s.name}: 최대 ${s.max.toFixed(1)} 평균 ${s.mean.toFixed(4)} >2 ${s.pctOver2.toFixed(3)}% ${JSON.stringify(s.frame)}`).join('\n'));
    for (const s of r) {
      expect(s.mean).toBeLessThanOrEqual(0.5);
      expect(s.pctOver2).toBeLessThanOrEqual(0.5);
      expect(s.max).toBeLessThanOrEqual(3);
      expect(s.frame.posts).toBe(1);
      expect(s.frame.presents).toBe(1);
    }
  });

  test('카메라 후처리를 쓰는 실사 효과 12가지 전부: GPU ≈ CPU', async ({ page }) => {
    test.setTimeout(180000);
    await page.goto('/');
    const r = await page.evaluate(async (statSrc) => {
      const stat = eval(statSrc);
      const { createRenderEngine } = await import('/src/core/render/frame.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const { effects } = await import('/src/effects/registry.js');
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
      const W = 480, H = 270;
      const bg = mk(W, H), bx = bg.getContext('2d'); bx.fillStyle = '#203040'; bx.fillRect(0, 0, W, H); bx.fillStyle = '#806040'; bx.fillRect(0, H * 0.6, W, H * 0.4);
      const assets = { getBitmap: () => bg, getAnimFrames: () => null };
      const ids = ['rain', 'sparkle', 'snow', 'fireflies', 'sparks', 'flame', 'fireworks', 'critical-burst', 'lightning', 'shockwave', 'smoke', 'spirit-flame'];
      const out = [];
      for (const id of ids) {
        const def = effects.get(id);
        const doc = createDoc({ width: W, height: H, fps: 12, frameCount: 24 });
        const add = (l) => { doc.layers[l.id] = l; doc.order.push(l.id); return l; };
        const b = add(createLayer('image', { assetId: 'bg' })); b.transform.x.value = W / 2; b.transform.y.value = H / 2;
        const fx = createLayer('effect', { effectId: id }); fx.params = {}; for (const d of def.params) fx.params[d.key] = d.default;
        fx.params.look = 'real'; fx.params.bloom = 0.6; fx.params.grain = 0.3;
        add(fx);
        const draw = (renderer) => { const eng = createRenderEngine({ createCanvas: mk, effects, assets, renderer }); const c = mk(W, H), x = c.getContext('2d', { willReadFrequently: true }); eng.renderFrame(x, doc, 10); const st = eng.stats(); const px = x.getImageData(0, 0, W, H).data; eng.dispose(); return { px, st }; };
        const c = draw('cpu'), g = draw('gpu');
        out.push({ id, ...stat(c.px, g.px), posts: g.st.gpuComposite?.frame?.posts ?? 0 });
      }
      return out;
    }, STAT);
    console.log(r.map((s) => `${s.id}: 최대 ${s.max.toFixed(1)} 평균 ${s.mean.toFixed(4)} >2 ${s.pctOver2.toFixed(3)}% GPU후처리 ${s.posts}`).join('\n'));
    for (const s of r) {
      expect(s.mean).toBeLessThanOrEqual(0.5);
      expect(s.pctOver2).toBeLessThanOrEqual(0.5);
      expect(s.max).toBeLessThanOrEqual(3);
    }
    expect(r.filter((s) => s.posts === 1).length).toBeGreaterThanOrEqual(10);   // 한 번형 효과는 이 프레임에 아무것도 안 그릴 수 있다
  });

  test('밝은 배경용·가리기·섞기 모드가 있으면 CPU 로 얹는다(GPU 후처리 안 씀)', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { createRenderEngine } = await import('/src/core/render/frame.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const { effects } = await import('/src/effects/registry.js');
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
      const out = [];
      for (const tweak of [(l) => { l.params.lightBg = 'outline'; }, (l) => { l.blend = 'screen'; }, (l) => { l.params.look = 'cel'; }]) {
        const doc = createDoc({ width: 320, height: 180, fps: 12, frameCount: 24 });
        const fx = createLayer('effect', { effectId: 'sparkle' }); fx.params = {}; for (const d of effects.get('sparkle').params) fx.params[d.key] = d.default;
        tweak(fx); doc.layers[fx.id] = fx; doc.order.push(fx.id);
        const eng = createRenderEngine({ createCanvas: mk, effects, assets: { getBitmap: () => null, getAnimFrames: () => null }, renderer: 'gpu' });
        const c = mk(320, 180); eng.renderFrame(c.getContext('2d'), doc, 5);
        out.push(eng.stats().gpuComposite?.frame?.posts ?? 0); eng.dispose();
      }
      return out;
    });
    expect(r).toEqual([0, 0, 0]);
  });
});
