// 소리 레이어 일정 계산(R36) — 순수 함수. DOM·AudioContext 를 쓰지 않는다(워커·테스트에서 그대로).
//   미리보기 재생(ui/audio)과 영상 내보내기(export/audio-mix)가 같은 계산을 쓴다.
//
//   소리 레이어: layer.type === 'audio', layer.assetId, layer.audio = { start(프레임), volume(Prop), muted }
//   길이는 에셋 메타(doc.assets[assetId].durationMs)에서 읽는다(가져올 때 재 둔다).
import { evalProp } from '../anim/prop.js';

// 이 레이어와 모든 조상(그룹)이 보이는가. 숨기면 소리도 끈다.
function _visibleChain(doc, layer) {
  let cur = layer, guard = 0;
  while (cur && guard++ < 64) {
    if (cur.visible === false) return false;
    cur = cur.parentId ? doc.layers[cur.parentId] : null;
  }
  return true;
}

// 들리는 소리 레이어 목록(꺼짐·숨김·에셋 없음 제외). 순서는 doc.layers 순서.
export function audibleAudioLayers(doc) {
  const out = [];
  for (const l of Object.values(doc?.layers ?? {})) {
    if (!l || l.type !== 'audio' || !l.assetId) continue;
    if (l.audio?.muted) continue;
    if (!_visibleChain(doc, l)) continue;
    out.push(l);
  }
  return out;
}

export function hasAudio(doc) { return audibleAudioLayers(doc).length > 0; }

// 소리 길이(초). 메타가 없으면 0.
export function audioDurationSec(doc, layer) {
  const ms = Number(doc?.assets?.[layer?.assetId]?.durationMs);
  return Number.isFinite(ms) && ms > 0 ? ms / 1000 : 0;
}

// 타임라인에 그릴 구간(프레임). startF 는 음수일 수 있다.
export function audioSpanFrames(doc, layer) {
  const fps = doc.meta.fps ?? 12;
  const startF = Math.round(layer?.audio?.start ?? 0);
  const lenF = Math.max(1, Math.round(audioDurationSec(doc, layer) * fps));
  return { startF, endF: startF + lenF, lenF };
}

// 문서 시간 t0(초)에서 재생을 시작할 때 이 레이어를 어떻게 틀지.
//   delay: 지금부터 몇 초 뒤에 소리가 시작되나(0 이상), offset: 파일 안 몇 초 지점부터,
//   duration: 몇 초 동안(문서 끝 tEnd 까지). 들을 게 없으면 null.
export function clipPlan(doc, layer, t0, tEnd) {
  const fps = doc.meta.fps ?? 12;
  const startSec = (layer?.audio?.start ?? 0) / fps;
  const dur = audioDurationSec(doc, layer);
  if (dur <= 0) return null;
  const fileOffset = Math.max(0, t0 - startSec);   // 이미 지난 만큼 파일 안에서 건너뜀
  const delay = Math.max(0, startSec - t0);         // 아직 안 왔으면 기다림
  const remain = dur - fileOffset;                  // 파일에 남은 길이
  const window = (tEnd - t0) - delay;               // 문서 끝까지 남은 길이
  const duration = Math.min(remain, window);
  if (duration <= 0.0005) return null;
  return { delay, offset: fileOffset, duration };
}

// 크기(gain) 일정 — 키가 없으면 한 값, 키가 있으면 프레임마다 값. [{ t(문서 초), v }]
//   t0..tEnd 구간만. 0..2 로 자른다.
export function gainPoints(doc, layer, t0, tEnd) {
  const fps = doc.meta.fps ?? 12;
  const vol = layer?.audio?.volume ?? { value: 1 };
  const clamp = (v) => Math.max(0, Math.min(2, Number.isFinite(v) ? v : 1));
  if (!vol.keys?.length) return [{ t: t0, v: clamp(vol.value ?? 1) }];
  const pts = [];
  const f0 = Math.floor(t0 * fps), f1 = Math.ceil(tEnd * fps);
  for (let f = f0; f <= f1; f++) pts.push({ t: Math.max(t0, f / fps), v: clamp(evalProp(vol, f)) });
  return pts;
}

// ── R37: 박자·표시 ────────────────────────────────────────────────────────
// 소리 레이어의 박자 표시 프레임들. 소리가 울리는 구간(파일 길이) 안의 박만, 장면 0..frameCount-1 안의 것만.
//   반환 [{ f, i }] — i 는 첫 박부터 센 번호(0,1,2…). i % 4 === 0 을 마디 머리로 굵게 그린다.
export function beatMarkers(doc, layer) {
  const b = layer?.audio?.beat;
  if (!b || b.on === false || !(b.bpm > 0)) return [];
  const fps = doc.meta.fps ?? 12;
  const fc = doc.meta.frameCount ?? 1;
  const dur = audioDurationSec(doc, layer);
  const startSec = (layer.audio?.start ?? 0) / fps;
  const per = 60 / b.bpm;
  const out = [];
  let i = 0;
  for (let t = b.phase; t < dur && out.length < 20000; t += per, i++) {
    const f = Math.round((startSec + t) * fps);
    if (f < 0) continue;
    if (f >= fc) break;
    out.push({ f, i });
  }
  return out;
}

// 타임라인에 그릴 모든 표시. kind: 'user'(직접 넣은 것) | 'bar'(마디 머리 박) | 'beat'(박)
export function timelineMarkers(doc) {
  const out = [];
  const fc = doc.meta.frameCount ?? 1;
  for (const m of (doc.markers ?? [])) if (m.f >= 0 && m.f < fc) out.push({ f: m.f, kind: 'user' });
  for (const l of Object.values(doc.layers ?? {})) {
    if (l?.type !== 'audio' || l.audio?.muted || l.visible === false) continue;
    for (const b of beatMarkers(doc, l)) out.push({ f: b.f, kind: b.i % 4 === 0 ? 'bar' : 'beat', layerId: l.id });
  }
  return out;
}

// 스냅 후보 프레임(겹침 없이)
export function markerFrames(doc) { return new Set(timelineMarkers(doc).map((m) => m.f)); }
