// 소리 미리 듣기(R36) — 재생 중에 소리 레이어를 실제로 튼다.
//   - 재생 시작·멈춤·되감기(반복의 처음으로)·재생선 이동·소리 설정 변경 때 일정을 다시 잡는다.
//   - 핑퐁의 거꾸로 가는 구간은 소리를 끈다(거꾸로 재생하지 않음).
//   - clock(): 소리가 나는 동안 소리 시계(ms)를 돌려준다. 재생 컨트롤러가 이 시계로 프레임을 넘겨
//     그림과 소리가 시간이 지나도 어긋나지 않는다. 소리 레이어가 없으면 null(기존 rAF 시계 그대로).
import { audibleAudioLayers, clipPlan, gainPoints } from '../../core/audio/schedule.js';
import { ensureAudio, getAudioBuffer, onAudioReady } from './audio-cache.js';

const LEAD_SEC = 0.03;   // 일정을 잡고 실제로 소리가 나기까지 여유(30ms)

export function createAudioPreview(store, editorState) {
  let ctx = null;          // AudioContext — 첫 재생(사용자 클릭) 때 만든다
  let nodes = [];          // 지금 울리는 [source, gain]
  let active = false;      // 소리 일정이 잡혀 있나
  let lastF = null;
  let schedF0 = 0, schedBase = 0, schedFps = 12;   // 마지막 일정: 프레임 f0 이 소리 시각 base 에 맞춰졌다

  function _ctx() {
    if (!ctx && typeof AudioContext !== 'undefined') ctx = new AudioContext({ latencyHint: 'interactive' });
    if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function _silence() {
    for (const [src, g] of nodes) { try { src.stop(); } catch {} try { src.disconnect(); g.disconnect(); } catch {} }
    nodes = [];
    active = false;
  }

  function _schedule(f) {
    _silence();
    const doc = store.get();
    const layers = audibleAudioLayers(doc);
    if (!layers.length) return;
    const c = _ctx();
    if (!c) return;
    const fps = doc.meta.fps ?? 12;
    const t0 = f / fps;
    const tEnd = (doc.meta.frameCount ?? 1) / fps;
    const base = c.currentTime + LEAD_SEC;
    schedF0 = f; schedBase = base; schedFps = fps;
    let missing = false;
    for (const layer of layers) {
      const buf = getAudioBuffer(layer.assetId);
      if (!buf) { missing = true; ensureAudio(layer.assetId); continue; }
      const plan = clipPlan(doc, layer, t0, tEnd);
      if (!plan) continue;
      const src = c.createBufferSource();
      src.buffer = buf;
      const g = c.createGain();
      const pts = gainPoints(doc, layer, t0, tEnd);
      g.gain.setValueAtTime(pts[0].v, base);
      for (const p of pts.slice(1)) g.gain.linearRampToValueAtTime(p.v, base + (p.t - t0));
      src.connect(g).connect(c.destination);
      src.start(base + plan.delay, plan.offset, plan.duration);
      nodes.push([src, g]);
    }
    active = nodes.length > 0 || missing;
  }

  const _playing = () => !!editorState.get().playing;

  const unES = editorState.subscribe((p) => {
    const es = editorState.get();
    if ('playing' in p) {
      if (es.playing) { lastF = es.f; _schedule(es.f); }
      else { _silence(); lastF = null; }
      return;
    }
    if (!('f' in p) || !es.playing) return;
    const f = es.f;
    if ((es.playDir ?? 1) < 0) { if (nodes.length) _silence(); lastF = f; return; }   // 거꾸로: 끔
    // 한 칸씩 앞으로 가는 중이면 그대로. 처음으로 돌아가거나(반복) 건너뛰면 다시 잡는다.
    // 그림이 소리보다 2프레임 넘게 어긋나면(탭을 떠났다 오는 등) 소리를 그림 위치로 다시 맞춘다.
    const drift = (active && ctx) ? Math.abs(f - (schedF0 + (ctx.currentTime - schedBase) * schedFps)) : 0;
    if (lastF == null || f < lastF || f > lastF + 4 || drift > 2) {
      _schedule(f);
    }
    lastF = f;
  });

  // 소리에 닿는 값(소리 레이어 설정·보임·fps·길이)이 바뀌면(재생 중) 지금 위치에서 다시 잡는다.
  //   다른 레이어를 고치는 것만으로는 소리를 끊지 않는다.
  function _sig() {
    const doc = store.get();
    return JSON.stringify([doc.meta.fps, doc.meta.frameCount, audibleAudioLayers(doc).map((l) => [l.id, l.assetId, l.audio])]);
  }
  let _lastSig = _sig();
  const unStore = store.subscribe({ layers: true, meta: true }, () => {
    const sig = _sig();
    if (sig === _lastSig) return;
    _lastSig = sig;
    if (_playing()) _schedule(editorState.get().f);
  });
  // 늦게 해독된 소리가 생기면 다시 잡는다.
  const unReady = onAudioReady(() => { if (_playing()) _schedule(editorState.get().f); });

  // 소리 시계(ms). 소리 일정이 없으면 null.
  function clock() {
    if (!active || !ctx || ctx.state !== 'running') return null;
    return ctx.currentTime * 1000;
  }

  function destroy() { unES(); unStore(); unReady(); _silence(); try { ctx?.close(); } catch {} ctx = null; }

  const api = { clock, destroy, isActive: () => active, _nodeCount: () => nodes.length };
  if (typeof window !== 'undefined') window.__audioPreview = api;   // 테스트용
  return api;
}
