// 소리 해독 저장소(R36) — 에셋 id → AudioBuffer, 그리고 타임라인 파형용 봉우리(peaks).
//   해독은 OfflineAudioContext.decodeAudioData 로 한다(사용자 클릭 없이도 된다).
//   같은 에셋은 한 번만 해독한다. 해독이 끝나면 구독자(타임라인 등)에게 알린다.
import { getAsset } from '../../core/io/assets.js';

const _buffers = new Map();   // assetId → AudioBuffer
const _pending = new Map();   // assetId → Promise<AudioBuffer|null>
const _peaks = new Map();     // assetId → Float32Array(봉우리, 초당 PEAKS_PER_SEC 개)
const _subs = new Set();
export const PEAKS_PER_SEC = 100;   // 파형 해상도(0.01초 칸). 바꿀 수 있는 기본값.

let _decodeCtx = null;
function _ctx() {
  if (!_decodeCtx && typeof OfflineAudioContext !== 'undefined') _decodeCtx = new OfflineAudioContext(2, 1, 48000);
  return _decodeCtx;
}

// 바이트(ArrayBuffer) → AudioBuffer. 소리가 아니면 null.
export async function decodeAudioBytes(arrayBuffer) {
  const ctx = _ctx();
  if (!ctx) return null;
  try { return await ctx.decodeAudioData(arrayBuffer.slice(0)); } catch { return null; }
}

export function getAudioBuffer(assetId) { return _buffers.get(assetId) ?? null; }
export function getPeaks(assetId) { return _peaks.get(assetId) ?? null; }

// 해독 요청(이미 있으면 바로). 끝나면 구독자에게 알림.
export function ensureAudio(assetId) {
  if (!assetId) return Promise.resolve(null);
  if (_buffers.has(assetId)) return Promise.resolve(_buffers.get(assetId));
  if (_pending.has(assetId)) return _pending.get(assetId);
  const p = (async () => {
    try {
      const blob = await getAsset(assetId);
      if (!blob) return null;
      const buf = await decodeAudioBytes(await blob.arrayBuffer());
      if (!buf) return null;
      _buffers.set(assetId, buf);
      _peaks.set(assetId, computePeaks(buf));
      for (const fn of _subs) { try { fn(assetId); } catch {} }
      return buf;
    } finally { _pending.delete(assetId); }
  })();
  _pending.set(assetId, p);
  return p;
}

// 문서의 소리 레이어 에셋을 모두 해독(끝날 때까지 기다림).
export async function ensureDocAudio(doc) {
  const ids = new Set();
  for (const l of Object.values(doc?.layers ?? {})) if (l?.type === 'audio' && l.assetId) ids.add(l.assetId);
  await Promise.all([...ids].map((id) => ensureAudio(id)));
}

// 해독 끝 알림 구독. 반환값을 부르면 해지.
export function onAudioReady(fn) { _subs.add(fn); return () => _subs.delete(fn); }

// 봉우리: 칸마다 모든 채널의 절댓값 최대(0..1).
export function computePeaks(buf, perSec = PEAKS_PER_SEC) {
  const n = Math.max(1, Math.ceil(buf.duration * perSec));
  const out = new Float32Array(n);
  const step = buf.sampleRate / perSec;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) {
      const s = Math.floor(i * step), e = Math.min(d.length, Math.floor((i + 1) * step));
      let m = out[i];
      for (let j = s; j < e; j++) { const v = d[j] < 0 ? -d[j] : d[j]; if (v > m) m = v; }
      out[i] = m;
    }
  }
  return out;
}

// 이미 해독한 버퍼를 넣는다(가져오기 때 두 번 해독하지 않게, 테스트에서도 쓴다).
export function putDecodedAudio(assetId, buf) {
  _buffers.set(assetId, buf); _peaks.set(assetId, computePeaks(buf));
  for (const fn of _subs) { try { fn(assetId); } catch {} }
}
