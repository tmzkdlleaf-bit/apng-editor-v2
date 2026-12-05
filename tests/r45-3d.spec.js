// R45 — 3D 레이어 기본: 원근 그리기(CPU 기준), 0 이면 2D 와 픽셀 동일, 명령·되돌리기, 파일 왕복·버전, 식, 화면.
import { test, expect } from '@playwright/test';

// 페이지 안: 도형 하나(가운데 200×120 주황) 문서를 3D 값으로 그려 칠해진 범위를 잰다.
const SETUP = `async () => {
  const { createRenderEngine } = await import('/src/core/render/frame.js');
  const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  const makeDoc = (t3, extra = {}) => {
    const doc = createDoc({ width: 400, height: 300, fps: 12, frameCount: 12 });
    const s = createLayer('shape', {}); s.shape = { kind: 'rect', w: 200, h: 120, fill: '#ff8800', stroke: null };
    s.transform.x.value = 200; s.transform.y.value = 150;
    if (t3) { s.threeD = t3.on !== false; s.transform.z = { value: t3.z ?? 0, keys: [] }; s.transform.rotationX = { value: t3.rx ?? 0, keys: [] }; s.transform.rotationY = { value: t3.ry ?? 0, keys: [] }; }
    Object.assign(s, extra);
    doc.layers[s.id] = s; doc.order.push(s.id);
    return { doc, s };
  };
  const draw = (doc, f = 0, opts = {}, renderer = 'cpu', W = 400, H = 300) => {
    const eng = createRenderEngine({ createCanvas: mk, assets: { getBitmap: () => null, getAnimFrames: () => null }, renderer });
    const c = mk(W, H); const x = c.getContext('2d', { willReadFrequently: true });
    eng.renderFrame(x, doc, f, opts);
    const d = x.getImageData(0, 0, W, H).data; eng.dispose();
    return d;
  };
  const measure = (d, W = 400, H = 300) => {
    let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, n = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 128) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const col = (cx) => { let k = 0; for (let y = 0; y < H; y++) if (d[(y * W + cx) * 4 + 3] > 128) k++; return k; };
    const row = (cy) => { let k = 0; for (let x = 0; x < W; x++) if (d[(cy * W + x) * 4 + 3] > 128) k++; return k; };
    return { box: [x0, y0, x1, y1], n, left: n ? col(x0 + 2) : 0, right: n ? col(x1 - 2) : 0, top: n ? row(y0 + 2) : 0, bottom: n ? row(y1 - 2) : 0 };
  };
  const same = (a, b) => { let k = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) k++; return k; };
  return { makeDoc, draw, measure, same, createLayer };
}`;

