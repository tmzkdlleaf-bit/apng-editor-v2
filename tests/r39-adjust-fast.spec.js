// R39 — 보정 계산 빠르게: 예전 계산(tests/helpers/adjust-ref-r38.js)과 결과 바이트가 완전히 같다.
//   색 큐브(간격 3)·사진 같은 그라디언트·투명 섞임, 여러 설정, 설정을 번갈아 바꿔도(기억표 섞임 없음).
import { test, expect } from '@playwright/test';

test('보정 결과가 예전과 바이트까지 같다', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/');
  const r = await page.evaluate(async () => {
    const N = await import('/src/core/render/adjust.js');
    const R = await import('/tests/helpers/adjust-ref-r38.js');
    const cube = (step) => { const vals = []; for (let v = 0; v < 256; v += step) vals.push(v); if (vals.at(-1) !== 255) vals.push(255);
      const d = new Uint8ClampedArray(vals.length ** 3 * 4); let i = 0;
      for (const r of vals) for (const g of vals) for (const b of vals) { d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = (r + g + b) % 7 === 0 ? 0 : (r % 3 ? 255 : 128); } return d; };
    const W = 640, H = 360, img = new Uint8ClampedArray(W * H * 4); let s = 3; const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) % 9);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; img[i] = (x / 3 + rnd()) & 255; img[i + 1] = (y / 2 + rnd()) & 255; img[i + 2] = ((x + y) / 4) & 255; img[i + 3] = x < 20 ? 0 : 255; }
    const sets = [
      { brightness: 105, contrast: 110, saturation: 115, hue: 0 }, { brightness: 80 }, { contrast: 250 }, { brightness: 0 }, { contrast: 0 },
      { saturation: 0 }, { saturation: 200 }, { hue: 180 }, { hue: -37 }, { hue: 359 },
      { brightness: 140, contrast: 60, saturation: 50, hue: 90 },
      { hsl: { hueShift: 33, saturation: 40, lightness: -20 } }, { hsl: { hueShift: -180, saturation: -100, lightness: 100 } },
      { levels: { inBlack: 20, inWhite: 230, gamma: 1.4 }, hsl: { hueShift: 10 }, curves: { rgb: [[0, 10], [128, 140], [255, 250]] }, brightness: 110, saturation: 130, hue: 12 },
    ];
    const base = cube(3);
    const out = [];
    // 두 바퀴: 두 번째 바퀴는 기억표가 앞 설정 값을 들고 있는 상태에서 다시 돈다(섞이면 다름이 생김)
    for (let round = 0; round < 2; round++) {
      for (const a of sets) {
        for (const src of [base, img]) {
          const x = new Uint8ClampedArray(src), y = new Uint8ClampedArray(src);
          R.applyAdjust({ data: x }, a); N.applyAdjust({ data: y }, a);
          let diff = 0; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) diff++;
          if (diff) out.push({ a: JSON.stringify(a), round, diff });
        }
      }
    }
    return { bad: out, count: sets.length * 4 };
  });
  expect(r.bad).toEqual([]);
  expect(r.count).toBe(56);
});
