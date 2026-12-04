// R45 화면 검수 — 3D 섹션과 원근으로 기운 레이어(라이트·다크), 콘솔 오류 0. 파일 생성이 목적.
//   SCREENS_DOCS=1 이면 docs/screens/ 로, 아니면 test-results/screens/ 로.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SCREENS_DOCS ? join(__dir, '..', 'docs', 'screens') : join(__dir, '..', 'test-results', 'screens');

test.use({ viewport: { width: 1400, height: 900 } });

for (const theme of ['light', 'dark']) {
  test(`R45 3D 레이어 — ${theme}`, async ({ page }) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage), null, { timeout: 30000 });
    await page.evaluate((t) => { try { localStorage.setItem('apng2.theme', t); } catch {} document.documentElement.setAttribute('data-theme', t); }, theme);
    await page.evaluate(() => {
      const st = window.__store.get();
      const texts = st.order.filter((k) => st.layers[k].type === 'text');
      const id = texts[texts.length - 1];
      window.__store.apply({ type: 'set3D', ids: [id], on: true });
      window.__store.apply({ type: 'setProp', id, path: 'transform.rotationY', value: 35 });
      window.__store.apply({ type: 'setProp', id, path: 'transform.rotationX', value: -20 });
      window.__store.apply({ type: 'setProp', id, path: 'transform.z', value: -60 });
      window.__editorState.set({ selection: [id], f: 0 });
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(OUT, `${theme}-r45-3d.png`) });
    expect(errors).toEqual([]);
  });
}
