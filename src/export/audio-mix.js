// 영상 내보내기용 소리 섞기·압축(R36).
//   1) 들리는 소리 레이어를 OfflineAudioContext 로 한 줄(스테레오 48kHz)로 섞는다 — 미리보기와 같은 일정(core/audio/schedule.js).
//   2) WebCodecs AudioEncoder 로 AAC(없으면 Opus) 압축 → mp4-muxer 소리 트랙에 넣는다.
//   소리 파일 해독(decodeAudioData)은 부르는 쪽이 한다: getBuffer(assetId) → AudioBuffer | null.
import { audibleAudioLayers, clipPlan, gainPoints } from '../core/audio/schedule.js';

export const AUDIO_SAMPLE_RATE = 48000;   // 영상 표준. 바꿀 수 있는 기본값.
export const AUDIO_CHANNELS = 2;
export const AUDIO_BITRATE = 192_000;     // AAC 192kbps. 바꿀 수 있는 기본값.

// 문서 소리를 [t0, t0+durationSec) 구간으로 섞는다. 들을 게 없으면 null.
export async function mixDocAudio(doc, getBuffer, { t0 = 0, durationSec, sampleRate = AUDIO_SAMPLE_RATE } = {}) {
  if (typeof OfflineAudioContext === 'undefined') return null;
  const layers = audibleAudioLayers(doc);
  if (!layers.length || !(durationSec > 0)) return null;
  const length = Math.max(1, Math.ceil(durationSec * sampleRate));
  const ctx = new OfflineAudioContext({ numberOfChannels: AUDIO_CHANNELS, length, sampleRate });
  const tEnd = t0 + durationSec;
  let any = false;
  for (const layer of layers) {
    const buf = getBuffer?.(layer.assetId);
    if (!buf) continue;
    const plan = clipPlan(doc, layer, t0, tEnd);
    if (!plan) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    const pts = gainPoints(doc, layer, t0, tEnd);
    gain.gain.setValueAtTime(pts[0].v, 0);
    for (const p of pts.slice(1)) gain.gain.linearRampToValueAtTime(p.v, p.t - t0);
    src.connect(gain).connect(ctx.destination);
    src.start(plan.delay, plan.offset, plan.duration);
    any = true;
  }
  if (!any) return null;
  return ctx.startRendering();
}

// 이 환경에서 쓸 수 있는 소리 압축 설정. AAC 우선, 없으면 Opus. 둘 다 없으면 null.
export async function pickAudioConfig(sampleRate = AUDIO_SAMPLE_RATE, numberOfChannels = AUDIO_CHANNELS) {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  const tries = [
    { muxCodec: 'aac',  cfg: { codec: 'mp4a.40.2', sampleRate, numberOfChannels, bitrate: AUDIO_BITRATE } },
    { muxCodec: 'opus', cfg: { codec: 'opus',      sampleRate, numberOfChannels, bitrate: 128_000 } },
  ];
  for (const t of tries) {
    try {
      const r = await AudioEncoder.isConfigSupported(t.cfg);
      if (r?.supported) return { muxCodec: t.muxCodec, config: r.config ?? t.cfg };
    } catch {}
  }
  return null;
}

// 섞인 AudioBuffer 를 압축해 muxer 소리 트랙에 넣는다. signal 로 취소.
export async function encodeAudioBuffer(buffer, audioCfg, muxer, { signal = null } = {}) {
  let err = null;
  const enc = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => { err = e; },
  });
  enc.configure(audioCfg.config);
  const sr = buffer.sampleRate, ch = buffer.numberOfChannels, total = buffer.length;
  const CH = 4096;  // 한 번에 넣는 샘플 수
  const planes = [];
  for (let c = 0; c < ch; c++) planes.push(buffer.getChannelData(c));
  try {
    for (let i = 0; i < total; i += CH) {
      if (signal?.aborted) throw new DOMException('취소됨', 'AbortError');
      if (err) throw err;
      const n = Math.min(CH, total - i);
      const data = new Float32Array(n * ch);   // f32-planar: 채널마다 n 개씩 이어 붙임
      for (let c = 0; c < ch; c++) data.set(planes[c].subarray(i, i + n), c * n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: ch, timestamp: Math.round((i / sr) * 1e6), data });
      enc.encode(ad);
      ad.close();
      while (enc.encodeQueueSize > 8 && !err) await new Promise((r) => setTimeout(r, 1));
    }
    await enc.flush();
    if (err) throw err;
  } finally {
    try { if (enc.state !== 'closed') enc.close(); } catch {}
  }
}
