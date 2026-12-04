// R41 — GPU 프레임: 한 프레임을 GPU 판 위에서 겹치고 맨 끝에 한 번만 되가져온다.
//   CPU(기준)와 비교: 평균 0.5 이하, 차이>2 픽셀 0.5% 이하. 돌리거나 크기를 바꾼 그림이 없는 장면은 최대 3 이하.
//   보정 셰이더(levels·curves·HSL·밝기·대비·채도·색조), 섞기 모드 셰이더, 되가져오기(아래를 읽는 레이어) 경로를 모두 본다.
import { test, expect } from '@playwright/test';

const STAT = `(A, B) => {
  let mx = 0, sum = 0, over2 = 0;
  const n = A.length / 4;
  for (let i = 0; i < A.length; i += 4) {
    let m = Math.abs(A[i + 3] - B[i + 3]);
    for (let k = 0; k < 3; k++) m = Math.max(m, Math.abs(A[i + k] * A[i + 3] - B[i + k] * B[i + 3]) / 255);
    sum += m; if (m > 2) over2++; if (m > mx) mx = m;
  }
  return { max: mx, mean: sum / n, pctOver2: over2 / n * 100 };
}`;

// 페이지 안에서 쓰는 공통 준비: 무늬 그림 2장 + 문서 만들기 + CPU/GPU 그리기
const SETUP = `async () => {
  const { createRenderEngine } = await import('/src/core/render/frame.js');
  const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
  const { effects } = await import('/src/effects/registry.js');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  const pat = (w, h, hue, a0) => { const c = mk(w, h), x = c.getContext('2d'); for (let y = 0; y < h; y += 8) for (let i = 0; i < w; i += 8) { x.fillStyle = 'hsla(' + (hue + i + y) + ',75%,' + (30 + ((i * 7 + y * 3) % 50)) + '%,' + (a0 + ((i + y) % 40) / 100) + ')'; x.fillRect(i, y, 8, 8); } return c; };
  const bmps = { bg: pat(320, 240, 10, 0.6), p: pat(120, 90, 180, 0.55) };
  const assets = { getBitmap: (id) => bmps[id] ?? null, getAnimFrames: () => null };
  const newDoc = () => { const d = createDoc({ width: 320, height: 240, fps: 12, frameCount: 4 }); d.meta.background = { type: 'solid', color: '#335577' }; return d; };
  const add = (d, l) => { d.layers[l.id] = l; d.order.push(l.id); return l; };
  const img = (d, id, x, y, extra = {}) => { const l = createLayer('image', { assetId: id }); l.transform.x.value = x; l.transform.y.value = y; Object.assign(l, extra); return add(d, l); };
  const draw = (doc, renderer, f = 0) => {
    const eng = createRenderEngine({ createCanvas: mk, effects, assets, renderer });
    const c = mk(320, 240), x = c.getContext('2d', { willReadFrequently: true });
    eng.renderFrame(x, doc, f, {});
    const st = eng.stats();
    const px = x.getImageData(0, 0, 320, 240).data;
    eng.dispose();
    return { px, st };
  };
  return { createLayer, newDoc, add, img, draw };
}`;

