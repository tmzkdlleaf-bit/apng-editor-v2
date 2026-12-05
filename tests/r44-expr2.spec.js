// R44 — 익스프레션 보강: loopOut·loopIn·valueAt, 이름 바꾸면 식도, 쌓은 효과·카메라 식, 타임라인 "식" 표시.
import { test, expect } from '@playwright/test';

test.describe('R44 익스프레션 보강', () => {
  test('loopOut·loopIn·valueAt: 키 구간을 되풀이·다른 시각 값', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { evalTransform } = await import('/src/core/anim/evaluate.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const doc = createDoc({ width: 100, height: 100, fps: 10, frameCount: 60 });
      const l = createLayer('shape', {}); doc.layers[l.id] = l; doc.order.push(l.id);
      l.transform.rotation.keys = [{ f: 10, v: 0, ease: 'linear' }, { f: 20, v: 100, ease: 'linear' }];
      const rot = (src, f) => { l.transform.rotation.expr = { on: true, src }; return evalTransform(doc, l.id, f).rotation; };
      // x 곡선 경로도 valueAt 이 evalPosition 을 쓰는지(키 없는 단순 경우)
      l.transform.x.keys = [{ f: 0, v: 0, ease: 'linear' }, { f: 10, v: 50, ease: 'linear' }];
      l.transform.x.expr = { on: true, src: 'valueAt(time - 0.5)' };   // 0.5초(5프레임) 늦게
      const lagX = evalTransform(doc, l.id, 8).x;
      return {
        cyc: [15, 20, 25, 30, 35].map((f) => rot('loopOut()', f)),
        ping: [25, 30, 35].map((f) => rot('loopOut("pingpong")', f)),
        inCyc: [5, 0].map((f) => rot('loopIn()', f)),
        inside: rot('loopOut()', 12),
        at: rot('valueAt(1.5)', 0),
        lagX,
      };
    });
    expect(r.cyc).toEqual([50, 100, 50, 0, 50]);     // 20 뒤: 10~20 을 되풀이(30 = 첫 키 0)
    expect(r.ping).toEqual([50, 0, 50]);             // 20~30 은 되돌아가 30 에서 첫 값, 그 뒤 다시 올라감
    expect(r.inCyc).toEqual([50, 0]);                // 첫 키 앞: 10 - 5 → 15 의 값
    expect(r.inside).toBeCloseTo(20, 10);            // 키 구간 안은 그대로
    expect(r.at).toBeCloseTo(50, 10);                // 1.5초 = 15 프레임
    expect(r.lagX).toBeCloseTo(15, 10);              // 8 - 5 = 3 프레임 값
  });

  test('이름 바꾸기: 다른 레이어 식의 layer("옛 이름") 이 함께 바뀜(되돌리기 1건), 같은 이름이 남아 있으면 그대로', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { createStore } = await import('/src/core/doc/store.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const doc = createDoc({ width: 100, height: 100, fps: 12, frameCount: 12 });
      const add = (name) => { const l = createLayer('shape', {}); l.name = name; doc.layers[l.id] = l; doc.order.push(l.id); return l; };
      const ball = add('공'), fol = add('따라'), fx = createLayer('effect', { effectId: 'vignette' }); fx.name = '효과'; doc.layers[fx.id] = fx; doc.order.push(fx.id);
      fol.transform.x.expr = { on: true, src: 'layer("공").x + layer("공").y + layer("다른").x' };
      fx.paramAnim = { amount: { keys: [], expr: { on: false, src: "layer('공').rotation / 100" } } };
      doc.camera.x.expr = { on: true, src: 'layer("공").x' };
      const store = createStore(doc);
      const d0 = store.undoDepth();
      store.apply({ type: 'setLayer', id: ball.id, patch: { name: '큰 공' } });
      const d1 = store.undoDepth();
      const s1 = store.get().layers[fol.id].transform.x.expr.src;
      const s2 = store.get().layers[fx.id].paramAnim.amount.expr.src;
      const s3 = store.get().camera.x.expr.src;
      store.undo();
      const back = store.get().layers[fol.id].transform.x.expr.src;
      // 같은 이름 '공' 이 둘이면 바꾸지 않는다
      store.apply({ type: 'addLayer', layer: { ...createLayer('shape', {}), name: '공' }, index: 0 });
      store.apply({ type: 'setLayer', id: ball.id, patch: { name: '작은 공' } });
      const dup = store.get().layers[fol.id].transform.x.expr.src;
      return { d: d1 - d0, s1, s2, s3, back, dup };
    });
    expect(r.d).toBe(1);
    expect(r.s1).toBe('layer("큰 공").x + layer("큰 공").y + layer("다른").x');
    expect(r.s2).toBe('layer("큰 공").rotation / 100');
    expect(r.s3).toBe('layer("큰 공").x');
    expect(r.back).toBe('layer("공").x + layer("공").y + layer("다른").x');
    expect(r.dup).toBe('layer("공").x + layer("공").y + layer("다른").x');
  });

  test('쌓은 효과 숫자 파라미터·카메라 식이 렌더에 반영(같은 값을 직접 넣은 그림과 픽셀 동일)', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { createRenderEngine } = await import('/src/core/render/frame.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const { effects } = await import('/src/effects/registry.js');
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
      const def = effects.get('glow');
      const pd = def.params.find((p) => p.type === 'float' || p.type === 'int');
      const target = pd.type === 'int' ? Math.round((pd.min + pd.max) / 2) : (pd.min + pd.max) / 2;
      const make = (useExpr) => {
        const doc = createDoc({ width: 160, height: 120, fps: 12, frameCount: 12 });
        const s = createLayer('shape', {}); s.shape = { kind: 'rect', w: 50, h: 30, fill: '#44aaff', stroke: null };
        s.transform.x.value = 80; s.transform.y.value = 60;
        s.fx = { fx_g: { effectId: 'glow', params: {}, mix: { value: 1 } } }; s.fxOrder = ['fx_g'];
        for (const d of def.params) s.fx.fx_g.params[d.key] = d.default;
        if (useExpr) s.fx.fx_g.paramAnim = { [pd.key]: { keys: [], expr: { on: true, src: String(target) } } };
        else s.fx.fx_g.params[pd.key] = target;
        doc.layers[s.id] = s; doc.order.push(s.id);
        if (useExpr) doc.camera.x.expr = { on: true, src: '6' }; else doc.camera.x.value = 6;
        return doc;
      };
      const draw = (doc) => { const eng = createRenderEngine({ createCanvas: mk, effects, assets: { getBitmap: () => null, getAnimFrames: () => null } }); const c = mk(160, 120); const x = c.getContext('2d', { willReadFrequently: true }); eng.renderFrame(x, doc, 3); const px = x.getImageData(0, 0, 160, 120).data; eng.dispose(); return px; };
      const a = draw(make(true)), b = draw(make(false)), plain = (() => { const d = make(false); d.layers[d.order[0]].fx.fx_g.params[pd.key] = pd.default; d.camera.x.value = 0; return draw(d); })();
      let diff = 0, diffPlain = 0;
      for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) diff++; if (a[i] !== plain[i]) diffPlain++; }
      return { diff, diffPlain };
    });
    expect(r.diff).toBe(0);
    expect(r.diffPlain).toBeGreaterThan(0);   // 식이 실제로 그림을 바꿨다
  });

  test('명령: 쌓은 효과 파라미터에 Prop 만들기, 없는 효과면 무시', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { createStore } = await import('/src/core/doc/store.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const doc = createDoc({ width: 100, height: 100, fps: 12, frameCount: 12 });
      const s = createLayer('shape', {}); s.fx = { fx_g: { effectId: 'glow', params: {} } }; s.fxOrder = ['fx_g'];
      doc.layers[s.id] = s; doc.order.push(s.id);
      const store = createStore(doc);
      store.apply({ type: 'setExpr', id: s.id, path: 'fx.fx_g.paramAnim.radius', expr: { on: true, src: '3' } });
      store.apply({ type: 'setExpr', id: s.id, path: 'fx.nope.paramAnim.radius', expr: { on: true, src: '3' } });
      const l = store.get().layers[s.id];
      return { made: l.fx.fx_g.paramAnim?.radius ?? null, ghost: !!l.fx.nope };
    });
    expect(r.made).toEqual({ keys: [], expr: { on: true, src: '3' } });
    expect(r.ghost).toBe(false);
  });

  test('화면: 타임라인 "식" 표시, 카메라 식 단추, 쌓은 효과 식 단추', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage));
    const id = await page.evaluate(() => {
      const id = window.__store.get().order.find((k) => window.__store.get().layers[k].type === 'image');
      window.__store.apply({ type: 'setExpr', id, path: 'transform.rotation', expr: { on: true, src: 'time * 90' } });
      return id;
    });
    const badge = page.locator(`.tl-row[data-id="${id}"] .tl-expr-badge`);
    await expect(badge).toHaveText('식');
    await expect(badge).toHaveAttribute('title', '식이 있는 값: 회전');
    // 카메라: 머리 칸 "카메라" → 카메라 섹션의 줌 식
    await page.evaluate(() => window.__editorState.set({ cameraActive: true, selection: [] }));
    const camBtn = page.locator('.expr-btn[aria-label="화면 카메라 줌 식 편집"]');
    await camBtn.click();
    const ta = page.locator('.expr-panel:not([hidden]) textarea.expr-input').first();
    await ta.fill('1 + frame / 100');
    await ta.press('Control+Enter');
    const cam = await page.evaluate(() => window.__store.get().camera.zoom.expr);
    expect(cam).toEqual({ on: true, src: '1 + frame / 100' });
    // 쌓은 효과: 레이어에 glow 를 쌓고 숫자 파라미터 식 단추가 보이는지
    await page.evaluate((i) => { window.__editorState.set({ cameraActive: false, selection: [i] }); window.__store.apply({ type: 'addFx', id: i, effectId: 'glow', fxId: 'fx_g' }); }, id);
    // 쌓은 효과 칸은 접혀 있을 수 있어 붙어 있는지만 본다(단추 수 = glow 숫자 파라미터 수 이상 1)
    await expect(page.locator('.fx-stack-list .expr-btn').first()).toBeAttached();
    expect(errors).toEqual([]);
  });
});
