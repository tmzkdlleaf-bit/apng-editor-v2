// R44 화면 검수 — 타임라인 "식" 표시·카메라 식 칸(라이트·다크), 콘솔 오류 0. 파일 생성이 목적.
//   SCREENS_DOCS=1 이면 docs/screens/ 로, 아니면 test-results/screens/ 로.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SCREENS_DOCS ? join(__dir, '..', 'docs', 'screens') : join(__dir, '..', 'test-results', 'screens');

test.use({ viewport: { width: 1400, height: 900 } });

for (const theme of ['light', 'dark']) {
  test(`R44 식 표시·카메라 식 — ${theme}`, async ({ page }) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage), null, { timeout: 30000 });
    await page.evaluate((t) => { try { localStorage.setItem('apng2.theme', t); } catch {} document.documentElement.setAttribute('data-theme', t); }, theme);
    await page.evaluate(() => {
      const st = window.__store.get();
      const imgs = st.order.filter((k) => st.layers[k].type === 'image');
      window.__store.apply({ type: 'setExpr', id: imgs[imgs.length - 1], path: 'transform.rotation', expr: { on: true, src: 'loopOut()' } });
      window.__store.apply({ type: 'setExpr', id: imgs[imgs.length - 2], path: 'transform.y', expr: { on: true, src: 'wiggle(2, 10)' } });
      window.__editorState.set({ cameraActive: true, selection: [], f: 4 });
    });
    await page.locator('.expr-btn[aria-label="화면 카메라 줌 식 편집"]').click();
    const ta = page.locator('.expr-panel:not([hidden]) textarea.expr-input').first();
    await ta.fill('1 + sin(time * 2) * 0.05');
    await ta.press('Control+Enter');
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(OUT, `${theme}-r44-expr.png`) });
    expect(errors).toEqual([]);
  });
}
