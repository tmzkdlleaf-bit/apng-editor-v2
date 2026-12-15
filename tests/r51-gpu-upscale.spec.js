// R51 — GPU 2D 확대 맞추기: 축과 나란히 키운 그림(1/16 단계 보간)의 읽을 자리를 보간 변수가 아니라 픽셀 위치에서 바로 계산.
//   1/16 칸 경계에 딱 걸리는 배율(×1.25·×1.5·×2 등)에서도 CPU 와 같아야 한다(노트북 GPU 에서 보간 변수가 치우쳐 어긋났음).
//   이 서버 GPU(소프트웨어)에서도 R50 은 ×2 에서 최대 13 어긋났다(경계에서 가중치가 넘어감) — R51 에서 0.
import { test, expect } from '@playwright/test';

test('축과 나란한 확대(경계 배율 포함) — GPU ≈ CPU', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/');
  const r = await page.evaluate(async () => {
    const { createRenderEngine } = await import('/src/core/render/frame.js');
    const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
    const N = 96, src = mk(N, N), sx = src.getContext('2d');
    let seed = 99; const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
    for (let y = 0; y < N; y += 4) for (let x = 0; x < N; x += 4) { sx.fillStyle = `rgba(${rnd() * 255 | 0},${rnd() * 255 | 0},${rnd() * 255 | 0},${(0.3 + rnd() * 0.7).toFixed(2)})`; sx.fillRect(x, y, 4, 4); }
    const out = [];
    for (const [sc, rot] of [[1.25, 0], [1.5, 0], [2, 0], [2, 90], [1.3713, 0]]) {
      const doc = createDoc({ width: 320, height: 320, fps: 12, frameCount: 12 });
      doc.meta.background = { type: 'solid', color: '#334455' };
      const l = createLayer('image', { assetId: 'a' }); l.transform.x.value = 160; l.transform.y.value = 160; l.transform.scale.value = sc; l.transform.rotation.value = rot;
      doc.layers[l.id] = l; doc.order.push(l.id);
      const pic = (renderer) => { const eng = createRenderEngine({ createCanvas: mk, assets: { getBitmap: () => src, getAnimFrames: () => null }, renderer }); const c = mk(320, 320), x = c.getContext('2d', { willReadFrequently: true }); eng.renderFrame(x, doc, 0, {}); const d = x.getImageData(0, 0, 320, 320).data; const st = eng.stats(); eng.dispose(); return { d, st }; };
      const A = pic('cpu'), B = pic('gpu');
      let mx = 0, sum = 0, n2 = 0;
      for (let i = 0; i < A.d.length; i++) { const e = Math.abs(A.d[i] - B.d[i]); mx = Math.max(mx, e); sum += e; if (e > 2) n2++; }
      out.push({ sc, rot, renderer: B.st.renderer, mx, mean: sum / A.d.length, pct2: n2 / A.d.length * 100 });
    }
    return out;
  });
  console.log(JSON.stringify(r));
  for (const x of r) {
    expect(x.renderer).toBe('gpu');
    // 90° 돌림은 CPU 캔버스가 다른 길로 그려 값 1~2 차이가 고르게 남는다(R50 에서도 평균 0.16, 최대 12였음) — 허용 기준 안.
    expect(x.mean, `×${x.sc} ${x.rot}°`).toBeLessThanOrEqual(x.rot ? 0.2 : 0.05);
    expect(x.mx, `×${x.sc} ${x.rot}°`).toBeLessThanOrEqual(3);
    expect(x.pct2, `×${x.sc} ${x.rot}°`).toBeLessThanOrEqual(0.5);
  }
});
