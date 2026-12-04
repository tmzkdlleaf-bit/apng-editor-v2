// 박자 찾기(R37) — 순수 함수. DOM·AudioContext 없이 소리 샘플(Float32Array)만 받는다.
//   1) 약 12kHz 로 줄인 뒤, 짧은 칸(512샘플, 10.7ms 간격)마다 스펙트럼 변화량(소리가 새로 커지는 정도) = 시작 세기.
//   2) 시작 세기의 자기상관으로 한 박 길이를 찾는다(60~200 BPM, 120 근처를 조금 더 믿음 — 2배/절반 혼동 줄이기).
//   3) 그 박 길이로 시작 세기 합이 가장 큰 어긋남(위상)을 찾는다 = 첫 박 위치.
//   결과: { bpm, phase(첫 박, 초), confidence(0..1) } 또는 null(너무 짧거나 조용함).
//   같은 입력이면 항상 같은 결과(난수 없음).

const TARGET_SR = 12000;
const WIN = 512;
const HOP = 128;
const BPM_MIN = 60, BPM_MAX = 200;
const PRIOR_BPM = 120;     // 사람이 박을 느끼는 중심. 바꿀 수 있는 기본값.
const PRIOR_SIGMA = 1.0;   // 옥타브(2배) 단위 폭
// 시작 세기는 소리가 커지기 시작할 때 먼저 반응해 실제 박보다 평균 약 9ms 이르다(합성 박자 6곡 측정: -6~-13ms).
const ONSET_LAG_SEC = 0.009;

// 제자리 radix-2 FFT(re, im 길이 = 2의 거듭제곱)
function _fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

// 여러 채널 → 모노 + 정수배로 줄이기(평균 = 거친 저역 통과)
export function downmix(channels, sampleRate) {
  const dec = Math.max(1, Math.round(sampleRate / TARGET_SR));
  const len = Math.floor(channels[0].length / dec);
  const out = new Float32Array(len);
  const k = 1 / (dec * channels.length);
  for (const ch of channels) {
    for (let i = 0; i < len; i++) {
      let s = 0; const o = i * dec;
      for (let j = 0; j < dec; j++) s += ch[o + j];
      out[i] += s * k;
    }
  }
  return { data: out, sampleRate: sampleRate / dec };
}

// 시작 세기(onset strength) 곡선 — 칸마다 하나. 지역 평균을 빼고 0 아래는 자른다.
export function onsetEnvelope(mono) {
  const n = Math.floor((mono.length - WIN) / HOP) + 1;
  if (n < 8) return new Float32Array(0);
  const win = new Float32Array(WIN);
  for (let i = 0; i < WIN; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WIN - 1));
  const bins = WIN / 2;
  let prev = new Float32Array(bins), cur = new Float32Array(bins);
  const re = new Float32Array(WIN), im = new Float32Array(WIN);
  const env = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const o = f * HOP;
    for (let i = 0; i < WIN; i++) { re[i] = mono[o + i] * win[i]; im[i] = 0; }
    _fft(re, im);
    let flux = 0;
    for (let b = 1; b < bins; b++) {
      const m = Math.log1p(100 * Math.hypot(re[b], im[b]));
      cur[b] = m;
      const d = m - prev[b];
      if (d > 0 && f > 0) flux += d;
    }
    env[f] = flux;
    const t = prev; prev = cur; cur = t;
  }
  // 지역 평균(약 0.5초) 빼기
  const rate = TARGET_SR / HOP, half = Math.max(1, Math.round(rate * 0.25));
  const out = new Float32Array(n);
  let sum = 0, cnt = 0;
  for (let i = 0; i < Math.min(n, half); i++) { sum += env[i]; cnt++; }
  for (let i = 0; i < n; i++) {
    const add = i + half, rem = i - half - 1;
    if (add < n) { sum += env[add]; cnt++; }
    if (rem >= 0) { sum -= env[rem]; cnt--; }
    const v = env[i] - sum / cnt;
    out[i] = v > 0 ? v : 0;
  }
  return out;
}

