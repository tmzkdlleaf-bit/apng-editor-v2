// R34c-0 — 작업 캔버스 willReadFrequently 스위치 실험(실제 그래픽카드 전용, 참고용).
//   효과 전부를 768² 와 1080p 에서 스위치 끔/켬으로 각각 그려 프레임당 중앙값(ms)과 배수를 표로 낸다.
//   켰을 때 그림이 달라지는지도 잰다(같은 프레임 끔↔켬 최대 채널 차이) — 크롬은 캔버스를 어디에 두느냐에 따라
//   그리는 방식이 미세하게 다를 수 있다.
//   실행: npm run perf:wrf  (playwright.gpu.config.js — headed + ANGLE d3d11 + GPU)
//   SwiftShader(소프트웨어)로 잡히면 수치는 의미 없다. 기준값 파일에 넣지 않는다(기기마다 다름).
import { test } from '@playwright/test';

test('R34c-0 willReadFrequently 끔/켬(768²·1080p, 효과 전부, 참고용)', async ({ page }) => {
  test.setTimeout(15 * 60 * 1000);
  await page.goto('/');
  await page.waitForFunction(() => !!window.__store);
  const out = await page.evaluate(async () => {
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
    let gpuName = '(알 수 없음)';
    try {
      const gl = mk(2, 2).getContext('webgl2');
      if (gl) {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        gpuName = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      } else gpuName = '(WebGL2 없음)';
    } catch (e) { gpuName = '(읽기 실패: ' + e.message + ')'; }

    const { createRenderEngine } = await import('/src/core/render/frame.js');
    const { effects, getAllEffects } = await import('/src/effects/registry.js');
    const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
    const list = getAllEffects().filter((e) => !e.id.startsWith('test-'));
    const N = 15;

    // s5-perf 와 같은 문서 모양: (소스가 필요한 효과면) 타원 모양 + 효과 1개.
    function fxDoc(eff, W, H) {
      const doc = createDoc({ width: W, height: H, fps: 12, frameCount: 24 });
      let srcId = null;
      if ((eff.sources ?? []).length) {
        const shp = createLayer('shape', { name: 'src' });
        shp.shape = { kind: 'ellipse', w: Math.min(W, H) * 0.6, h: Math.min(W, H) * 0.6, fill: '#88bbff', stroke: null };
        shp.transform.x.value = W / 2; shp.transform.y.value = H / 2;
        doc.layers[shp.id] = shp; doc.order.push(shp.id); srcId = shp.id;
      }
      const fx = createLayer('effect', { name: 'fx', effectId: eff.id });
      fx.params = {}; for (const d of (eff.params ?? [])) fx.params[d.key] = d.default;
      if (srcId) fx.sources = eff.sources.map((s) => ({ key: s.key, sourceId: srcId }));
      doc.layers[fx.id] = fx; doc.order.push(fx.id);
      return doc;
    }
    // 결과 캔버스는 두 경우 모두 같은 종류(읽기 전용 아님)로 — 스위치는 엔진 작업 캔버스에만 걸린다.
    function run(readFrequently, eff, W, H) {
      const eng = createRenderEngine({ createCanvas: mk, effects, readFrequently });
      const doc = fxDoc(eff, W, H);
      const cv = mk(W, H); const cx = cv.getContext('2d');
      eng.renderFrame(cx, doc, 0, {}); // 데우기
      const ts = [];
      for (let f = 0; f < N; f++) { const t0 = performance.now(); eng.renderFrame(cx, doc, f, {}); ts.push(performance.now() - t0); }
      ts.sort((a, b) => a - b);
      // 비교용: 프레임 5 한 장
      cx.clearRect(0, 0, W, H); eng.renderFrame(cx, doc, 5, {});
      const px = cx.getImageData(0, 0, W, H).data;
      return { med: ts[Math.floor(ts.length / 2)], px };
    }
    function maxDiff(a, b) { let m = 0; for (let i = 0; i < a.length; i++) { const e = Math.abs(a[i] - b[i]); if (e > m) m = e; } return m; }

    const sizes = [[768, 768], [1920, 1080]];
    const rows = [];
    for (const eff of list) {
      const r = { id: eff.id };
      for (const [W, H] of sizes) {
        const off = run(false, eff, W, H);
        const on = run(true, eff, W, H);
        r[`${W}`] = { off: off.med, on: on.med, diff: maxDiff(off.px, on.px) };
      }
      rows.push(r);
    }
    return { gpuName, rows, N };
  });

  const sw = /swiftshader|software|llvmpipe/i.test(out.gpuName);
  const f = (x) => x.toFixed(1).padStart(6);
  console.log('── R34c-0 willReadFrequently 끔/켬 ─────────────────────────────────────');
  console.log('GPU:', out.gpuName, sw ? '← 소프트웨어 렌더(SwiftShader·llvmpipe). 수치 의미 없음 — 실제 그래픽카드에서 다시.' : '');
  console.log(`프레임당 중앙값(ms), ${out.N}프레임. 배수 = 켬/끔 (1 보다 작으면 빨라짐). 그림차 = 끔↔켬 최대 채널 차이`);
  console.log('효과'.padEnd(18) + '│   768² 끔    켬   배수 그림차 │  1080p 끔    켬   배수 그림차');
  const sorted = out.rows.slice().sort((a, b) => (b['1920'].off - b['1920'].on) - (a['1920'].off - a['1920'].on));
  let sumOff = 0, sumOn = 0, sumOff7 = 0, sumOn7 = 0, worstDiff = 0;
  for (const r of sorted) {
    const a = r['768'], b = r['1920'];
    sumOff += b.off; sumOn += b.on; sumOff7 += a.off; sumOn7 += a.on;
    worstDiff = Math.max(worstDiff, a.diff, b.diff);
    console.log(r.id.padEnd(18) + '│' + f(a.off) + f(a.on) + ('x' + (a.on / Math.max(a.off, 0.01)).toFixed(2)).padStart(7) + String(a.diff).padStart(6) +
      ' │' + f(b.off) + f(b.on) + ('x' + (b.on / Math.max(b.off, 0.01)).toFixed(2)).padStart(7) + String(b.diff).padStart(6));
  }
  console.log(`합계(효과 ${out.rows.length}개): 768² 끔 ${sumOff7.toFixed(0)}ms → 켬 ${sumOn7.toFixed(0)}ms · 1080p 끔 ${sumOff.toFixed(0)}ms → 켬 ${sumOn.toFixed(0)}ms`);
  console.log(`끔↔켬 그림 최대 차이: ${worstDiff}`);
  console.log('──────────────────────────────────────────────────────────────────────');
});
