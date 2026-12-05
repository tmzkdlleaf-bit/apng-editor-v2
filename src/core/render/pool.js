// 작업용 캔버스 풀 — LRU + 총 픽셀 상한(64MP)
// A1: 총 보관 픽셀 상한 초과 시 오래된 슬롯부터 해제
// R34d: "오래됨"은 시각(Date.now)이 아니라 렌더 횟수(tick)로 센다 — 렌더 경로에서 시각을 쓰지 않는다(렌더 규칙 2).
//   버리는 캔버스는 크기를 0 으로 줄여 메모리(그래픽카드 메모리 포함)를 그 자리에서 놓는다.
//   목록에서 빼기만 하면 브라우저가 나중에 치울 때까지 큰 캔버스가 메모리에 남는다.
//   tick() 마다 최근 IDLE_TICKS 번 동안 안 쓴 크기는 정리한다 → 메모리가 지금 장면에 필요한 만큼으로 줄어든다.
const DEFAULT_MAX_PX = 64 * 1024 * 1024; // 64MP
const DEFAULT_IDLE_TICKS = 120;           // 렌더 120번(12fps 기준 10초) 동안 안 쓴 크기는 놓는다

// poolOpts.readFrequently(R34c-0): 새 캔버스의 첫 getContext 에 willReadFrequently:true 를 준다.
//   크롬은 그러면 캔버스를 그래픽카드가 아니라 CPU 메모리에 둔다 → getImageData 때 GPU 를 기다리는 비용이 없어지는 대신
//   drawImage 등 그리기는 CPU 로 한다. 실제 그래픽카드에서만 차이가 난다(소프트웨어 렌더 환경에선 같음).
//   옵션은 캔버스의 첫 getContext 에만 먹으므로, 풀이 만든 캔버스는 여기서 처음 잡는다.
// poolOpts.idleTicks(R34d): 안 쓴 크기를 놓기까지의 렌더 횟수. 0 이하이면 정리하지 않는다.
export function createPool(createCanvas, maxPoolPx = DEFAULT_MAX_PX, poolOpts = {}) {
  const _ctxOpts = poolOpts.readFrequently ? { willReadFrequently: true } : undefined;
  const _idleTicks = poolOpts.idleTicks ?? DEFAULT_IDLE_TICKS;
  // key = "WxH" → { canvases: canvas[], lastUsed: tick }
  const _slots = new Map();
  let _poolPx     = 0;
  let _tick       = 0;
  let _freed      = 0;   // 지금까지 놓은 캔버스 수(통계·테스트용)
  let _maxBorrowW = 0;
  let _borrowPx = 0;   // R50: 한 프레임에 빌린 캔버스 넓이 합(측정용)
  let _maxBorrowH = 0;

  // 캔버스 메모리를 바로 놓는다. 크기 0 이 안 되는 환경이면 조용히 넘어간다(브라우저가 나중에 치운다).
  function _free(c) {
    try { c.width = 0; c.height = 0; } catch { /* 무시 */ }
    _freed++;
  }

  function borrow(w, h) {
    _borrowPx += w * h;
    if (w > _maxBorrowW) _maxBorrowW = w;
    if (h > _maxBorrowH) _maxBorrowH = h;

    const key  = `${w}x${h}`;
    const slot = _slots.get(key);
    let c;
    if (slot?.canvases.length) {
      c = slot.canvases.pop();
      slot.lastUsed = _tick;
      _poolPx -= w * h;
    } else {
      c = createCanvas(w, h);
    }

    const cx = c.getContext('2d', _ctxOpts);
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.clearRect(0, 0, w, h);
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'source-over';
    return c;
  }

  function release(canvas) {
    const w   = canvas.width;
    const h   = canvas.height;
    if (!w || !h) return; // 이미 놓은 캔버스(dispose 뒤 늦게 돌아온 것 등)는 받지 않는다
    const key = `${w}x${h}`;
    if (!_slots.has(key)) _slots.set(key, { canvases: [], lastUsed: _tick });
    const slot = _slots.get(key);
    slot.canvases.push(canvas);
    slot.lastUsed = _tick;
    _poolPx += w * h;
    _evict();
  }

  function _evict() {
    if (_poolPx <= maxPoolPx) return;
    // lastUsed 오름차순 (가장 오래된 것 먼저 해제)
    const sorted = [..._slots.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [key, slot] of sorted) {
      if (_poolPx <= maxPoolPx) break;
      while (slot.canvases.length && _poolPx > maxPoolPx) {
        const c = slot.canvases.pop();
        _poolPx -= c.width * c.height;
        _free(c);
      }
      if (!slot.canvases.length) _slots.delete(key);
    }
  }

  // 렌더 한 번이 끝날 때 엔진이 부른다. 오래 안 쓴 크기의 캔버스를 놓는다.
  function tick() {
    _tick++;
    if (_idleTicks <= 0) return;
    for (const [key, slot] of _slots) {
      if (_tick - slot.lastUsed <= _idleTicks) continue;
      for (const c of slot.canvases) { _poolPx -= c.width * c.height; _free(c); }
      _slots.delete(key);
    }
  }

  // 보관 중인 캔버스를 모두 놓는다(엔진을 버릴 때).
  function clear() {
    for (const slot of _slots.values()) for (const c of slot.canvases) _free(c);
    _slots.clear();
    _poolPx = 0;
  }

  function getTotalPx()   { return _poolPx; }
  function getMaxPx()     { return maxPoolPx; }
  function getSlotCount() { return _slots.size; }
  function getFreedCount() { return _freed; }

  function resetBorrowStats() { _maxBorrowW = 0; _maxBorrowH = 0; _borrowPx = 0; }
  function getBorrowStats()   { return { maxBorrowW: _maxBorrowW, maxBorrowH: _maxBorrowH, borrowPx: _borrowPx }; }

  return { borrow, release, tick, clear, getTotalPx, getMaxPx, getSlotCount, getFreedCount, resetBorrowStats, getBorrowStats };
}
