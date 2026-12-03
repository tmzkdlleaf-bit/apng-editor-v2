// R34d — 작업 캔버스 풀 메모리 정리: 오래 안 쓴 크기를 놓고, 버리는 캔버스는 크기 0 으로 메모리를 바로 놓는다.
//   결과 그림은 정리 전후로 같아야 한다.
import { test, expect } from '@playwright/test';

test.describe('R34d 풀 메모리 정리', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/'); });

  test('오래 안 쓴 크기는 tick 이 쌓이면 놓고, 놓은 캔버스는 크기 0', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const { createPool } = await import('/src/core/render/pool.js');
      const made = [];
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; made.push(c); return c; };
      const pool = createPool(mk, undefined, { idleTicks: 3 });
      const a = pool.borrow(100, 50); pool.release(a);   // 크기 A
      const b = pool.borrow(64, 64);  pool.release(b);   // 크기 B
      const before = { slots: pool.getSlotCount(), px: pool.getTotalPx() };
      // B 만 계속 쓰고 A 는 안 쓴다
      for (let i = 0; i < 5; i++) { const c = pool.borrow(64, 64); pool.release(c); pool.tick(); }
      const after = { slots: pool.getSlotCount(), px: pool.getTotalPx(), freed: pool.getFreedCount(), aSize: [a.width, a.height], bSize: [b.width, b.height] };
      // 놓은 캔버스가 뒤늦게 돌아와도 받지 않는다
      pool.release(a);
      const afterLate = { slots: pool.getSlotCount(), px: pool.getTotalPx() };
      pool.clear();
      return { before, after, afterLate, cleared: { slots: pool.getSlotCount(), px: pool.getTotalPx(), bSize: [b.width, b.height] } };
    });
    expect(r.before.slots).toBe(2);
    expect(r.after.slots).toBe(1);                 // A 정리됨
    expect(r.after.px).toBe(64 * 64);
    expect(r.after.freed).toBe(1);
    expect(r.after.aSize).toEqual([0, 0]);         // 메모리 바로 놓음
    expect(r.after.bSize).toEqual([64, 64]);       // 쓰는 크기는 그대로
    expect(r.afterLate).toEqual({ slots: 1, px: 64 * 64 });
    expect(r.cleared.slots).toBe(0);
    expect(r.cleared.px).toBe(0);
    expect(r.cleared.bSize).toEqual([0, 0]);
  });

  test('상한을 넘어 버리는 캔버스도 크기 0 으로 놓는다', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const { createPool } = await import('/src/core/render/pool.js');
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
      const pool = createPool(mk, 100 * 100, { idleTicks: 0 }); // 상한 1만 px
      const a = pool.borrow(100, 100), b = pool.borrow(100, 100);
      pool.release(a); pool.release(b);              // 2만 px → 하나 버림
      return { px: pool.getTotalPx(), freed: pool.getFreedCount(), zeroed: [a, b].filter((c) => c.width === 0).length };
    });
    expect(r.px).toBe(100 * 100);
    expect(r.freed).toBe(1);
    expect(r.zeroed).toBe(1);
  });

  test('엔진: 효과를 바꿔 가며 그려도 풀이 지금 장면 크기로 줄고, 그림은 정리 전후 같다', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const { createRenderEngine } = await import('/src/core/render/frame.js');
      const { effects } = await import('/src/effects/registry.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
      const docOf = (id) => {
        const doc = createDoc({ width: 320, height: 240, fps: 12, frameCount: 24 });
        const fx = createLayer('effect', { name: 'fx', effectId: id });
        fx.params = {}; for (const d of (effects.get(id).params ?? [])) fx.params[d.key] = d.default;
        doc.layers[fx.id] = fx; doc.order.push(fx.id);
        return doc;
      };
      const eng = createRenderEngine({ createCanvas: mk, effects });
      const cv = mk(320, 240); const cx = cv.getContext('2d');
      const snap = () => cx.getImageData(0, 0, 320, 240).data.slice();
      const docB = docOf('bloom');
      eng.renderFrame(cx, docB, 3, {}); const first = snap();
      // 여러 효과로 풀을 채운다
      for (const id of ['flame', 'smoke', 'drop-shadow', 'glitch', 'mosaic', 'chromatic']) eng.renderFrame(cx, docOf(id), 3, {});
      const fullPx = eng.pool.getTotalPx();
      // 같은 장면(bloom)만 오래 그린다 → 다른 효과가 쓰던 크기는 정리
      for (let i = 0; i < 130; i++) eng.renderFrame(cx, docB, i % 24, {});
      const trimmedPx = eng.pool.getTotalPx();
      cx.clearRect(0, 0, 320, 240); eng.renderFrame(cx, docB, 3, {}); const again = snap();
      let same = true; for (let i = 0; i < first.length; i++) if (first[i] !== again[i]) { same = false; break; }
      eng.dispose();
      const afterDispose = eng.pool.getTotalPx();
      // dispose 뒤에도 다시 그릴 수 있다
      cx.clearRect(0, 0, 320, 240); eng.renderFrame(cx, docB, 3, {}); const reborn = snap();
      let same2 = true; for (let i = 0; i < first.length; i++) if (first[i] !== reborn[i]) { same2 = false; break; }
      return { fullPx, trimmedPx, same, afterDispose, same2 };
    });
    expect(r.trimmedPx).toBeLessThan(r.fullPx);
    expect(r.same).toBe(true);
    expect(r.afterDispose).toBe(0);
    expect(r.same2).toBe(true);
  });
});
