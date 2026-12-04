// R37 — 박자 찾기(순수 함수)·박자/장면 표시·M/J/K 키·스냅·문서 v11·파일 왕복.
import { test, expect } from './helpers/fixtures.js';

// 브라우저 안 합성 박자 소리(킥 + 엇박 하이햇). 같은 seed 면 같은 소리.
const MAKE_TRACK = `(bpm, offset, sec, sr) => {
  const n = Math.round(sr * sec), d = new Float32Array(n);
  let s = 7; const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  const per = 60 / bpm;
  for (let t = offset; t < sec; t += per) { const i0 = Math.round(t * sr); for (let k = 0; k < 2400 && i0 + k < n; k++) d[i0 + k] += Math.exp(-k / 300) * Math.sin(2 * Math.PI * 80 * k / sr) * 0.8 + Math.exp(-k / 60) * rnd() * 0.5; }
  for (let t = offset + per / 2; t < sec; t += per) { const i0 = Math.round(t * sr); for (let k = 0; k < 600 && i0 + k < n; k++) d[i0 + k] += Math.exp(-k / 80) * rnd() * 0.25; }
  return d;
}`;

test.describe('R37 박자·표시', () => {
  test('박자 찾기: 120·90·128 BPM, 첫 박 오차 20ms 안, 무음은 null', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async (src) => {
      const { detectBeats } = await import('/src/core/audio/beats.js');
      const make = eval(src);
      const out = [];
      for (const [bpm, off] of [[120, 0.25], [90, 0.1], [128, 0.4]]) out.push({ bpm, off, r: detectBeats([make(bpm, off, 15, 48000)], 48000) });
      return { out, silent: detectBeats([new Float32Array(48000 * 5)], 48000), short: detectBeats([make(120, 0, 1, 48000)], 48000) };
    }, MAKE_TRACK);
    for (const { bpm, off, r: d } of r.out) {
      expect(Math.abs(d.bpm - bpm)).toBeLessThan(0.5);
      expect(Math.abs(d.phase - off)).toBeLessThan(0.02);
      expect(d.confidence).toBeGreaterThan(0.5);
    }
    expect(r.silent).toBe(null);
    expect(r.short).toBe(null);
  });

  test('박자 표시는 소리 시작 위치를 따라 움직이고, 마디 머리는 4박마다', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const S = await import('/src/core/audio/schedule.js');
      const doc = { meta: { fps: 10, frameCount: 100 }, assets: { a: { durationMs: 4000 } }, markers: [{ f: 3 }], layers: {} };
      const L = { id: 'x', type: 'audio', assetId: 'a', audio: { start: 0, beat: { bpm: 120, phase: 0.5, on: true } } };
      doc.layers.x = L;
      const a = S.beatMarkers(doc, L).map((m) => m.f);
      L.audio.start = 20;
      const b = S.beatMarkers(doc, L).map((m) => m.f);
      const kinds = S.timelineMarkers(doc).map((m) => m.kind);
      L.audio.beat.on = false;
      const off = S.beatMarkers(doc, L).length;
      return { a, b, kinds, off };
    });
    expect(r.a).toEqual([5, 10, 15, 20, 25, 30, 35]);      // 0.5초부터 0.5초마다, 파일 4초 안
    expect(r.b).toEqual([25, 30, 35, 40, 45, 50, 55]);     // 2초(20프레임) 뒤로
    expect(r.kinds).toEqual(['user', 'bar', 'beat', 'beat', 'beat', 'bar', 'beat', 'beat']);
    expect(r.off).toBe(0);
  });

  test('M 키로 표시 넣기/빼기(되돌리기 1건씩), J·K 로 표시 사이 이동', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__editorState));
    await page.evaluate(() => window.__editorState.set({ f: 4, selection: [] }));
    await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
    await page.keyboard.press('m');
    await page.evaluate(() => window.__editorState.set({ f: 9 }));
    await page.keyboard.press('m');
    expect(await page.evaluate(() => window.__store.get().markers)).toEqual([{ f: 4 }, { f: 9 }]);
    await page.evaluate(() => window.__editorState.set({ f: 0 }));
    await page.keyboard.press('k');
    expect(await page.evaluate(() => window.__editorState.get().f)).toBe(4);
    await page.keyboard.press('k');
    expect(await page.evaluate(() => window.__editorState.get().f)).toBe(9);
    await page.keyboard.press('j');
    expect(await page.evaluate(() => window.__editorState.get().f)).toBe(4);
    await page.keyboard.press('m');   // 4 에 있으니 뺀다
    expect(await page.evaluate(() => window.__store.get().markers)).toEqual([{ f: 9 }]);
    await page.evaluate(() => window.__store.undo());
    expect(await page.evaluate(() => window.__store.get().markers)).toEqual([{ f: 4 }, { f: 9 }]);
  });

  test('문서 v10 → v11: markers 채움·박자 null, 그림 그대로. 잘못된 박자는 null', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const { migrate } = await import('/src/core/io/migrate.js');
      const { createRenderEngine } = await import('/src/core/render/frame.js');
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
      const d = createDoc({ width: 48, height: 48, fps: 12, frameCount: 4 });
      const s = createLayer('shape', {}); s.shape = { kind: 'rect', w: 20, h: 10, fill: '#3366cc', stroke: null }; s.transform.x.value = 24; s.transform.y.value = 24;
      d.layers[s.id] = s; d.order.push(s.id);
      const a = createLayer('audio', { assetId: 'z' }); delete a.audio.beat; d.layers[a.id] = a; d.order.push(a.id);
      const v10 = JSON.parse(JSON.stringify(d)); v10.version = 10; delete v10.markers;
      const bad = JSON.parse(JSON.stringify(v10)); bad.layers[a.id].audio.beat = { bpm: 'x', phase: 1 }; bad.markers = [{ f: 5.4 }, { f: 5 }, { f: -2 }, 'q'];
      const m = migrate(v10), mb = migrate(bad);
      const eng = createRenderEngine({ createCanvas: mk });
      const px = (doc) => { const c = mk(48, 48); eng.renderFrame(c.getContext('2d'), doc, 1, {}); return [...c.getContext('2d').getImageData(0, 0, 48, 48).data].join(','); };
      return { ver: m.version, markers: m.markers, beat: m.layers[a.id].audio.beat, same: px(v10) === px(m), badBeat: mb.layers[a.id].audio.beat, badMarkers: mb.markers };
    });
    expect(r.ver).toBe(13);   // R45: 최신 13
    expect(r.markers).toEqual([]);
    expect(r.beat).toBe(null);
    expect(r.same).toBe(true);
    expect(r.badBeat).toBe(null);
    expect(r.badMarkers).toEqual([{ f: 5 }]);
  });

  test('파일 왕복: 장면 표시·소리 박자가 그대로', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const PF = await import('/src/core/io/project-file.js');
      const d = createDoc({ width: 32, height: 32 });
      d.markers = [{ f: 2 }, { f: 7 }];
      const a = createLayer('audio', {}); a.audio.beat = { bpm: 128.5, phase: 0.31, on: false };
      d.layers[a.id] = a; d.order.push(a.id);
      const back = await PF.importProjectFile(JSON.parse(JSON.stringify(await PF.buildProjectFile(d))));
      return { markers: back.doc.markers, beat: back.doc.layers[a.id].audio.beat };
    });
    expect(r.markers).toEqual([{ f: 2 }, { f: 7 }]);
    expect(r.beat).toEqual({ bpm: 128.5, phase: 0.31, on: false });
  });

  test('속성 "박자 찾기" → BPM 칸·÷2·지우기, 타임라인 표시 생김', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__addAudioFile));
    const file = await page.evaluateHandle((src) => {
      const make = eval(src);
      const sr = 48000, d = make(120, 0.25, 6, sr), n = d.length;
      const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
      const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, Math.round(d[i] * 20000))), true);
      return new File([buf], '박자.wav', { type: 'audio/wav' });
    }, MAKE_TRACK);
    const id = await page.evaluate((f) => window.__addAudioFile(f), file);
    await page.click('.audio-beat-find');
    await page.waitForFunction((id) => !!window.__store.get().layers[id].audio.beat, id);
    const b = await page.evaluate((id) => window.__store.get().layers[id].audio.beat, id);
    expect(Math.abs(b.bpm - 120)).toBeLessThan(0.5);
    await expect(page.locator('.audio-beat-msg')).toContainText('BPM');
    const n = await page.evaluate(async () => (await import('/src/core/audio/schedule.js')).timelineMarkers(window.__store.get()).length);
    expect(n).toBeGreaterThan(3);
    await page.click('.audio-beat-half');
    expect(await page.evaluate((id) => window.__store.get().layers[id].audio.beat.bpm, id)).toBeCloseTo(b.bpm / 2, 3);
    await page.click('.audio-beat-clear');
    expect(await page.evaluate((id) => window.__store.get().layers[id].audio.beat, id)).toBe(null);
  });

  for (const snap of [true, false]) {
    test(`스냅 ${snap ? '켬: 키가 근처 표시(8)에 붙는다' : '끔: 그대로 7'}`, async ({ page }) => {
      await page.goto('/');
      await page.waitForFunction(() => !!(window.__store && window.__editorState));
      const id = await page.evaluate(async (snap) => {
        const { createLayer } = await import('/src/core/doc/schema.js');
        const s = createLayer('shape', { name: '네모' });
        s.shape = { kind: 'rect', w: 40, h: 40, fill: '#ff8800', stroke: null };
        s.transform.x = { value: 100, keys: [{ f: 3, v: 100, ease: 'linear' }, { f: 15, v: 300, ease: 'linear' }] };
        window.__store.apply({ type: 'addLayer', layer: s, index: 0 });
        window.__store.apply({ type: 'setMarkers', markers: [{ f: 8 }] });
        window.__editorState.set({ tlSnap: snap, f: 0, selection: [s.id] });
        return s.id;
      }, snap);
      await page.waitForTimeout(200);
      const row = page.locator('.tl-row', { hasText: '네모' }).first();
      const rb = await row.boundingBox();
      const cb = await page.locator('canvas.track-body-canvas').boundingBox();
      // 트랙 칸 폭 = 캔버스 폭 / 프레임 수(폭 맞춤일 때 가변)
      const pxPerF = await page.evaluate(() => document.querySelector('.track-body-canvas').getBoundingClientRect().width / window.__store.get().meta.frameCount);
      const kx = cb.x + 3 * pxPerF + pxPerF / 2, y = rb.y + rb.height / 2;
      await page.mouse.move(kx, y); await page.mouse.down();
      await page.mouse.move(kx + 2 * pxPerF, y, { steps: 3 });
      await page.mouse.move(kx + 3.6 * pxPerF, y, { steps: 3 });   // 3+4 = 7 → 스냅이면 표시 8
      await page.mouse.up();
      const keys = await page.evaluate((id) => window.__store.get().layers[id].transform.x.keys.map((k) => k.f), id);
      expect(keys).toEqual([snap ? 8 : 7, 15]);
    });
  }
});
