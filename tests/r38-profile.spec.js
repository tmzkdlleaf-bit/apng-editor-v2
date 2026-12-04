// R38 — 엔진 시간 재기(profile): 켜도 그림이 같고, 레이어 종류·효과별로 시간이 모인다. 측정 장면 3개가 오류 없이 그려진다.
import { test, expect } from '@playwright/test';

test('시간 재기: 켜고 끄기와 상관없이 같은 픽셀, 종류별 기록', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(async () => {
    const { makeScenes } = await import('/tests/perf/r38-scenes.js');
    const { createRenderEngine } = await import('/src/core/render/frame.js');
    const { effects } = await import('/src/effects/registry.js');
    const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
    const out = [];
    for (const sc of makeScenes(mk, { createDoc, createLayer, effects })) {
      const draw = (profile) => {
        const eng = createRenderEngine({ createCanvas: mk, effects, assets: sc.assets, profile });
        const c = mk(480, 270), x = c.getContext('2d');
        eng.renderFrame(x, sc.doc, 7, { scale: 0.25 });
        const px = x.getImageData(0, 0, 480, 270).data;
        const prof = eng.getProfile();
        eng.dispose();
        return { px, prof };
      };
      const a = draw(false), b = draw(true);
      let same = a.px.length === b.px.length; for (let i = 0; same && i < a.px.length; i++) if (a.px[i] !== b.px[i]) same = false;
      let ink = 0; for (let i = 3; i < a.px.length; i += 4) if (a.px[i]) ink++;
      out.push({ name: sc.name, same, offNull: a.prof === null, frames: b.prof?.frames, keys: Object.keys(b.prof?.byKey ?? {}).sort(), ink });
    }
    return out;
  });
  for (const s of r) {
    expect(s.same).toBe(true);
    expect(s.offNull).toBe(true);
    expect(s.frames).toBe(1);
    expect(s.ink).toBeGreaterThan(1000);   // 뭔가 그려졌다
  }
  expect(r[0].keys).toEqual(['adjust', 'image', 'text', '효과:light-leak', '효과:particles']);
  expect(r[1].keys).toEqual(['image', '효과:chromatic', '효과:fog', '효과:rain', '효과:sparkle']);
  expect(r[2].keys).toEqual(['text']);
});