test.describe('R41 GPU 프레임', () => {
  test('보정 레이어 여러 설정: GPU 셰이더로, CPU 와 허용 기준 안', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async ([statSrc, setupSrc]) => {
      const stat = eval(statSrc); const S = await eval(setupSrc)();
      const cases = [
        { brightness: 120 },
        { brightness: 90, contrast: 130 },
        { saturation: 160 },
        { hue: 40, saturation: 80, brightness: 110, contrast: 95 },
        { levels: { inBlack: 20, inWhite: 230, gamma: 1.3, outBlack: 10, outWhite: 245 } },
        { curves: { rgb: [[0, 0], [64, 40], [192, 220], [255, 255]], r: [[0, 10], [255, 240]] } },
        { hsl: { hueShift: -60, saturation: 30, lightness: -10 } },
        { levels: { inBlack: 10, inWhite: 240, gamma: 0.8 }, hsl: { hueShift: 25, saturation: -20, lightness: 5 }, curves: { rgb: [[0, 0], [128, 150], [255, 255]] }, brightness: 105, saturation: 120 },
      ];
      const out = [];
      for (const adj of cases) {
        const d = S.newDoc();
        S.img(d, 'bg', 160, 120);
        S.img(d, 'p', 110, 100);
        const a = S.createLayer('adjust', {}); a.adjust = adj; S.add(d, a);
        S.img(d, 'p', 220, 150);   // 보정 위에 한 장 더
        const c = S.draw(d, 'cpu'), g = S.draw(d, 'gpu');
        out.push({ adj: Object.keys(adj).join('+'), ...stat(c.px, g.px), frame: g.st.gpuComposite?.frame });
      }
      return out;
    }, [STAT, SETUP]);
    console.log(r.map((s) => `${s.adj}: 최대 ${s.max.toFixed(1)} 평균 ${s.mean.toFixed(4)} >2 ${s.pctOver2.toFixed(3)}% ${JSON.stringify(s.frame)}`).join('\n'));
    for (const s of r) {
      expect(s.mean).toBeLessThanOrEqual(0.5);
      expect(s.pctOver2).toBeLessThanOrEqual(0.5);
      expect(s.max).toBeLessThanOrEqual(3);
      expect(s.frame.adjusts).toBe(1);        // GPU 보정을 실제로 씀
      expect(s.frame.presents).toBe(1);       // 되가져오기는 끝에 한 번만
    }
  });

  test('섞기 모드 11가지: 이미지는 GPU 섞기 셰이더(8가지), 글자·dodge·burn·soft-light 는 되가져와 CPU — 허용 기준 안', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async ([statSrc, setupSrc]) => {
      const stat = eval(statSrc); const S = await eval(setupSrc)();
      const modes = ['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion'];
      const out = [];
      for (const m of modes) {
        const d = S.newDoc();
        S.img(d, 'bg', 160, 120);
        S.img(d, 'p', 150, 110, { blend: m });
        S.img(d, 'p', 210, 150, { blend: m, opacity: 0.7 });
        const t = S.createLayer('text', { text: '섞기 시험', size: 40, color: '#ffcc33', font: 'IBM Plex Sans KR', weight: 700 });
        t.transform.x.value = 160; t.transform.y.value = 170; t.blend = m; t.opacity = 0.8; S.add(d, t);
        const c = S.draw(d, 'cpu'), g = S.draw(d, 'gpu');
        out.push({ m, ...stat(c.px, g.px), frame: g.st.gpuComposite?.frame });
      }
      return out;
    }, [STAT, SETUP]);
    console.log(r.map((s) => `${s.m}: 최대 ${s.max.toFixed(1)} 평균 ${s.mean.toFixed(4)} >2 ${s.pctOver2.toFixed(3)}% ${JSON.stringify(s.frame)}`).join('\n'));
    for (const s of r) {
      expect(s.mean).toBeLessThanOrEqual(0.5);
      expect(s.pctOver2).toBeLessThanOrEqual(0.5);
      expect(s.max).toBeLessThanOrEqual(3);
      const gpuMode = !['color-dodge', 'color-burn', 'soft-light'].includes(s.m);
      expect(s.frame.blends).toBe(gpuMode ? 2 : 0);
    }
  });

  test('아래를 읽는 레이어(도형 섞기·흐린 보정·밝기 채널)는 되가져와 CPU 로 — 결과는 CPU 와 같다', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async ([statSrc, setupSrc]) => {
      const stat = eval(statSrc); const S = await eval(setupSrc)();
      const out = [];
      // 1) 도형 + 섞기 모드
      {
        const d = S.newDoc(); S.img(d, 'bg', 160, 120);
        const sh = S.createLayer('shape', {}); sh.shape = { kind: 'rect', w: 120, h: 80, fill: '#ff8800', stroke: '#0044ff', strokeWidth: 6 };
        sh.transform.x.value = 160; sh.transform.y.value = 120; sh.blend = 'multiply'; S.add(d, sh);
        S.img(d, 'p', 200, 90);
        const c = S.draw(d, 'cpu'), g = S.draw(d, 'gpu');
        out.push({ name: '도형 섞기', ...stat(c.px, g.px), frame: g.st.gpuComposite?.frame });
      }
      // 2) 흐림 있는 보정(빠른 경로지만 흐림은 CPU)
      {
        const d = S.newDoc(); S.img(d, 'bg', 160, 120); S.img(d, 'p', 120, 100);
        const a = S.createLayer('adjust', {}); a.adjust = { brightness: 110, blur: 3 }; S.add(d, a);
        S.img(d, 'p', 220, 150);
        const c = S.draw(d, 'cpu'), g = S.draw(d, 'gpu');
        out.push({ name: '흐린 보정', ...stat(c.px, g.px), frame: g.st.gpuComposite?.frame });
      }
      // 3) 불투명도 0.5 보정(느린 경로 — 아래 사본)
      {
        const d = S.newDoc(); S.img(d, 'bg', 160, 120); S.img(d, 'p', 120, 100);
        const a = S.createLayer('adjust', {}); a.adjust = { saturation: 30 }; a.opacity = 0.5; S.add(d, a);
        const c = S.draw(d, 'cpu'), g = S.draw(d, 'gpu');
        out.push({ name: '반투명 보정', ...stat(c.px, g.px), frame: g.st.gpuComposite?.frame });
      }
      return out;
    }, [STAT, SETUP]);
    console.log(r.map((s) => `${s.name}: 최대 ${s.max.toFixed(1)} 평균 ${s.mean.toFixed(4)} >2 ${s.pctOver2.toFixed(3)}% ${JSON.stringify(s.frame)}`).join('\n'));
    for (const s of r) {
      expect(s.mean).toBeLessThanOrEqual(0.5);
      expect(s.pctOver2).toBeLessThanOrEqual(0.5);
      expect(s.max).toBeLessThanOrEqual(3);
      expect(s.frame.adjusts + s.frame.blends).toBe(0);   // GPU 보정·섞기를 쓰지 않고 되가져와 CPU 로
      expect(s.frame.presents).toBeGreaterThanOrEqual(1);
    }
  });

  test('글자만 있는 프레임은 GPU 를 거치지 않는다(올리기·되가져오기 0) — CPU 와 완전히 같다', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async ([statSrc, setupSrc]) => {
      const stat = eval(statSrc); const S = await eval(setupSrc)();
      const d = S.newDoc();
      for (let i = 0; i < 4; i++) { const t = S.createLayer('text', { text: '줄 ' + i, size: 30, color: '#ffffff', font: 'IBM Plex Sans KR' }); t.transform.x.value = 160; t.transform.y.value = 40 + i * 50; S.add(d, t); }
      const c = S.draw(d, 'cpu'), g = S.draw(d, 'gpu');
      return { ...stat(c.px, g.px), frame: g.st.gpuComposite?.frame };
    }, [STAT, SETUP]);
    expect(r.max).toBe(0);
    expect(r.frame.uploads).toBe(0);
    expect(r.frame.presents).toBe(0);
  });

  test('루프: GPU 에서도 frame 0 과 frame N 이 같은 픽셀', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async ([setupSrc]) => {
      const S = await eval(setupSrc)();
      const d = S.newDoc(); S.img(d, 'bg', 160, 120);
      const l = S.img(d, 'p', 100, 100);
      l.transform.rotation.keys = [{ f: 0, v: 0, ease: 'linear' }, { f: 4, v: 0, ease: 'linear' }, { f: 2, v: 30, ease: 'linear' }].sort((a, b) => a.f - b.f);
      const a = S.createLayer('adjust', {}); a.adjust = { hue: 30 }; S.add(d, a);
      const p0 = S.draw(d, 'gpu', 0).px, p4 = S.draw(d, 'gpu', 4).px;
      let diff = 0; for (let i = 0; i < p0.length; i++) if (p0[i] !== p4[i]) diff++;
      return diff;
    }, [SETUP]);
    expect(r).toBe(0);
  });
});
