// 영상 내보내기(R35) — MP4(H.264). R36: 소리 레이어가 있으면 섞어서 AAC(없으면 Opus) 소리 트랙을 함께 넣는다.
//
// 굽기(bakeFrames)처럼 모든 프레임을 메모리에 쌓지 않는다. 한 프레임 그리기 → 압축기에 넣기 → 다음 프레임.
// 그래서 1080p·60초(1800장)도 메모리는 "압축된 결과(수십 MB)"만 남는다.
//
// exportVideo(doc, opts) → { blob, bytes, width, height, frameCount, durationMs, format:'mp4', settings }
// opts:
//   scale, range, playback('loop'|'once'|'pingpong'), name
//   quality   'high' | 'normal' | 'low'  (기본 'normal')
//   fillColor 투명한 곳을 채울 색(기본 '#000000'). 영상은 투명을 담을 수 없다. 문서 배경이 단색이면 그 색이 그대로 나온다.
//   engine?, createCanvas, assets, effects, motions, onProgress({phase,done,total}), signal
//   audio?    { getBuffer(assetId) → AudioBuffer|null } — 소리 해독은 부르는 쪽이 한다(R36). 없으면 소리 없는 영상.
//
// 렌더는 미리보기·다른 내보내기와 같은 renderFrame 이다. 압축(H.264)은 손실 압축이라 픽셀이 원본과 조금 다르다.
import { createRenderEngine } from '../core/render/frame.js';
import { frameOrder } from '../core/export/bake.js';
import { Muxer, ArrayBufferTarget } from '../../vendor/mp4-muxer/mp4-muxer.js';
import { hasAudio } from '../core/audio/schedule.js';
import { mixDocAudio, pickAudioConfig, encodeAudioBuffer } from './audio-mix.js';

// 화질 → 픽셀당·프레임당 비트(bpp). 1080p·30fps 기준 보통 ≈ 7.5Mbps. 바꿀 수 있는 기본값.
export const VIDEO_QUALITY = {
  high:   { label: '높음', bpp: 0.20 },
  normal: { label: '보통', bpp: 0.12 },
  low:    { label: '낮음', bpp: 0.06 },
};
const MIN_BITRATE = 500_000;
const MAX_BITRATE = 60_000_000;
// 레벨이 높은 것부터 — 큰 화면·높은 fps 도 받도록. 기기가 못 하는 것은 isConfigSupported 가 거른다.
const AVC_CODECS = ['avc1.640033', 'avc1.64002A', 'avc1.640028', 'avc1.4D0033', 'avc1.4D0028', 'avc1.42E033', 'avc1.42E028', 'avc1.42E01F'];
const KEYFRAME_SEC = 2;   // 2초마다 키프레임(되감기·자르기 지점). 바꿀 수 있는 기본값.
const MAX_QUEUE = 6;      // 압축기에 밀어 넣고 기다리는 프레임 수 상한(메모리 보호)

const _even = (n) => Math.max(2, Math.ceil(n / 2) * 2);

export function videoBitrate(width, height, fps, quality = 'normal') {
  const bpp = (VIDEO_QUALITY[quality] ?? VIDEO_QUALITY.normal).bpp;
  return Math.round(Math.min(MAX_BITRATE, Math.max(MIN_BITRATE, width * height * fps * bpp)));
}

// 출력 크기(H.264 는 가로·세로가 짝수여야 한다 → 올려서 맞추고 남는 1px 은 채움색).
export function videoSize(doc, scale = 1) {
  const w = Math.max(1, Math.round(doc.meta.width * scale));
  const h = Math.max(1, Math.round(doc.meta.height * scale));
  return { renderW: w, renderH: h, width: _even(w), height: _even(h) };
}

function _frameList(doc, range, playback) {
  const n = doc.meta.frameCount ?? 24;
  const start = Math.max(0, range?.start ?? 0);
  const end = Math.min(n - 1, range?.end ?? (n - 1));
  const idx = [];
  for (let i = start; i <= end; i++) idx.push(i);
  // 영상은 한 번 재생이 기본. 반복은 재생기가 한다. 핑퐁만 앞뒤로 펼친다.
  return frameOrder(idx, playback === 'pingpong' ? 'pingpong' : 'loop');
}

// 예상 용량(바이트). 압축 결과는 장면에 따라 달라 실제와 차이가 난다.
export function estimateVideoBytes(doc, { scale = 1, range = null, playback, quality = 'normal' } = {}) {
  const { width, height } = videoSize(doc, scale);
  const fps = doc.meta.fps ?? 12;
  const frames = _frameList(doc, range, playback ?? doc.meta.playback).length;
  return Math.round(videoBitrate(width, height, fps, quality) * (frames / fps) / 8);
}

// 이 환경에서 쓸 수 있는 H.264 설정을 찾는다. 없으면 null.
export async function pickVideoConfig(width, height, fps, bitrate) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  for (const codec of AVC_CODECS) {
    const cfg = { codec, width, height, bitrate, framerate: fps, avc: { format: 'avc' }, hardwareAcceleration: 'no-preference' };
    try {
      const r = await VideoEncoder.isConfigSupported(cfg);
      if (r?.supported) return r.config ?? cfg;
    } catch {}
  }
  return null;
}

let _supportCache = null;
// 기능 감지 — 1080p·30fps H.264 를 만들 수 있으면 true. 결과는 기억한다.
export function isVideoExportSupported() {
  if (!_supportCache) {
    _supportCache = pickVideoConfig(1920, 1080, 30, 8_000_000).then((c) => !!c).catch(() => false);
  }
  return _supportCache;
}

