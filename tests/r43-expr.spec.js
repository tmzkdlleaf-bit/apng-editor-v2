// R43 — 익스프레션: 계산기(문법·오류·결정론), 렌더 반영, 다른 레이어 참조·서로 참조, 명령·되돌리기, 파일 왕복, 화면 조작.
import { test, expect } from '@playwright/test';

test.describe('R43 익스프레션', () => {
  test('계산기: 문법·오류 문장·자바스크립트 실행 안 함', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { compileExpr } = await import('/src/core/anim/expr.js');
      const run = (s, vars = {}) => {
        const c = compileExpr(s);
        if (c.error) return 'ERR:' + c.error;
        return c.run({ seed: 1, rcount: 0, vars: { time: 1, frame: 12, fps: 12, frameCount: 24, duration: 2, value: 10, index: 1, width: 100, height: 50, PI: Math.PI, E: Math.E, ...vars }, layer: () => ({ x: 5, y: 6, scale: 1, rotation: 0, alpha: 1 }) });
      };
      window.__hacked = false;
      return {
        arith: run('1 + 2 * 3 - 4 / 2 % 3'),
        paren: run('(1 + 2) * 3'),
        neg: run('-value + 3'),
        tern: run('frame > 5 ? 100 : 0'),
        logic: run('(1 && 0) || !0'),
        clamp: run('clamp(150, 0, 100)'),
        lin: run('linear(time, 0, 2, 0, 100)'),
        ease: run('ease(0.5, 0, 1, 0, 100)'),
        fn: run('round(sin(PI / 2) * 10) + max(1, 7, 3)'),
        loop: run('loop(0.4)', { time: 1 }),
        layerRef: run('layer("공").x + 1'),
        sci: run('1e3 + .5'),
        errUnknown: run('foo(1)'),
        errName: run('x + 1'),
        errEnd: run('1 +'),
        errStr: run('"a" + 1'),
        errDot: run('value.x'),
        errLayerProp: run('layer("공").name'),
        errArgs: run('clamp(1, 2)'),
        jsAlert: run('alert(1)'),
        jsHack: run('constructor.constructor("window.__hacked=true")()'),
        jsSemicolon: run('1; window.__hacked = true'),
        hacked: window.__hacked,
      };
    });
    expect(r.arith).toBeCloseTo(1 + 6 - (4 / 2) % 3, 10);
    expect(r.paren).toBe(9);
    expect(r.neg).toBe(-7);
    expect(r.tern).toBe(100);
    expect(r.logic).toBe(1);
    expect(r.clamp).toBe(100);
    expect(r.lin).toBe(50);
    expect(r.ease).toBe(50);
    expect(r.fn).toBe(17);
    expect(r.loop).toBeCloseTo(0.2, 10);
    expect(r.layerRef).toBe(6);
    expect(r.sci).toBe(1000.5);
    expect(r.errUnknown).toBe('ERR:알 수 없는 함수입니다: foo');
    expect(r.errName).toBe('ERR:알 수 없는 이름입니다: x');
    expect(r.errEnd).toBe('ERR:식이 덜 끝났습니다');
    expect(r.errStr).toContain('ERR:글자는');
    expect(r.errDot).toContain('ERR:점(.)은');
    expect(r.errLayerProp).toContain('ERR:layer 의 속성은');
    expect(r.errArgs).toContain('ERR:clamp 에 넣는 값 개수');
    expect(r.jsAlert).toContain('ERR:알 수 없는 함수');
    expect(r.jsHack).toContain('ERR:');
    expect(r.jsSemicolon).toContain('ERR:쓸 수 없는 글자');
    expect(r.hacked).toBe(false);
  });

  test('값 계산: 식이 키프레임 값을 바꾸고, 결정론·흔들기 범위·다른 레이어 참조·서로 참조', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { evalTransform, evalCamera } = await import('/src/core/anim/evaluate.js');
      const { lastExprError } = await import('/src/core/anim/expr.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const doc = createDoc({ width: 400, height: 300, fps: 12, frameCount: 24 });
      const add = (l, name) => { l.name = name; doc.layers[l.id] = l; doc.order.push(l.id); return l; };
      const a = add(createLayer('shape', {}), '공'); a.transform.x.value = 50;
      a.transform.rotation.keys = [{ f: 0, v: 0, ease: 'linear' }, { f: 12, v: 120, ease: 'linear' }];
      const b = add(createLayer('shape', {}), '따라');
      b.transform.x.expr = { on: true, src: 'layer("공").x + 100' };
      b.transform.y.expr = { on: true, src: 'value + sin(time * PI) * 20' }; b.transform.y.value = 30;
      b.transform.rotation.expr = { on: true, src: 'wiggle(3, 15)' };
      b.transform.alpha.expr = { on: false, src: '0' };
      const w = [];
      for (let f = 0; f < 48; f++) w.push(evalTransform(doc, b.id, f).rotation);
      const again = [];
      for (let f = 0; f < 48; f++) again.push(evalTransform(doc, b.id, f).rotation);
      const out = {
        x: evalTransform(doc, b.id, 5).x,
        y6: evalTransform(doc, b.id, 6).y,     // time 0.5 → sin(PI/2) = 1 → 30 + 20
        alphaOff: evalTransform(doc, b.id, 5).alpha,
        wMin: Math.min(...w), wMax: Math.max(...w), wSame: JSON.stringify(w) === JSON.stringify(again),
        wMoves: new Set(w.map((v) => v.toFixed(3))).size,
        rotRef: null, missing: null, missingErr: null, cycle: null, cycleErr: null,
      };
      const c = add(createLayer('shape', {}), '회전 따라');
      c.transform.rotation.expr = { on: true, src: 'layer("공").rotation * 2' };
      out.rotRef = evalTransform(doc, c.id, 6).rotation;   // 공 회전 60 → 120
      const d = add(createLayer('shape', {}), '없는 참조');
      d.transform.x.value = 7; d.transform.x.expr = { on: true, src: 'layer("없음").x' };
      out.missing = evalTransform(doc, d.id, 0).x;
      out.missingErr = lastExprError(d.id, 'transform.x');
      a.transform.x.expr = { on: true, src: 'layer("따라").x' };   // 공 ↔ 따라 서로 참조
      out.cycle = evalTransform(doc, b.id, 0).x;
      out.cycleErr = lastExprError(b.id, 'transform.x');
      doc.camera.zoom.expr = { on: true, src: '1 + frame / 100' };
      out.zoom = evalCamera(doc, 10).zoom;
      return out;
    });
    expect(r.x).toBe(150);
    expect(r.y6).toBeCloseTo(50, 6);
    expect(r.alphaOff).toBe(1);                 // 꺼진 식은 계산하지 않는다
    expect(r.wSame).toBe(true);                 // 같은 프레임 = 같은 값
    expect(r.wMin).toBeGreaterThanOrEqual(-15);
    expect(r.wMax).toBeLessThanOrEqual(15);
    expect(r.wMoves).toBeGreaterThan(20);
    expect(r.rotRef).toBeCloseTo(120, 6);
    expect(r.missing).toBe(7);                  // 오류면 키프레임 값
    expect(r.missingErr).toBe('"없음" 이름의 레이어가 없습니다');
    expect(r.cycle).toBe(0);
    expect(r.cycleErr).toBe('레이어끼리 서로를 참조하고 있습니다');
    expect(r.zoom).toBeCloseTo(1.1, 10);
  });

  test('렌더: 식으로 만든 값 = 같은 값을 직접 넣은 그림(픽셀 동일), 효과 숫자 파라미터도', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { createRenderEngine } = await import('/src/core/render/frame.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const { effects } = await import('/src/effects/registry.js');
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
      const make = (useExpr) => {
        const doc = createDoc({ width: 200, height: 150, fps: 12, frameCount: 24 });
        const s = createLayer('shape', {}); s.shape = { kind: 'rect', w: 60, h: 40, fill: '#ff8800', stroke: null };
        s.transform.x.value = 100; s.transform.y.value = 75;
        if (useExpr) { s.transform.rotation.expr = { on: true, src: 'frame * 3' }; s.transform.alpha.expr = { on: true, src: '0.5 + 0.25' }; }
        else { s.transform.rotation.value = 30; s.transform.alpha.value = 0.75; }
        doc.layers[s.id] = s; doc.order.push(s.id);
        const fx = createLayer('effect', { effectId: 'vignette' }); fx.params = {}; for (const d of effects.get('vignette').params) fx.params[d.key] = d.default;
        const pd = effects.get('vignette').params.find((p) => p.type === 'float');
        if (useExpr) fx.paramAnim = { [pd.key]: { keys: [], expr: { on: true, src: String(pd.max ?? 1) } } };
        else fx.params[pd.key] = pd.max ?? 1;
        doc.layers[fx.id] = fx; doc.order.push(fx.id);
        return doc;
      };
      const draw = (doc) => { const eng = createRenderEngine({ createCanvas: mk, effects, assets: { getBitmap: () => null, getAnimFrames: () => null } }); const c = mk(200, 150); const x = c.getContext('2d', { willReadFrequently: true }); eng.renderFrame(x, doc, 10); const px = x.getImageData(0, 0, 200, 150).data; eng.dispose(); return px; };
      const a = draw(make(true)), b = draw(make(false));
      let diff = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
      let painted = 0; for (let i = 3; i < a.length; i += 4) if (a[i]) painted++;
      return { diff, painted };
    });
    expect(r.painted).toBeGreaterThan(100);
    expect(r.diff).toBe(0);
  });

  test('명령: setExpr 되돌리기 1건, 효과 파라미터에 Prop 만들기, 지우기 · 파일 왕복 · v11 문서 올리기', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { createStore } = await import('/src/core/doc/store.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const { buildProjectFile, importProjectFile } = await import('/src/core/io/project-file.js');
      const { migrate, CURRENT_VERSION } = await import('/src/core/io/migrate.js');
      const doc = createDoc({ width: 100, height: 100, fps: 12, frameCount: 12 });
      const s = createLayer('shape', {}); doc.layers[s.id] = s; doc.order.push(s.id);
      const fx = createLayer('effect', { effectId: 'vignette' }); doc.layers[fx.id] = fx; doc.order.push(fx.id);
      const store = createStore(doc);
      const d0 = store.undoDepth?.() ?? 0;
      store.apply({ type: 'setExpr', id: s.id, path: 'transform.rotation', expr: { on: true, src: 'time * 90' } });
      const d1 = store.undoDepth?.() ?? 0;
      const after = JSON.stringify(store.get().layers[s.id].transform.rotation.expr);
      store.undo();
      const undone = store.get().layers[s.id].transform.rotation.expr ?? null;
      store.redo();
      store.apply({ type: 'setExpr', id: fx.id, path: 'paramAnim.amount', expr: { on: true, src: '0.3' } });
      const pa = JSON.stringify(store.get().layers[fx.id].paramAnim.amount);
      store.apply({ type: 'setExpr', id: null, path: 'camera.x', expr: { on: true, src: 'frame' } });
      const cam = JSON.stringify(store.get().camera.x.expr);
      // 파일 왕복
      const file = JSON.parse(JSON.stringify(await buildProjectFile(store.get())));
      const { doc: back } = await importProjectFile(file);
      const kept = back.layers[s.id].transform.rotation.expr;
      const keptFx = back.layers[fx.id].paramAnim.amount.expr;
      const keptCam = back.camera.x.expr;
      // 복제: 식을 그대로 가져가고 새 id 를 받는다
      const beforeIds = new Set(Object.keys(store.get().layers));
      store.apply({ type: 'duplicateLayers', ids: [s.id] });
      const dupId = Object.keys(store.get().layers).find((k) => !beforeIds.has(k));
      const dupExpr = dupId ? store.get().layers[dupId].transform.rotation.expr : null;
      // 지우기
      store.apply({ type: 'setExpr', id: s.id, path: 'transform.rotation', expr: null });
      const cleared = 'expr' in store.get().layers[s.id].transform.rotation;
      // 예전(v11) 문서 → 12, 망가진 식 모양은 빠진다
      const old = JSON.parse(JSON.stringify(store.get())); old.version = 11;
      old.layers[s.id].transform.x.expr = { on: true, src: 42 };
      const up = migrate(old);
      return { dupId, dupExpr, d: d1 - d0, after, undone, pa, cam, kept, keptFx, keptCam, cleared, ver: up.version, CURRENT_VERSION, badRemoved: !('expr' in up.layers[s.id].transform.x) };
    });
    expect(r.d).toBe(1);
    expect(r.dupId).toBeTruthy();
    expect(r.dupExpr).toEqual({ on: true, src: 'time * 90' });
    expect(r.after).toBe('{"on":true,"src":"time * 90"}');
    expect(r.undone).toBe(null);
    expect(r.pa).toBe('{"keys":[],"expr":{"on":true,"src":"0.3"}}');
    expect(r.cam).toBe('{"on":true,"src":"frame"}');
    expect(r.kept).toEqual({ on: true, src: 'time * 90' });
    expect(r.keptFx).toEqual({ on: true, src: '0.3' });
    expect(r.keptCam).toEqual({ on: true, src: 'frame' });
    expect(r.cleared).toBe(false);
    expect(r.ver).toBe(13);   // R45: 최신 13
    expect(r.CURRENT_VERSION).toBe(13);
    expect(r.badRemoved).toBe(true);
  });

  test('화면: 회전 옆 "식" → 입력 → 저장, 계산한 값 표시, 틀린 식은 오류 문장', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage));
    const id = await page.evaluate(() => { const id = window.__store.get().order[0]; window.__editorState.set({ selection: [id], f: 4 }); return id; });
    const btn = page.locator('.expr-btn[aria-label="회전 식 편집"]').first();
    await btn.click();
    const panel = page.locator('.expr-panel:not([hidden])').first();
    await expect(panel).toBeVisible();
    await expect(panel.locator('.expr-title')).toHaveText('식 · 회전');
    const ta = panel.locator('textarea.expr-input');
    await ta.fill('foo(');
    await expect(panel.locator('.expr-status')).toHaveClass(/is-error/);
    await ta.fill('frame * 10');
    await expect(panel.locator('.expr-status')).toHaveText('지금 프레임 값: 40');
    await ta.press('Control+Enter');
    const saved = await page.evaluate((i) => window.__store.get().layers[i].transform.rotation.expr, id);
    expect(saved).toEqual({ on: true, src: 'frame * 10' });
    await expect(btn).toHaveClass(/is-on/);
    // 회전 칸이 계산한 값(40)을 보인다
    const shown = await page.locator('.has-expr input').first().inputValue();
    expect(Number(shown)).toBe(40);
    // 끄기 → 키프레임 값으로
    await panel.locator('.expr-on input').uncheck();
    const off = await page.evaluate((i) => window.__store.get().layers[i].transform.rotation.expr.on, id);
    expect(off).toBe(false);
    await expect(btn).toHaveClass(/is-off/);
    expect(errors).toEqual([]);
  });
});
