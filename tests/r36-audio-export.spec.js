// R36 — 소리 레이어 → MP4 소리 트랙. 섞은 결과를 다시 풀어 "시작 위치·크기·끄기"가 맞는지 본다.
import { test, expect } from '@playwright/test';

test.describe('R36 소리 내보내기', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/'); });

  // 공통: 1초 길이 440Hz 사인파 AudioBuffer + 문서(10fps·30프레임=3초)에 소리 레이어(1초=10프레임에서 시작)
  async function setup(page) {
    await page.evaluate(async () => {
      const { createDoc, createLayer } = await import('/src/core/doc/schema.js');
      const sr = 48000, n = sr;   // 1초
      const ctx = new OfflineAudioContext(1, n, sr);
      const buf = ctx.createBuffer(1, n, sr);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / sr);
      const doc = createDoc({ width: 64, height: 64, fps: 10, frameCount: 30 });
      doc.assets = { ast_tone: { name: '삐', type: 'audio/wav', durationMs: 1000, bytes: 0, width: 0, height: 0 } };
      const a = createLayer('audio', { name: '삐', assetId: 'ast_tone' });
      a.audio.start = 10;
      doc.layers[a.id] = a; doc.order.push(a.id);
      window.__t = { buf, doc, aid: a.id };
    });
  }

  test('섞기: 1초 전은 조용, 1~2초는 소리, 2초 뒤는 조용. 크기 0.5 면 절반', async ({ page }) => {
    await setup(page);
    const r = await page.evaluate(async () => {
      const { mixDocAudio } = await import('/src/export/audio-mix.js');
      const { buf, doc, aid } = window.__t;
      const get = () => buf;
      const m1 = await mixDocAudio(doc, get, { durationSec: 3 });
      const c = m1.getChannelData(0), sr = m1.sampleRate;
      const rms = (s, e) => { s = Math.floor(s); e = Math.floor(e); let q = 0; for (let i = s; i < e; i++) q += c[i] * c[i]; return Math.sqrt(q / (e - s)); };
      const a = { before: rms(0, sr * 0.9), mid: rms(sr * 1.1, sr * 1.9), after: rms(sr * 2.1, sr * 2.9), len: m1.length };
      doc.layers[aid].audio.volume = { value: 0.5 };
      const m2 = await mixDocAudio(doc, get, { durationSec: 3 });
      const c2 = m2.getChannelData(0); let q = 0; for (let i = Math.floor(sr * 1.1); i < Math.floor(sr * 1.9); i++) q += c2[i] * c2[i];
      const half = Math.sqrt(q / (sr * 0.8));
      doc.layers[aid].audio.muted = true;
      const m3 = await mixDocAudio(doc, get, { durationSec: 3 });
      doc.layers[aid].audio.muted = false; doc.layers[aid].visible = false;
      const m4 = await mixDocAudio(doc, get, { durationSec: 3 });
      // 중간부터 내보내기(t0=1.5초): 파일 0.5초 지점부터 바로 소리
      doc.layers[aid].visible = true; doc.layers[aid].audio.volume = { value: 1 };
      const m5 = await mixDocAudio(doc, get, { t0: 1.5, durationSec: 1 });
      const c5 = m5.getChannelData(0); let q5 = 0; for (let i = 0; i < Math.floor(sr * 0.4); i++) q5 += c5[i] * c5[i];
      return { a, half, m3: m3 === null, m4: m4 === null, startNow: Math.sqrt(q5 / (sr * 0.4)) };
    });
    expect(r.a.len).toBe(48000 * 3);
    expect(r.a.before).toBeLessThan(0.001);
    expect(r.a.mid).toBeGreaterThan(0.3);          // 0.5 사인파의 RMS ≈ 0.354
    expect(r.a.after).toBeLessThan(0.001);
    expect(r.half).toBeGreaterThan(0.15); expect(r.half).toBeLessThan(0.2);
    expect(r.m3).toBe(true);                       // 끔
    expect(r.m4).toBe(true);                       // 숨김
    expect(r.startNow).toBeGreaterThan(0.3);
  });

  test('MP4 에 소리 트랙이 들어가고, 다시 풀면 1초 지점부터 소리', async ({ page }) => {
    await setup(page);
    const r = await page.evaluate(async () => {
      const { exportVideo, isVideoExportSupported } = await import('/src/export/video.js');
      const { pickAudioConfig } = await import('/src/export/audio-mix.js');
      if (!(await isVideoExportSupported()) || !(await pickAudioConfig())) return { skip: true };
      const { buf, doc } = window.__t;
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
      const phases = [];
      const res = await exportVideo(doc, { createCanvas: mk, audio: { getBuffer: () => buf }, onProgress: (p) => phases.push(p.phase) });
      const bytes = new Uint8Array(await res.blob.arrayBuffer());
      const txt = new TextDecoder('latin1').decode(bytes);
      const trak = (txt.match(/trak/g) ?? []).length;
      let dec = null;
      try {
        const ab = await new AudioContext().decodeAudioData(bytes.buffer.slice(0));
        const c = ab.getChannelData(0), sr = ab.sampleRate;
        const rms = (s, e) => { let q = 0; for (let i = Math.floor(s); i < Math.floor(e); i++) q += c[i] * c[i]; return Math.sqrt(q / Math.max(1, Math.floor(e) - Math.floor(s))); };
        dec = { dur: ab.duration, before: rms(0.1 * sr, 0.8 * sr), mid: rms(1.2 * sr, 1.8 * sr), after: rms(2.2 * sr, 2.8 * sr) };
      } catch (e) { dec = { err: String(e) }; }
      return { trak, audioCodec: res.settings.audioCodec, skipped: res.settings.audioSkipped, hasMp4a: /mp4a|Opus/.test(txt), phases: [...new Set(phases)], dec };
    });
    test.skip(!!r.skip, '이 환경은 영상·소리 압축 미지원');
    expect(r.trak).toBe(2);
    expect(r.hasMp4a).toBe(true);
    expect(r.skipped).toBe(null);
    expect(['mp4a.40.2', 'opus']).toContain(r.audioCodec);
    expect(r.phases).toEqual(['audio', 'video', 'finish']);
    expect(r.dec.err).toBeUndefined();
    expect(Math.abs(r.dec.dur - 3)).toBeLessThan(0.15);
    expect(r.dec.before).toBeLessThan(0.02);
    expect(r.dec.mid).toBeGreaterThan(0.2);
    expect(r.dec.after).toBeLessThan(0.02);
  });

  test('소리 레이어가 없으면 소리 트랙 없음(R35 와 같은 결과)', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const { exportVideo, isVideoExportSupported } = await import('/src/export/video.js');
      const { createDoc } = await import('/src/core/doc/schema.js');
      if (!(await isVideoExportSupported())) return { skip: true };
      const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
      const res = await exportVideo(createDoc({ width: 64, height: 64, fps: 10, frameCount: 10 }), { createCanvas: mk, audio: { getBuffer: () => null } });
      const txt = new TextDecoder('latin1').decode(new Uint8Array(await res.blob.arrayBuffer()));
      return { trak: (txt.match(/trak/g) ?? []).length, audioCodec: res.settings.audioCodec };
    });
    test.skip(!!r.skip, '미지원');
    expect(r.trak).toBe(1);
    expect(r.audioCodec).toBe(null);
  });

  test('일정 계산(순수 함수): 시작 전·중간·파일 끝·문서 끝', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const S = await import('/src/core/audio/schedule.js');
      const doc = { meta: { fps: 10 }, assets: { a: { durationMs: 2000 } }, layers: {} };
      const L = { type: 'audio', assetId: 'a', audio: { start: 10, volume: { value: 1 } } };
      doc.layers.x = L;
      return {
        before: S.clipPlan(doc, L, 0, 5),      // 1초 뒤 시작, 2초 재생
        inside: S.clipPlan(doc, L, 1.5, 5),    // 파일 0.5초부터 1.5초
        past:   S.clipPlan(doc, L, 3.5, 5),    // 이미 끝남 → null
        cut:    S.clipPlan(doc, L, 0, 2),      // 문서가 2초에 끝 → 1초만
        span:   S.audioSpanFrames(doc, L),
        neg:    S.clipPlan(doc, { ...L, audio: { start: -5 } }, 0, 5),  // 파일 0.5초 지점부터 바로
        keys:   S.gainPoints(doc, { ...L, audio: { volume: { value: 1, keys: [{ f: 0, v: 0, ease: 'linear' }, { f: 10, v: 1, ease: 'linear' }] } } }, 0, 1).map((p) => +p.v.toFixed(2)),
      };
    });
    expect(r.before).toEqual({ delay: 1, offset: 0, duration: 2 });
    expect(r.inside).toEqual({ delay: 0, offset: 0.5, duration: 1.5 });
    expect(r.past).toBe(null);
    expect(r.cut).toEqual({ delay: 1, offset: 0, duration: 1 });
    expect(r.span).toEqual({ startF: 10, endF: 30, lenF: 20 });
    expect(r.neg).toEqual({ delay: 0, offset: 0.5, duration: 1.5 });
    expect(r.keys[0]).toBe(0); expect(r.keys[5]).toBe(0.5); expect(r.keys[10]).toBe(1);
  });
});
