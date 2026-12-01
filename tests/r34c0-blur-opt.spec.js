// R34c-0 — CPU 흐림 최적화가 결과를 바꾸지 않았는지(또는 투명 픽셀에서만 드물게 1 차이인지) 확인한다.
//   기준: tests/helpers/blur-ref-r34b.js(최적화 전 R34b 흐림 코드 그대로 보관).
//   - 축소(blurToSmall): 바이트 단위로 같아야 한다(산술 그대로, 불투명 ×1 만 생략).
//   - 확대(blurCanvas): 세로·가로 분리 계산이라 곱셈 묶는 순서가 달라 정확히 .5 인 값의 반올림이 갈릴 수 있다.
//     기준: 보이는 값(색×알파/255·알파) 최대 차이 2 이하, 불투명은 바이트 최대 1, 차이 나는 바이트 1% 이하.
//     (거의 투명한 픽셀은 색을 알파로 되돌릴 때 바이트 차이가 커 보이지만 화면에는 안 보인다.)
import { test, expect } from '@playwright/test';

test('R34c-0: CPU 흐림 최적화 — 최적화 전과 같은 결과', async ({ page }) => {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');

  const rows = await page.evaluate(async () => {
    const NEW = await import('/src/core/render/blur.js');
    const OLD = await import('/tests/helpers/blur-ref-r34b.js');
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
    const borrow = (w, h) => mk(Math.max(1, w | 0), Math.max(1, h | 0));
    const release = () => {};

    // 원본: opaque=true 면 배경을 꽉 채우고, 아니면 투명 바탕에 반투명 도형(가장자리 알파가 다양하게).
    function makeSource(W, H, opaque, seed) {
      const c = mk(W, H); const x = c.getContext('2d', { willReadFrequently: true });
      if (opaque) {
        const g = x.createLinearGradient(0, 0, W, H);
        g.addColorStop(0, '#203060'); g.addColorStop(1, '#e0a040');
        x.fillStyle = g; x.fillRect(0, 0, W, H);
      }
      let s = seed;
      const rnd = () => { s = (s * 1103515245 + 12345) >>> 0; return (s >>> 8) / 16777216; };
      for (let i = 0; i < 14; i++) {
        x.fillStyle = `rgba(${(rnd() * 255) | 0},${(rnd() * 255) | 0},${(rnd() * 255) | 0},${(0.15 + rnd() * 0.85).toFixed(3)})`;
        x.beginPath();
        x.arc(rnd() * W, rnd() * H, 4 + rnd() * Math.min(W, H) * 0.3, 0, Math.PI * 2);
        x.fill();
      }
      x.fillStyle = 'rgba(255,255,255,1)'; x.fillRect(W * 0.1, H * 0.6, W * 0.3, 3);
      return c;
    }
    const px = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    // n·mx: 바이트 그대로 비교. vis: 눈에 보이는 값(색×알파/255, 알파) 기준 최대 차이.
    //   알파가 0 에 가까운 픽셀은 색을 알파로 나눠 되돌릴 때 작은 차이가 크게 부풀지만 화면에는 보이지 않는다.
    function cmp(a, b) {
      let n = 0, mx = 0, vis = 0;
      for (let i = 0; i < a.length; i += 4) {
        for (let c = 0; c < 4; c++) { const e = Math.abs(a[i + c] - b[i + c]); if (e) { n++; if (e > mx) mx = e; } }
        const ea = Math.abs(a[i + 3] - b[i + 3]); if (ea > vis) vis = ea;
        for (let c = 0; c < 3; c++) {
          const e = Math.abs(a[i + c] * a[i + 3] - b[i + c] * b[i + 3]) / 255;
          if (e > vis) vis = e;
        }
      }
      return { n, mx, vis, total: a.length };
    }

    const out = [];
    // 크기는 d 로 나누어떨어지지 않는 홀수 크기도 섞는다(부분 칸).
    const sizes = [[320, 180], [257, 131], [768, 768]];
    const radii = [1, 3, 8, 20, 47];
    for (const [W, H] of sizes) for (const r of radii) for (const opaque of [true, false]) {
      const src = makeSource(W, H, opaque, W * 7 + r * 13 + (opaque ? 1 : 2));
      const a = OLD.blurCanvas(src, r, borrow, release);
      const b = NEW.blurCanvas(src, r, borrow, release);
      const sa = OLD.blurToSmall(src, r, borrow);
      const sb = NEW.blurToSmall(src, r, borrow);
      out.push({ W, H, r, opaque, full: cmp(px(a), px(b)), small: cmp(px(sa.canvas), px(sb.canvas)) });
    }
    return out;
  });

  let worst = 0;
  for (const r of rows) {
    const tag = `${r.W}x${r.H} r=${r.r} ${r.opaque ? '불투명' : '투명 섞임'}`;
    const ratio = r.full.n / r.full.total;
    if (ratio > worst) worst = ratio;
    console.log(`  ${tag}: 확대 차이 바이트 ${r.full.n}/${r.full.total} (${(ratio * 100).toFixed(3)}%, 바이트 최대 ${r.full.mx}, 보이는 값 최대 ${r.full.vis.toFixed(2)}) · 축소 차이 바이트 ${r.small.n}`);
    expect(r.small.n, `${tag} 축소는 바이트 동일`).toBe(0);
    expect(r.full.vis, `${tag} 확대 — 보이는 값(색×알파·알파) 최대 차이`).toBeLessThanOrEqual(2);
    if (r.opaque) expect(r.full.mx, `${tag} 불투명 확대 바이트 최대 차이`).toBeLessThanOrEqual(1);
    expect(ratio, `${tag} 확대 차이 비율`).toBeLessThanOrEqual(0.01);
  }
  console.log(`  가장 큰 차이 비율: ${(worst * 100).toFixed(3)}%`);
  expect(errors).toEqual([]);
});