// 소리 샘플에서 박자 찾기. channels: Float32Array[] (AudioBuffer.getChannelData 들)
export function detectBeats(channels, sampleRate) {
  if (!channels?.length || !channels[0]?.length) return null;
  const { data, sampleRate: sr } = downmix(channels, sampleRate);
  const env = onsetEnvelope(data);
  const n = env.length;
  const rate = sr / HOP;                      // 시작 세기 칸 / 초
  if (n < rate * 2) return null;              // 2초 미만은 판단하지 않음
  let energy = 0; for (let i = 0; i < n; i++) energy += env[i] * env[i];
  if (energy <= 1e-9) return null;            // 조용함

  // 자기상관 + 템포 선호(로그 가우스)
  const lagMin = Math.max(1, Math.floor(rate * 60 / BPM_MAX)), lagMax = Math.min(n - 1, Math.ceil(rate * 60 / BPM_MIN));
  const ac = new Float32Array(lagMax + 2);
  for (let lag = lagMin - 1; lag <= lagMax + 1; lag++) {
    if (lag < 1 || lag >= n) continue;
    let s = 0; for (let i = lag; i < n; i++) s += env[i] * env[i - lag];
    ac[lag] = s / (n - lag);
  }
  let best = -1, bestScore = -Infinity;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    const bpm = 60 * rate / lag;
    const w = Math.exp(-0.5 * (Math.log2(bpm / PRIOR_BPM) / PRIOR_SIGMA) ** 2);
    const score = ac[lag] * w;
    if (score > bestScore) { bestScore = score; best = lag; }
  }
  if (best < 0) return null;
  // 포물선 보간으로 소수점 박 길이
  const refine = (L) => {
    const a = ac[L - 1] ?? ac[L], b = ac[L], c = ac[L + 1] ?? ac[L];
    const den = a - 2 * b + c;
    return L + (den !== 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0);
  };
  const at = (x) => { const i = Math.floor(x), t = x - i; if (i < 0 || i + 1 >= n) return 0; return env[i] * (1 - t) + env[i + 1] * t; };
  // 박 길이 P 에서 가장 잘 맞는 위상과, 박마다 평균 시작 세기
  const fit = (P) => {
    let bestPh = 0, bestSum = -Infinity, total = 0, steps = 0;
    for (let ph = 0; ph < P; ph += 0.1) {
      let s = 0, k = 0; for (let x = ph; x < n; x += P) { s += at(x); k++; }
      s /= Math.max(1, k);
      if (s > bestSum) { bestSum = s; bestPh = ph; }
      total += s; steps++;
    }
    return { ph: bestPh, mean: bestSum, avg: total / Math.max(1, steps) };
  };
  // 2배·절반 혼동 정리: 후보(P, P/2, 2P) 중 "박마다 평균 세기 × 템포 선호"가 가장 큰 것.
  //   2배 빠른 후보는 약한 엇박이 섞여 평균이 떨어지고, 절반 후보는 평균이 같아 선호(120 근처)로 갈린다.
  const P0 = refine(best);
  let period = P0, chosen = null, chosenScore = -Infinity;
  for (const P of [P0, P0 / 2, P0 * 2]) {
    const bpmP = 60 * rate / P;
    if (bpmP < BPM_MIN - 0.5 || bpmP > BPM_MAX + 0.5) continue;
    const f = fit(P);
    const w = Math.exp(-0.5 * (Math.log2(bpmP / PRIOR_BPM) / PRIOR_SIGMA) ** 2);
    const sc = f.mean * w;
    if (sc > chosenScore * 1.0001) { chosenScore = sc; chosen = f; period = P; }
  }
  // 박 길이 미세 조정(±1.5%, 0.05% 칸) — 작은 템포 오차가 곡 끝으로 갈수록 쌓여 첫 박이 밀리는 것을 막는다.
  {
    const base = period;
    for (let r = -0.015; r <= 0.015 + 1e-9; r += 0.0005) {
      const P = base * (1 + r);
      const f = fit(P);
      if (f.mean > chosen.mean * 1.0001) { chosen = f; period = P; }
    }
  }
  const bestPh = chosen.ph, bestSum = chosen.mean, mean = chosen.avg;
  const confidence = Math.max(0, Math.min(1, (bestSum - mean) / (bestSum + 1e-9)));
  // 시작 세기 칸 x 는 창(WIN) 가운데가 아니라 칸 시작 기준 → 창 절반만큼 늦춰 실제 시각으로
  const phaseSec = (bestPh * HOP + WIN / 2) / sr + ONSET_LAG_SEC;
  const bpm = 60 * rate / period;
  return { bpm: Math.round(bpm * 100) / 100, phase: Math.round(phaseSec * 1000) / 1000, confidence: Math.round(confidence * 100) / 100 };
}
