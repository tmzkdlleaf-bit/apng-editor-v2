// R52 화면 검수 — 돌린 3D 레이어를 골랐을 때 테두리·손잡이가 그려진 모습(원근)에 붙는지(라이트·다크), 콘솔 오류 0.
//   SCREENS_DOCS=1 이면 docs/screens/ 로, 아니면 test-results/screens/ 로.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SCREENS_DOCS ? join(__dir, '..', 'docs', 'screens') : join(__dir, '..', 'test-results', 'screens');

test.use({ viewport: { width: 1400, height: 900 } });

for (const theme of ['light', 'dark']) {
  test(`R52 3D 손잡이 — ${theme}`, async ({ page }) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage), null, { timeout: 30000 });
    await page.evaluate((t) => { try { localStorage.setItem('apng2.theme', t); } catch {} document.documentElement.setAttribute('data-theme', t); }, theme);
    await page.evaluate(async () => {
      const T = await import('/src/core/anim/three-d.js');
      const S = window.__store; const st = S.get();
      const id = st.order.filter((k) => st.layers[k].type === 'image')[2];
      S.apply({ type: 'set3D', ids: [id], on: true });
      S.apply({ type: 'setProp', id, path: 'transform.rotationY', value: 50 });
      S.apply({ type: 'setProp', id, path: 'transform.rotationX', value: -20 });
      S.apply({ type: 'setProp', id, path: 'transform.z', value: 80 });
      S.apply({ type: 'setCamera3D', on: true });
      const cam = T.evalCamera3D(S.get(), 0); const n = T.orbitCamera(cam, -40, 15, 'orbit', st.meta.width);
      S.apply({ type: 'setCamera3DValues', values: { px: n.px, py: n.py, pz: n.pz } });
      window.__editorState.set({ selection: [id], tool: 'select', f: 0 });
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(OUT, `${theme}-r52-gizmo-3d.png`) });
    expect(errors).toEqual([]);
  });
}
