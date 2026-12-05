// R46 화면 검수 — 3D 카메라 섹션·궤도 도구·돌려 본 3D 레이어(라이트·다크), 콘솔 오류 0. 파일 생성이 목적.
//   SCREENS_DOCS=1 이면 docs/screens/ 로, 아니면 test-results/screens/ 로.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SCREENS_DOCS ? join(__dir, '..', 'docs', 'screens') : join(__dir, '..', 'test-results', 'screens');

test.use({ viewport: { width: 1400, height: 900 } });

for (const theme of ['light', 'dark']) {
  test(`R46 3D 카메라 — ${theme}`, async ({ page }) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage), null, { timeout: 30000 });
    await page.evaluate((t) => { try { localStorage.setItem('apng2.theme', t); } catch {} document.documentElement.setAttribute('data-theme', t); }, theme);
    await page.evaluate(async () => {
      const T = await import('/src/core/anim/three-d.js');
      const st = window.__store.get();
      const ids = st.order.filter((k) => T.THREE_D_TYPES.has(st.layers[k].type));
      window.__store.apply({ type: 'set3D', ids, on: true });
      ids.forEach((id, i) => window.__store.apply({ type: 'setProp', id, path: 'transform.z', value: (i - ids.length / 2) * 80 }));
      window.__store.apply({ type: 'setCamera3D', on: true });
      const cam = T.evalCamera3D(window.__store.get(), 0);
      const next = T.orbitCamera(cam, 70, 25, 'orbit', st.meta.width);
      window.__store.apply({ type: 'setCamera3DValues', values: { px: next.px, py: next.py, pz: next.pz } });
      window.__store.apply({ type: 'setCameraProp', cam: '3d', prop: 'px', value: next.px, f: 0 });
      window.__editorState.set({ selection: [], cameraActive: true, f: 0, tool: 'orbit' });
    });
    await page.waitForTimeout(500);
    const sec = page.locator('.inspector-section', { has: page.locator('.inspector-section-title', { hasText: /^3D 카메라$/ }) });
    await sec.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${theme}-r46-camera3d.png`) });
    expect(errors).toEqual([]);
  });
}
