// R42 화면 검수 — 데모 장면에 실사 비·반짝임을 얹고 "GPU 가속(시험)" 켠 편집 화면(라이트·다크) + 콘솔 오류 0. 파일 생성이 목적.
//   SCREENS_DOCS=1 이면 docs/screens/ 로, 아니면 test-results/screens/ 로.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SCREENS_DOCS ? join(__dir, '..', 'docs', 'screens') : join(__dir, '..', 'test-results', 'screens');

test.use({ viewport: { width: 1400, height: 900 } });

for (const theme of ['light', 'dark']) {
  test(`R42 GPU 카메라 후처리 편집 화면 — ${theme}`, async ({ page }) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage), null, { timeout: 30000 });
    await page.evaluate((t) => { try { localStorage.setItem('apng2.theme', t); } catch {} document.documentElement.setAttribute('data-theme', t); }, theme);
    await page.evaluate(async () => {
      const { createLayer } = await import('/src/core/doc/schema.js');
      const { getEffect } = await import('/src/effects/registry.js');
      for (const id of ['rain', 'sparkle']) {
        const e = getEffect(id);
        const params = {}; for (const p of e.params) params[p.key] = p.default;
        params.look = 'real';
        const l = createLayer('effect', { name: id === 'rain' ? '비(실사)' : '반짝임(실사)', effectId: id });
        l.params = params; l.seed = 7;
        window.__store.apply({ type: 'addLayer', layer: l, index: window.__store.get().order.length });
      }
      window.__editorState.set({ f: 6 });
    });
    const label = page.locator('.bb-check', { hasText: 'GPU 가속(시험)' });
    await label.locator('input[type=checkbox]').check();
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(OUT, `${theme}-r42-gpu-camera.png`) });
    expect(errors).toEqual([]);
  });
}
