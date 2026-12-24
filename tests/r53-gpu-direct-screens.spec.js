// R53 화면 검수 — GPU 가속을 켠 채(바로 보여주기) 3D 장면 화면(라이트·다크). 같은 화면을 GPU 끔으로도 찍어
//   화면 사진끼리 비교한다(자리·크기가 어긋나면 크게 달라진다). 콘솔 오류 0.
//   SCREENS_DOCS=1 이면 docs/screens/ 로, 아니면 test-results/screens/ 로.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SCREENS_DOCS ? join(__dir, '..', 'docs', 'screens') : join(__dir, '..', 'test-results', 'screens');

test.use({ viewport: { width: 1400, height: 900 } });

for (const theme of ['light', 'dark']) {
  test(`R53 GPU 바로 보여주기 — ${theme}`, async ({ page }) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage), null, { timeout: 30000 });
    await page.evaluate((t) => { try { localStorage.setItem('apng2.theme', t); } catch {} document.documentElement.setAttribute('data-theme', t); }, theme);
    await page.evaluate(async () => {
      const T = await import('/src/core/anim/three-d.js');
      const S = window.__store; const st = S.get();
      const ids = st.order.filter((k) => st.layers[k].type === 'image').slice(0, 5);
      S.apply({ type: 'set3D', ids, on: true });
      ids.forEach((id, i) => { S.apply({ type: 'setProp', id, path: 'transform.rotationY', value: -30 + i * 15 }); S.apply({ type: 'setProp', id, path: 'transform.z', value: i * 50 }); });
      S.apply({ type: 'setCamera3D', on: true });
      const cam = T.evalCamera3D(S.get(), 0); const n = T.orbitCamera(cam, -50, 20, 'orbit', st.meta.width);
      S.apply({ type: 'setCamera3DValues', values: { px: n.px, py: n.py, pz: n.pz } });
      window.__editorState.set({ selection: [], f: 0, playing: false });
    });
    await page.waitForTimeout(500);
    const box = await page.locator('canvas.stage-overlay').boundingBox();
    const shotOff = await page.screenshot({ clip: box });
    await page.locator('label', { hasText: 'GPU 가속(시험)' }).locator('input').check();
    await page.waitForTimeout(900);
    expect(await page.evaluate(() => getComputedStyle(window.__stage.gpuView).display)).toBe('block');
    const shotOn = await page.screenshot({ clip: box });
    await page.screenshot({ path: join(OUT, `${theme}-r53-gpu-direct.png`) });
    const cmp = await page.evaluate(async ([a, b]) => {
      const load = async (b64) => { const bl = await (await fetch('data:image/png;base64,' + b64)).blob(); const bm = await createImageBitmap(bl); const c = new OffscreenCanvas(bm.width, bm.height); const x = c.getContext('2d'); x.drawImage(bm, 0, 0); return x.getImageData(0, 0, bm.width, bm.height).data; };
      const A = await load(a), B = await load(b);
      let sum = 0, o3 = 0; for (let i = 0; i < A.length; i += 4) { let m = 0; for (let k = 0; k < 3; k++) m = Math.max(m, Math.abs(A[i + k] - B[i + k])); sum += m; if (m > 3) o3++; }
      return { mean: sum / (A.length / 4), pct3: o3 / (A.length / 4) * 100 };
    }, [shotOff.toString('base64'), shotOn.toString('base64')]);
    console.log(theme, JSON.stringify(cmp));
    expect(cmp.mean).toBeLessThanOrEqual(0.5);
    expect(cmp.pct3).toBeLessThanOrEqual(0.5);
    expect(errors).toEqual([]);
  });
}
