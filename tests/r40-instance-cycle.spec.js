// R40 — 인스턴스 순환 막기. 인스턴스를 자기 마스터(또는 그 안의 그룹)로 옮기면
// 마스터가 자기 자신을 품게 되어 렌더가 끝없이 들어가고, 들어갈 때마다 작업 캔버스를 빌려 메모리가 터졌다.
import { test, expect } from './helpers/fixtures.js';

async function setup(page) {
  await page.goto('/');
  await page.waitForFunction(() => !!(window.__store && window.__stage));
  return page.evaluate(async () => {
    const { createLayer } = await import('/src/core/doc/schema.js');
    const s = window.__store;
    const master = createLayer('group', { name: '마스터', isComponent: true, childOrder: [] });
    const inner  = createLayer('group', { name: '안쪽', childOrder: [] });
    const dot    = createLayer('shape', { name: '점' });
    const inst   = createLayer('instance', { name: '인스턴스', masterId: master.id, overrides: {} });
    const outer  = createLayer('group', { name: '바깥', childOrder: [] });
    s.apply({ type: 'addLayer', layer: master, index: 0 });
    s.apply({ type: 'addLayer', layer: inner, parentId: master.id, index: 0 });
    s.apply({ type: 'addLayer', layer: dot, parentId: inner.id, index: 0 });
    s.apply({ type: 'addLayer', layer: outer, index: 1 });
    s.apply({ type: 'addLayer', layer: inst, parentId: outer.id, index: 0 });
    return { master: master.id, inner: inner.id, inst: inst.id, outer: outer.id };
  });
}

test('[R40-1] 인스턴스를 자기 마스터 안으로 옮기기 → 막힘(문서·되돌리기 변화 없음)', async ({ page }) => {
  const ids = await setup(page);
  const r = await page.evaluate((ids) => {
    const s = window.__store;
    const depth0 = s.undoDepth();
    const p1 = s.apply({ type: 'moveLayer', id: ids.inst, parentId: ids.master, index: 0 });
    const p2 = s.apply({ type: 'moveLayer', id: ids.inst, parentId: ids.inner, index: 0 });
    // 인스턴스를 품은 그룹째로 마스터 안에 넣어도 순환
    const p3 = s.apply({ type: 'moveLayer', id: ids.outer, parentId: ids.inner, index: 0 });
    const d = s.get();
    return {
      patches: [p1.length, p2.length, p3.length],
      depthSame: s.undoDepth() === depth0,
      instParent: d.layers[ids.inst].parentId,
      outerParent: d.layers[ids.outer].parentId ?? null,
      masterKids: d.layers[ids.master].childOrder,
    };
  }, ids);
  expect(r.patches).toEqual([0, 0, 0]);
  expect(r.depthSame).toBe(true);
  expect(r.instParent).toBe(ids.outer);
  expect(r.outerParent).toBe(null);
  expect(r.masterKids).toEqual([ids.inner]);
});

test('[R40-2] 순환이 아닌 이동은 그대로 된다', async ({ page }) => {
  const ids = await setup(page);
  const r = await page.evaluate((ids) => {
    const s = window.__store;
    const p = s.apply({ type: 'moveLayer', id: ids.inst, parentId: null, index: 0 });
    return { n: p.length, parent: s.get().layers[ids.inst].parentId ?? null };
  }, ids);
  expect(r.n).toBeGreaterThan(0);
  expect(r.parent).toBe(null);
});

test('[R40-3] 이미 순환이 든 문서(예전 파일)도 렌더가 끝나고 작업 캔버스를 돌려준다', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => !!(window.__store && window.__stage));
  const r = await page.evaluate(async () => {
    const { createLayer, createDoc } = await import('/src/core/doc/schema.js');
    const { createRenderEngine } = await import('/src/core/render/frame.js');
    const doc = createDoc();
    const g = createLayer('group', { name: 'G', childOrder: [] });
    const i = createLayer('instance', { name: 'I', masterId: g.id, overrides: {}, parentId: g.id });
    const dot = createLayer('shape', { name: '점', parentId: g.id });
    g.childOrder = [dot.id, i.id];
    doc.layers[g.id] = g; doc.layers[i.id] = i; doc.layers[dot.id] = dot;
    doc.order = [g.id];
    // 자기 자신을 가리개로 쓰는 그룹
    const h = createLayer('group', { name: 'H', childOrder: [] });
    h.mask = { sourceId: h.id, mode: 'alpha' };
    doc.layers[h.id] = h; doc.order.push(h.id);
    const made = [];
    const eng = createRenderEngine({ createCanvas: (w, hh) => { const c = new OffscreenCanvas(w, hh); made.push(c); return c; } });
    const out = new OffscreenCanvas(doc.meta.width, doc.meta.height);
    const warn = console.warn; let warned = 0; console.warn = () => { warned++; };
    try { eng.renderFrame(out.getContext('2d'), doc, 0); } finally { console.warn = warn; }
    return { made: made.length, warned };
  });
  expect(r.warned).toBe(0);        // 레이어를 오류로 건너뛰지 않고(스택 넘침 없음) 그림
  expect(r.made).toBeLessThan(10); // 들어갈 때마다 캔버스를 새로 빌리지 않음
});

test('[R40-4] 깨진 파일: 어디에도 안 담긴 레이어는 지우지 않고 담는다', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => !!window.__store);
  const r = await page.evaluate(async () => {
    const { normalizeDoc } = await import('/src/core/io/migrate.js');
    const d = normalizeDoc({ version: 9, meta: {}, order: ['g'], layers: {
      g: { id: 'g', type: 'group', childOrder: [] },
      a: { id: 'a', type: 'shape', parentId: 'g' },              // 부모는 있는데 childOrder 에 없음
      b: { id: 'b', type: 'shape', parentId: 'a' },              // 부모가 그룹이 아님
      c: { id: 'c', type: 'group', parentId: 'c', childOrder: [] }, // 자기 자신이 부모
    } });
    return { order: d.order, g: d.layers.g.childOrder, b: d.layers.b.parentId, c: d.layers.c.parentId };
  });
  expect(r).toEqual({ order: ['g', 'b', 'c'], g: ['a'], b: null, c: null });
});

test('[R40-5] 타임라인: 인스턴스를 품은 그룹을 마스터 행 위로 끌어도 들어가지 않는다', async ({ page }) => {
  const ids = await setup(page);
  const outerRow  = page.locator(`.tl-row[data-kind="layer"][data-id="${ids.outer}"]`);
  const masterRow = page.locator(`.tl-row[data-kind="layer"][data-id="${ids.master}"]`);
  await expect(outerRow).toBeVisible();
  await expect(masterRow).toBeVisible();
  const a = await outerRow.boundingBox();
  const b = await masterRow.boundingBox();
  await page.mouse.move(a.x + 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 10 });
  // 가운데에 올려도 "안으로 넣기" 표시가 뜨지 않는다
  const marked = await page.evaluate(() => document.querySelectorAll('.tl-row-drop-into').length);
  await page.mouse.up();
  const parent = await page.evaluate((id) => window.__store.get().layers[id].parentId ?? null, ids.outer);
  expect(marked).toBe(0);
  expect(parent).toBe(null);
});
