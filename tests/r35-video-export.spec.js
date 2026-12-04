// R35 — MP4(H.264) 영상 내보내기: 파일 구조, 길이·크기, 그림이 실제로 담겼는지(다시 풀어 색 확인), 짝수 크기, 핑퐁, 취소.
import { test, expect } from '@playwright/test';

test.describe('R35 영상 내보내기', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/'); });

  test('MP4 를 만들고 다시 풀면 프레임 수·크기·색이 맞다', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const { exportVideo, isVideoExportSupported, estimateVideoBytes } = await import('/src/export/video.js');
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const { effects } = await import('/src/effects/registry.js');
      if (!(await isVideoExportSupported())) return { skip: true };
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
      // 앞 절반은 빨강 배경, 뒤 절반은 파랑 도형이 화면을 덮는다 — 압축 뒤에도 색으로 구분된다.
      const doc = createDoc({ width: 321, height: 241, fps: 10, frameCount: 20 });
      doc.meta.background = { type: 'solid', color: '#ff0000' };
      const shp = createLayer('shape', { name: 'b' });
      shp.shape = { kind: 'rect', w: 400, h: 300, fill: '#0000ff', stroke: null };
      shp.transform.x.value = 160; shp.transform.y.value = 120;
      shp.transform.alpha = { value: 0, keys: [{ f: 0, v: 0, ease: 'hold' }, { f: 10, v: 1, ease: 'hold' }] };
      doc.layers[shp.id] = shp; doc.order.push(shp.id);
      const prog = [];
      const res = await exportVideo(doc, { createCanvas: mk, effects, name: '시험', onProgress: (p) => prog.push(p.phase) });
      const head = new Uint8Array(await res.blob.slice(0, 12).arrayBuffer());
      const ftyp = String.fromCharCode(...head.slice(4, 8));
      // 풀기: 재생기로 열어 길이와 두 시점의 색을 읽는다.
      const url = URL.createObjectURL(res.blob);
      const v = document.createElement('video'); v.muted = true; v.src = url;
      const canPlay = v.canPlayType('video/mp4; codecs="avc1.640028"');
      let decoded = null;
      if (canPlay) {
        await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('재생기 열기 실패')); });
        const read = async (t) => {
          v.currentTime = t; await new Promise((ok) => { v.onseeked = ok; });
          const c = mk(v.videoWidth, v.videoHeight); const x = c.getContext('2d'); x.drawImage(v, 0, 0);
          return [...x.getImageData(160, 120, 1, 1).data].slice(0, 3);
        };
        decoded = { w: v.videoWidth, h: v.videoHeight, dur: v.duration, early: await read(0.2), late: await read(1.6) };
      }
      URL.revokeObjectURL(url);
      return { ftyp, bytes: res.bytes, w: res.width, h: res.height, frames: res.frameCount, durationMs: res.durationMs,
        codec: res.settings.codec, phases: [...new Set(prog)], canPlay, decoded,
        est: estimateVideoBytes(doc, {}) };
    });
    test.skip(!!r.skip, '이 환경은 H.264 압축 미지원');
    expect(r.ftyp).toBe('ftyp');
    expect(r.w).toBe(322);              // 321 → 짝수로 올림
    expect(r.h).toBe(242);
    expect(r.frames).toBe(20);
    expect(r.durationMs).toBe(2000);
    expect(r.codec).toMatch(/^avc1\./);
    expect(r.phases).toEqual(['video', 'finish']);   // 소리 없으면 audio 단계 없음
    expect(r.bytes).toBeGreaterThan(500);
    expect(r.est).toBeGreaterThan(0);
    if (r.canPlay) {
      expect(r.decoded.w).toBe(322);
      expect(r.decoded.h).toBe(242);
      expect(Math.abs(r.decoded.dur - 2)).toBeLessThan(0.15);
      const [er, , eb] = r.decoded.early, [lr, , lb] = r.decoded.late;
      expect(er).toBeGreaterThan(200); expect(eb).toBeLessThan(60);   // 빨강
      expect(lb).toBeGreaterThan(200); expect(lr).toBeLessThan(60);   // 파랑
    }
  });

  test('핑퐁은 앞뒤로 펼치고, 취소하면 AbortError', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const { exportVideo, isVideoExportSupported } = await import('/src/export/video.js');
      const { createDoc } = await import('/src/core/doc/schema.js');
      if (!(await isVideoExportSupported())) return { skip: true };
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
      const doc = createDoc({ width: 64, height: 64, fps: 12, frameCount: 6 });
      const pp = await exportVideo(doc, { createCanvas: mk, playback: 'pingpong' });
      const ac = new AbortController();
      let err = null;
      try { await exportVideo(createDoc({ width: 64, height: 64, fps: 12, frameCount: 200 }), { createCanvas: mk, signal: ac.signal, onProgress: (p) => { if (p.done === 5) ac.abort(); } }); }
      catch (e) { err = e.name; }
      return { ppFrames: pp.frameCount, err };
    });
    test.skip(!!r.skip, '이 환경은 H.264 압축 미지원');
    expect(r.ppFrames).toBe(10);   // 0..5, 4..1
    expect(r.err).toBe('AbortError');
  });

  test('예상 용량은 크기·fps·화질에 비례', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const { estimateVideoBytes, videoBitrate } = await import('/src/export/video.js');
      const { createDoc } = await import('/src/core/doc/schema.js');
      const doc = createDoc({ width: 1920, height: 1080, fps: 30, frameCount: 1800 });
      return {
        br: videoBitrate(1920, 1080, 30, 'normal'),
        n: estimateVideoBytes(doc, { quality: 'normal' }), h: estimateVideoBytes(doc, { quality: 'high' }), l: estimateVideoBytes(doc, { quality: 'low' }),
      };
    });
    expect(r.br).toBe(7464960);                        // 1920×1080×30×0.12
    expect(r.n).toBe(Math.round(7464960 * 60 / 8));    // 60초
    expect(r.h).toBeGreaterThan(r.n);
    expect(r.l).toBeLessThan(r.n);
  });
});
