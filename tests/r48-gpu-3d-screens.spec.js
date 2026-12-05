// R48 화면 검수 — "GPU 가속(시험)"을 켠 채 3D 장면 미리보기(라이트·다크), GPU 원근을 실제로 썼는지, 콘솔 오류 0.
//   SCREENS_DOCS=1 이면 docs/screens/ 로, 아니면 test-results/screens/ 로.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SCREENS_DOCS ? join(__dir, '..', 'docs', 'screens') : join(__dir, '..', 'test-results', 'screens');

test.use({ viewport: { width: 1400, height: 900 } });

for (const theme of ['light', 'dark']) {
  test(`R48 3D GPU 미리보기 — ${theme}`, async ({ page }) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage), null, { timeout: 30000 });
    await page.evaluate((t) => { try { localStorage.setItem('apng2.theme', t); } catch {} document.documentElement.setAttribute('data-theme', t); }, theme);
    await page.evaluate(async () => {
      const T = await import('/src/core/anim/three-d.js');
      const S = window.__store;
      let st = S.get();
      const imgs = st.order.filter((k) => st.layers[k].type === 'image');
      S.apply({ type: 'set3D', ids: imgs, on: true });
      // 위쪽 레이어일수록 멀리 → 깊이 순서로 아래 레이어가 앞에 보인다
      imgs.forEach((id, i) => S.apply({ type: 'setProp', id, path: 'transform.z', value: i * 60 }));
      S.apply({ type: 'group', ids: imgs.slice(0, 4) });
      st = S.get();
      const g = Object.values(st.layers).find((l) => l.type === 'group');
      S.apply({ type: 'set3D', ids: [g.id], on: true });
      // 그룹 기준점(회전 중심)을 문서 가운데로 — 자식 위치는 그대로
      S.apply({ type: 'setProp', id: g.id, path: 'transform.x', value: st.meta.width / 2 });
      S.apply({ type: 'setProp', id: g.id, path: 'transform.y', value: st.meta.height / 4 });
      S.apply({ type: 'setProp', id: g.id, path: 'transform.rotationY', value: 45 });
      S.apply({ type: 'setCamera3D', on: true });
      const cam = T.evalCamera3D(S.get(), 0);
      const next = T.orbitCamera(cam, -70, 40, 'orbit', st.meta.width);
      S.apply({ type: 'setCamera3DValues', values: { px: next.px, py: next.py, pz: next.pz } });
      window.__editorState.set({ selection: [g.id], f: 0 });
    });
    // 아래 막대의 "GPU 가속(시험)" 켜기 → 미리보기 엔진이 GPU 로 다시 만들어진다
    await page.locator('label', { hasText: 'GPU 가속(시험)' }).locator('input').check();
    await page.waitForTimeout(800);
    const st = await page.evaluate(() => window.__stage.engine.stats());
    expect(st.renderer).toBe('gpu');
    expect(st.gpuComposite?.frame?.persps ?? 0).toBeGreaterThan(0);
    const sec = page.locator('.inspector-section', { has: page.locator('.inspector-section-title', { hasText: /^3D$/ }) });
    await expect(sec).toBeVisible();
    await sec.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${theme}-r48-gpu-3d.png`) });
    expect(errors).toEqual([]);
  });
}
