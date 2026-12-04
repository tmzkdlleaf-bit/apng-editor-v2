// R41 화면 검수 — 데모 장면을 "GPU 가속(시험)" 켜고 그린 편집 화면(라이트·다크) + 콘솔 오류 0. 파일 생성이 목적.
//   SCREENS_DOCS=1 이면 docs/screens/ 로, 아니면 test-results/screens/ 로.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SCREENS_DOCS ? join(__dir, '..', 'docs', 'screens') : join(__dir, '..', 'test-results', 'screens');

test.use({ viewport: { width: 1400, height: 900 } });

for (const theme of ['light', 'dark']) {
  test(`R41 GPU 프레임 편집 화면 — ${theme}`, async ({ page }) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage), null, { timeout: 30000 });
    await page.evaluate((t) => { try { localStorage.setItem('apng2.theme', t); } catch {} document.documentElement.setAttribute('data-theme', t); }, theme);
    const label = page.locator('.bb-check', { hasText: 'GPU 가속(시험)' });
    await label.locator('input[type=checkbox]').check();
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(OUT, `${theme}-r41-gpu-stage.png`) });
    expect(errors).toEqual([]);
  });
}
