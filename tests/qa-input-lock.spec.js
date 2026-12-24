import { test, expect } from './helpers/fixtures.js';

// 값 칸에서 오류가 나거나 손을 놓친 뒤 begin 이 열린 채 남으면 그 뒤 모든 편집이 막힌다.
//   그 상태로 가는 길을 하나씩 막았는지 지킨다.

async function withFx(page, effectId) {
  await page.goto('/');
  await page.waitForFunction(() => window.__store && window.__editorState);
  return page.evaluate(async (effectId) => {
    const { createLayer } = await import('/src/core/doc/schema.js');
    const s = window.__store, l = createLayer('shape');
    s.apply({ type: 'addLayer', layer: l });
    if (effectId) s.apply({ type: 'addFx', id: l.id, effectId });
    window.__editorState.set({ selection: [l.id], f: 5 });
    return l.id;
  }, effectId);
}
const locked = (page) => page.evaluate(() => {
  try { window.__store.apply({ type: 'setMeta', patch: { fps: 13 } }); return false; } catch (e) { return e.message; }
});

test('화면 카메라에 키가 있을 때 값을 입력하면 지금 프레임에 키로 들어가고 편집이 막히지 않는다', async ({ page }) => {
  await withFx(page);
  await page.evaluate(() => {
    window.__store.apply({ type: 'setCameraProp', prop: 'x', value: 0, f: 0 });
    window.__editorState.set({ selection: [], autoKey: false, f: 7, cameraActive: true });
  });
  const sec = page.locator('.num-field:visible', { has: page.locator('.kf-diamond') });
  const n = await sec.count(); expect(n).toBeGreaterThan(0);
  let done = false;
  for (let i = 0; i < n && !done; i++) {
    const inp = sec.nth(i).locator('.num-input'); await inp.fill('42'); await inp.press('Enter');
    done = await page.evaluate(() => window.__store.get().camera.x.keys.some((k) => k.f === 7 && k.v === 42));
    if (await locked(page)) break;
  }
  expect(await locked(page)).toBe(false);
  expect(done).toBe(true);
});

async function controls(page, which, body) {
  await page.goto('/'); await page.waitForFunction(() => window.__store);
  return page.evaluate(async ([which, body]) => {
    const { createSliderField } = await import('/src/ui/controls/slider-field.js');
    const { createNumberField } = await import('/src/ui/controls/number-field.js');
    const s = window.__store, log = [];
    const mk = which === 'slider' ? createSliderField : createNumberField;
    const o = { min: 0, max: 100, step: 1, value: 10, label: '시험',
      onBegin() { log.push('begin'); s.begin('시험'); }, onChange(v) { log.push(v); if (window.__boom) throw new Error('boom'); s.preview({ type: 'setMeta', patch: { fps: v } }); },
      onCommit() { log.push('commit'); s.commit(); }, onCancel() { log.push('cancel'); s.cancel(); } };
    const c = mk(o); document.body.appendChild(c.el);
    await new Function('c', 's', 'log', `return (async()=>{${body}})()`)(c, s, log).catch(() => {});
    window.__boom = false;
    let lock = false; try { s.apply({ type: 'setMeta', patch: { frameCount: 30 } }); } catch (e) { lock = e.message; }
    return { log, lock, fps: s.get().meta.fps };
  }, [which, body]);
}

test('슬라이더를 화살표 키로 움직여도 값이 들어간다', async ({ page }) => {
  const r = await controls(page, 'slider', `const e=c.el.querySelector('input[type=range]'); e.value='20'; e.dispatchEvent(new Event('input',{bubbles:true}));`);
  expect(r.fps).toBe(20); expect(r.lock).toBe(false);
});

test('슬라이더를 끌다 손을 놓치면(pointercancel) 편집이 막히지 않는다', async ({ page }) => {
  const r = await controls(page, 'slider', `const e=c.el.querySelector('input[type=range]'); e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0})); e.value='33'; e.dispatchEvent(new Event('input')); e.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true}));`);
  expect(r.lock).toBe(false); expect(r.fps).toBe(33);
});

test('슬라이더를 오른쪽 단추로 눌러도 편집이 막히지 않는다', async ({ page }) => {
  const r = await controls(page, 'slider', `const e=c.el.querySelector('input[type=range]'); e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:2}));`);
  expect(r.lock).toBe(false);
});

test('숫자 칸 처리 중 오류가 나도 묶음을 닫아 다음 편집이 된다', async ({ page, allowConsoleErrors }) => {
  allowConsoleErrors(/boom/);
  const r = await controls(page, 'number', `window.__boom=true; const e=c.el.querySelector('.num-input'); e.value='50'; e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));`);
  expect(r.lock).toBe(false); expect(r.log).toContain('cancel');
});

test('숫자 칸 이름을 끌다 손을 놓치면(pointercancel) 편집이 막히지 않는다', async ({ page }) => {
  const r = await controls(page, 'number', `const l=c.el.querySelector('.num-label'); l.setPointerCapture=()=>{}; l.releasePointerCapture=()=>{}; const p=(t,x)=>l.dispatchEvent(new PointerEvent(t,{bubbles:true,button:0,clientX:x,pointerId:1})); p('pointerdown',0); p('pointermove',10); p('pointermove',20); p('pointercancel',20);`);
  expect(r.log).toContain('begin'); expect(r.lock).toBe(false);
});

test('효과의 색을 고르며 여러 번 움직여도 오류가 없다', async ({ page }) => {
  await withFx(page);
  await page.evaluate(async () => {
    const { createLayer } = await import('/src/core/doc/schema.js');
    const s = window.__store, e = createLayer('effect', { effectId: 'aura' });
    s.apply({ type: 'addLayer', layer: e }); window.__editorState.set({ selection: [e.id] });
    window.__fxId = e.id;
  });
  await page.waitForTimeout(300);
  const col = await page.evaluate(() => {
    for (const f of [...document.querySelectorAll('.color-field')].filter((x) => x.offsetParent)) {
      const el = f.querySelector('input[type=color]'); if (!el) continue;
      for (const v of ['#ff0000', '#00ff00', '#0000ff']) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const l = window.__store.get().layers[window.__fxId]; return JSON.stringify([l.params, l.fx]);
  });
  expect(col.toLowerCase()).toContain('#0000ff');
  expect(await locked(page)).toBe(false);
});

test('인스턴스 자식의 투명도는 숫자로 입력해도 반영된다', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => window.__store);
  const ids = await page.evaluate(async () => {
    const { createLayer } = await import('/src/core/doc/schema.js');
    const s = window.__store, a = createLayer('shape'), g = createLayer('group'), i = createLayer('instance');
    s.apply({ type: 'addLayer', layer: g }); s.apply({ type: 'addLayer', layer: a, parentId: g.id });
    s.apply({ type: 'addLayer', layer: { ...i, masterId: g.id } });
    window.__editorState.set({ selection: [i.id] });
    return { a: a.id, i: i.id };
  });
  const f = page.locator('.slider-field:visible', { hasText: '투명도' }).last();
  await f.locator('.num-input').fill('40'); await f.locator('.num-input').press('Enter');
  const op = await page.evaluate(({ a, i }) => window.__store.get().layers[i].overrides?.[a]?.opacity, ids);
  expect(op).toBeCloseTo(0.4);
});