async function _exportVideo(doc, opts = {}) {
  const {
    scale = 1, range = null,
    playback = doc.meta.playback ?? 'loop',
    name = '프로젝트',
    quality = 'normal',
    fillColor = '#000000',
    engine, createCanvas,
    onProgress = () => {}, signal = null,
    audio = null,
  } = opts;
  if (typeof createCanvas !== 'function') throw new Error('createCanvas 함수가 필요합니다.');

  const fps = doc.meta.fps ?? 12;
  const { renderW, renderH, width, height } = videoSize(doc, scale);
  const bitrate = videoBitrate(width, height, fps, quality);
  const config = await pickVideoConfig(width, height, fps, bitrate);
  if (!config) {
    const e = new Error('이 환경은 MP4(H.264) 영상 압축을 지원하지 않습니다.');
    e.code = 'video-unsupported';
    throw e;
  }

  const order = _frameList(doc, range, playback);
  const total = order.length;
  const ts = (k) => Math.round((k * 1_000_000) / fps);   // 마이크로초

  // R36: 소리 — 영상 길이만큼 섞는다. 핑퐁이어도 소리는 앞으로만 흐른다(거꾸로 재생하지 않음).
  //   소리 압축을 못 하는 환경이면 소리 없이 만들고 settings.audioSkipped 로 알린다.
  let mixed = null, audioCfg = null, audioSkipped = null;
  if (audio?.getBuffer && hasAudio(doc)) {
    onProgress({ phase: 'audio', done: 0, total: 1 });
    audioCfg = await pickAudioConfig();
    if (!audioCfg) audioSkipped = 'encoder';
    else {
      const t0 = (range?.start ?? 0) / fps;
      mixed = await mixDocAudio(doc, audio.getBuffer, { t0, durationSec: total / fps });
      if (!mixed) audioSkipped = 'empty';
    }
  }
  if (signal?.aborted) throw new DOMException('취소됨', 'AbortError');

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width, height, frameRate: fps },
    ...(mixed ? { audio: { codec: audioCfg.muxCodec, numberOfChannels: mixed.numberOfChannels, sampleRate: mixed.sampleRate } } : {}),
    fastStart: 'in-memory',            // 재생 정보(moov)를 앞에 둔다 — 내려받는 중에도 재생 가능
    firstTimestampBehavior: 'offset',
  });

  let encErr = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { encErr = e; },
  });
  encoder.configure(config);

  // 그리는 캔버스(투명 가능) → 영상 캔버스(채움색 위에 얹음, 짝수 크기)
  const rc = createCanvas(renderW, renderH);
  const rctx = rc.getContext('2d');
  const vc = createCanvas(width, height);
  const vctx = vc.getContext('2d', { alpha: false });

  const ownEngine = !engine;
  const eng = engine ?? createRenderEngine({ createCanvas, assets: opts.assets, effects: opts.effects, motions: opts.motions });
  // 핑퐁의 되돌아오는 구간은 다시 그린다(렌더가 결정론이라 같은 그림). 프레임을 쌓아 두지 않는 쪽을 택했다.
  const keyEvery = Math.max(1, Math.round(fps * KEYFRAME_SEC));
  let lastYield = performance.now();

  try {
    if (mixed) {
      await encodeAudioBuffer(mixed, audioCfg, muxer, { signal });
      onProgress({ phase: 'audio', done: 1, total: 1 });
    }
    for (let k = 0; k < total; k++) {
      if (signal?.aborted) throw new DOMException('취소됨', 'AbortError');
      if (encErr) throw encErr;
      eng.renderFrame(rctx, doc, order[k], { scale });
      vctx.setTransform(1, 0, 0, 1, 0, 0);
      vctx.globalAlpha = 1;
      vctx.globalCompositeOperation = 'source-over';
      vctx.fillStyle = fillColor;
      vctx.fillRect(0, 0, width, height);
      vctx.drawImage(rc, 0, 0);
      const frame = new VideoFrame(vc, { timestamp: ts(k), duration: ts(k + 1) - ts(k) });
      encoder.encode(frame, { keyFrame: k % keyEvery === 0 });
      frame.close();
      onProgress({ phase: 'video', done: k + 1, total });
      // 압축기가 밀리면 기다린다(그린 프레임이 줄줄이 쌓이지 않게). 그리고 가끔 화면에 양보한다.
      while (encoder.encodeQueueSize > MAX_QUEUE && !encErr) await new Promise((r) => setTimeout(r, 1));
      const now = performance.now();
      if (now - lastYield >= 16) { await new Promise((r) => setTimeout(r, 0)); lastYield = performance.now(); }
    }
    onProgress({ phase: 'finish', done: total, total });
    await encoder.flush();
    if (encErr) throw encErr;
    muxer.finalize();
  } finally {
    try { if (encoder.state !== 'closed') encoder.close(); } catch {}
    rc.width = rc.height = 0; vc.width = vc.height = 0;
    if (ownEngine) eng.dispose?.();
  }

  const buf = target.buffer;
  const blob = new Blob([buf], { type: 'video/mp4' });
  return {
    blob, bytes: buf.byteLength, width, height,
    frameCount: total, durationMs: Math.round((total * 1000) / fps),
    format: 'mp4',
    settings: {
      scale, playback, range, quality, fillColor,
      filename: `${name}_mp4.mp4`, mime: 'video/mp4',
      codec: config.codec, bitrate, fps,
      audioCodec: mixed ? audioCfg.config.codec : null,   // R36: 'mp4a.40.2'(AAC) | 'opus' | null(소리 없음)
      audioSkipped,                                        // 'encoder'(소리 압축 미지원) | 'empty' | null
    },
  };
}

export const exportVideo = _exportVideo;
