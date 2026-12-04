// R43 화면 검수 — 속성 패널의 "식" 단추와 식 입력 칸(라이트·다크), 콘솔 오류 0. 파일 생성이 목적.
//   SCREENS_DOCS=1 이면 docs/screens/ 로, 아니면 test-results/screens/ 로.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SCREENS_DOCS ? join(__dir, '..', 'docs', 'screens') : join(__dir, '..', 'test-results', 'screens');

test.use({ viewport: { width: 1400, height: 900 } });

for (const theme of ['light', 'dark']) {
  test(`R43 식 입력 칸 — ${theme}`, async ({ page }) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage), null, { timeout: 30000 });
    await page.evaluate((t) => { try { localStorage.setItem('apng2.theme', t); } catch {} document.documentElement.setAttribute('data-theme', t); }, theme);
    const id = await page.evaluate(() => {
      const st = window.__store.get();
      const id = st.order.find((k) => st.layers[k].type === 'image') ?? st.order[0];
      window.__store.apply({ type: 'setExpr', id, path: 'transform.y', expr: { on: true, src: 'value + sin(time * 3) * 20' } });
      window.__editorState.set({ selection: [id], f: 5 });
      return id;
    });
    await page.locator('.expr-btn[aria-label="회전 식 편집"]').first().click();
    const ta = page.locator('.expr-panel:not([hidden]) textarea.expr-input').first();
    await ta.fill('wiggle(2, 15)');
    await ta.press('Control+Enter');
    await page.waitForTimeout(300);
    const insp = page.locator('.expr-panel:not([hidden])').first();
    await insp.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${theme}-r43-expr.png`) });
    // 틀린 식 상태
    await ta.fill('wiggle(2,');
    await page.waitForTimeout(100);
    await page.screenshot({ path: join(OUT, `${theme}-r43-expr-error.png`) });
    void id;
    expect(errors).toEqual([]);
  });
}