test.describe('R45 3D 레이어', () => {
  test('원근: 0 이면 2D 와 같음, Y 회전은 사다리꼴(오른쪽이 뒤로), X 회전은 위가 좁아짐, 깊이는 크기', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const flat = S.draw(S.makeDoc(null).doc);
      const out = {
        zeroDiff: S.same(flat, S.draw(S.makeDoc({}).doc)),
        offDiff: S.same(flat, S.draw(S.makeDoc({ on: false, ry: 60, z: 300 }).doc)),   // 스위치 끄면 값 무시
        flat: S.measure(flat),
        ry: S.measure(S.draw(S.makeDoc({ ry: 45 }).doc)),
        rx: S.measure(S.draw(S.makeDoc({ rx: 45 }).doc)),
        zFar: S.measure(S.draw(S.makeDoc({ z: 555 }).doc)),
        zNear: S.measure(S.draw(S.makeDoc({ z: -200 }).doc)),
        behind: S.measure(S.draw(S.makeDoc({ z: -2000 }).doc)),                         // 카메라 뒤 → 안 보임
        ry90: S.measure(S.draw(S.makeDoc({ ry: 90 }).doc)),                             // 옆에서 보면 거의 안 보임
      };
      return out;
    }, SETUP);
    expect(r.zeroDiff).toBe(0);
    expect(r.offDiff).toBe(0);
    expect(r.flat.box).toEqual([100, 90, 299, 209]);
    // Y 45°: 왼쪽 변이 오른쪽 변보다 길다(오른쪽이 멀어짐), 가로 폭은 줄어든다
    expect(r.ry.left).toBeGreaterThan(r.ry.right + 20);
    expect(r.ry.box[2] - r.ry.box[0]).toBeLessThan(200);
    // X 45°: 아래 변이 위 변보다 길다(위가 멀어짐), 세로 높이는 줄어든다
    expect(r.rx.bottom).toBeGreaterThan(r.rx.top + 10);
    expect(r.rx.box[3] - r.rx.box[1]).toBeLessThan(120);
    // 깊이 = 초점 거리(400×1.3889 ≈ 555.6)만큼 멀면 절반 크기, 가까우면 커짐 — 가운데 기준
    expect(Math.abs((r.zFar.box[2] - r.zFar.box[0] + 1) - 100)).toBeLessThanOrEqual(2);
    expect(r.zNear.box[2] - r.zNear.box[0]).toBeGreaterThan(260);
    expect(r.behind.n).toBe(0);
    expect(r.ry90.n).toBeLessThan(400);
  });

  test('결정론·루프·미리보기 배율: 같은 프레임 같은 픽셀, 첫·끝 프레임 같음, 절반 배율은 절반 크기', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const { doc, s } = S.makeDoc({ ry: 0 });
      s.transform.rotationY.keys = [{ f: 0, v: 0, ease: 'linear' }, { f: 6, v: 70, ease: 'linear' }, { f: 12, v: 0, ease: 'linear' }];
      const a = S.draw(doc, 4), b = S.draw(doc, 4);
      const f0 = S.draw(doc, 0), f12 = S.draw(doc, 12);
      const half = S.measure(S.draw(doc, 4, { scale: 0.5 }, 'cpu', 200, 150), 200, 150);
      const full = S.measure(a);
      return { rep: S.same(a, b), loop: S.same(f0, f12), fullW: full.box[2] - full.box[0], halfW: half.box[2] - half.box[0] };
    }, SETUP);
    expect(r.rep).toBe(0);
    expect(r.loop).toBe(0);
    expect(Math.abs(r.halfW * 2 - r.fullW)).toBeLessThanOrEqual(3);
  });

  test('GPU 미리보기에서도 같은 그림(허용 기준 안)', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const { doc } = S.makeDoc({ ry: 35, rx: -20, z: 80 });
      const bg = S.createLayer('shape', {}); bg.shape = { kind: 'rect', w: 400, h: 300, fill: '#224466', stroke: null }; bg.transform.x.value = 200; bg.transform.y.value = 150;
      doc.layers[bg.id] = bg; doc.order.unshift(bg.id);
      const c = S.draw(doc, 0, {}, 'cpu'), g = S.draw(doc, 0, {}, 'gpu');
      let mx = 0, sum = 0; for (let i = 0; i < c.length; i++) { const e = Math.abs(c[i] - g[i]); mx = Math.max(mx, e); sum += e; }
      return { mx, mean: sum / c.length };
    }, SETUP);
    expect(r.mx).toBeLessThanOrEqual(3);
    expect(r.mean).toBeLessThanOrEqual(0.5);
  });

  test('식: Y 회전에 식을 넣으면 같은 값을 직접 넣은 것과 같은 그림', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (setup) => {
      const S = await eval(setup)();
      const a = S.makeDoc({ ry: 0 }); a.s.transform.rotationY.expr = { on: true, src: 'frame * 10' };
      const b = S.makeDoc({ ry: 30 });
      return S.same(S.draw(a.doc, 3), S.draw(b.doc, 3));
    }, SETUP);
    expect(r).toBe(0);
  });

  test('명령 set3D: 그림 종류만, 값 만들기, 되돌리기 1건 · 파일 왕복 · v12 → v13', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { createStore } = await import('/src/core/doc/store.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const { buildProjectFile, importProjectFile } = await import('/src/core/io/project-file.js');
      const { migrate, CURRENT_VERSION } = await import('/src/core/io/migrate.js');
      const doc = createDoc({ width: 100, height: 100, fps: 12, frameCount: 12 });
      const s = createLayer('shape', {}); doc.layers[s.id] = s; doc.order.push(s.id);
      const g = createLayer('group', {}); doc.layers[g.id] = g; doc.order.push(g.id);
      const store = createStore(doc);
      const d0 = store.undoDepth();
      store.apply({ type: 'set3D', ids: [s.id, g.id], on: true });
      const d1 = store.undoDepth();
      const L = store.get().layers;
      const made = { on: L[s.id].threeD, z: L[s.id].transform.z, rx: L[s.id].transform.rotationX, ry: L[s.id].transform.rotationY, group: L[g.id].threeD ?? null };
      store.apply({ type: 'setProp', id: s.id, path: 'transform.rotationY', value: 25 });
      store.apply({ type: 'set3D', ids: [s.id], on: false });
      const offKeeps = store.get().layers[s.id].transform.rotationY.value;
      store.apply({ type: 'set3D', ids: [s.id], on: true });
      const file = JSON.parse(JSON.stringify(await buildProjectFile(store.get())));
      const { doc: back } = await importProjectFile(file);
      const old = JSON.parse(JSON.stringify(store.get())); old.version = 12;
      const up = migrate(old);
      store.undo(); store.undo(); store.undo(); store.undo();
      return { d: d1 - d0, made, offKeeps, back: { on: back.layers[s.id].threeD, ry: back.layers[s.id].transform.rotationY.value }, ver: up.version, cur: CURRENT_VERSION, upRy: up.layers[s.id].transform.rotationY.value, undone: store.get().layers[s.id].threeD ?? false };
    });
    expect(r.d).toBe(1);
    expect(r.made).toEqual({ on: true, z: { value: 0, keys: [] }, rx: { value: 0, keys: [] }, ry: { value: 0, keys: [] }, group: true });   // R47: 그룹도 3D 를 켤 수 있다
    expect(r.offKeeps).toBe(25);
    expect(r.back).toEqual({ on: true, ry: 25 });
    expect(r.ver).toBe(16);
    expect(r.cur).toBe(16);
    expect(r.upRy).toBe(25);
    expect(r.undone).toBe(false);
  });

  test('화면: 도형을 고르면 3D 섹션 → 켜면 깊이·X·Y 회전 칸, 값 바꾸기', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage));
    const id = await page.evaluate(() => { const st = window.__store.get(); const id = st.order.find((k) => st.layers[k].type === 'image'); window.__editorState.set({ selection: [id], f: 0 }); return id; });
    const sec = page.locator('.inspector-section', { has: page.locator('.inspector-section-title', { hasText: /^3D$/ }) });
    await expect(sec).toBeVisible();
    await sec.locator('.three-d-switch', { hasText: '3D 레이어' }).locator('input').check();   // R49: 재질 스위치와 구별
    expect(await page.evaluate((i) => window.__store.get().layers[i].threeD, id)).toBe(true);
    const yField = sec.locator('.num-field', { hasText: 'Y 회전' }).locator('input');
    await yField.fill('40');
    await yField.press('Enter');
    expect(await page.evaluate((i) => window.__store.get().layers[i].transform.rotationY.value, id)).toBe(40);
    // 효과 레이어를 고르면 3D 섹션은 숨는다
    await page.evaluate(() => { const st = window.__store.get(); const e = st.order.find((k) => st.layers[k].type === 'effect'); window.__editorState.set({ selection: [e] }); });
    await expect(sec).toBeHidden();
    expect(errors).toEqual([]);
  });
});
