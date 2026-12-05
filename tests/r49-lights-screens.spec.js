// R49 화면 검수 — 조명 칸(주변광 + 그림자 드리우는 스포트라이트)·바닥에 드리운 그림자(라이트·다크), 콘솔 오류 0. 파일 생성이 목적.
//   SCREENS_DOCS=1 이면 docs/screens/ 로, 아니면 test-results/screens/ 로.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SCREENS_DOCS ? join(__dir, '..', 'docs', 'screens') : join(__dir, '..', 'test-results', 'screens');

test.use({ viewport: { width: 1400, height: 900 } });

for (const theme of ['light', 'dark']) {
  test(`R49 3D 조명 — ${theme}`, async ({ page }) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage), null, { timeout: 30000 });
    await page.evaluate((t) => { try { localStorage.setItem('apng2.theme', t); } catch {} document.documentElement.setAttribute('data-theme', t); }, theme);
    await page.evaluate(async () => {
      const { createLayer } = await import('/src/core/doc/schema.js');
      const S = window.__store;
      const st = S.get(); const W = st.meta.width, H = st.meta.height;
      // 바닥(3D 도형, 눕힘) — 맨 아래에
      const floor = createLayer('shape', { name: '바닥' }); floor.shape = { kind: 'rect', w: W * 1.6, h: H * 1.2, fill: '#d8d0c0', stroke: null };
      floor.transform.x.value = W / 2; floor.transform.y.value = H * 0.78;
      S.apply({ type: 'addLayer', layer: floor, index: 1 });   // 배경 바로 위
      S.apply({ type: 'set3D', ids: [floor.id], on: true });
      S.apply({ type: 'setProp', id: floor.id, path: 'transform.rotationX', value: 72 });
      S.apply({ type: 'setProp', id: floor.id, path: 'transform.z', value: 120 });
      const imgs = S.get().order.filter((k) => S.get().layers[k].type === 'image').slice(0, 5);
      S.apply({ type: 'set3D', ids: imgs, on: true });
      S.apply({ type: 'setMaterial', ids: imgs, key: 'cast', value: true });
      imgs.forEach((id, i) => {
        S.apply({ type: 'setProp', id, path: 'transform.x', value: W * (0.2 + i * 0.15) });
        S.apply({ type: 'setProp', id, path: 'transform.y', value: H * 0.55 });
        S.apply({ type: 'setProp', id, path: 'transform.scale', value: 1.4 });
        S.apply({ type: 'setProp', id, path: 'transform.rotationY', value: -20 + i * 10 });
      });
      S.apply({ type: 'addLight', kind: 'ambient', id: 'amb' });
      S.apply({ type: 'addLight', kind: 'spot', id: 'spot' });
      S.apply({ type: 'setLight', id: 'spot', patch: { cast: true } });
      for (const [k, v] of [['px', W * 0.5], ['py', -H * 0.4], ['pz', -W * 0.3], ['tx', W * 0.5], ['ty', H * 0.7], ['tz', 120], ['cone', 80], ['intensity', 130]]) S.apply({ type: 'setLightProp', id: 'spot', prop: k, value: v });
      window.__editorState.set({ selection: [], cameraActive: true, f: 0 });
    });
    await page.waitForTimeout(800);
    const sec = page.locator('.inspector-section:has(.inspector-section-title:text-is("조명"))');
    await expect(sec).toBeVisible();
    await sec.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${theme}-r49-lights.png`) });
    expect(errors).toEqual([]);
  });
}
