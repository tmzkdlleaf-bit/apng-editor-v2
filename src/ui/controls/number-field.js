// 숫자 입력 칸 — 레이블 드래그, 방향키, Enter/Esc, 혼합 상태 지원
// onChange(value, info) — info.relative/ info.delta 로 드래그(상대) vs 입력(절대) 구분

export function createNumberField({
  label = '',
  value = 0,
  step = 1,
  min = -Infinity,
  max = Infinity,
  unit = '',
  defaultValue = 0,
  onBegin = () => {},
  onChange = () => {},
  onCommit = () => {},
  onCancel = () => {},
} = {}) {
  const el = document.createElement('span');
  el.className = 'num-field';

  const labelEl = document.createElement('span');
  labelEl.className = 'num-label';
  labelEl.textContent = label;
  // 말줄임될 수 있으므로 전체 이름을 툴팁으로(+드래그 안내). (item 3)
  labelEl.title = (label ? label + ' — ' : '') + '드래그하여 값 변경';

  const inputEl = document.createElement('input');
  inputEl.type = 'text';
  inputEl.className = 'num-input';
  inputEl.value = _fmt(value);

  const unitEl = document.createElement('span');
  unitEl.className = 'num-unit';
  unitEl.textContent = unit;
  if (!unit) unitEl.style.display = 'none';

  el.appendChild(labelEl);
  el.appendChild(inputEl);
  el.appendChild(unitEl);

  let _current = value;
  let _mixed = false;
  let _dragging = false;
  let _dragStart = null;

  function _clamp(v) { return Math.max(min, Math.min(max, v)); }
  function _fmt(v) { return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '0'; }

  // 한 번에 끝나는 입력(Enter·방향키·블러·기본값). 도중에 오류가 나면 묶음을 닫고 다시 던진다 —
  //   begin 이 열린 채 남으면 그 뒤 모든 편집이 막힌다.
  function _once(v, info) {
    onBegin();
    try {
      _current = _clamp(v);
      _mixed = false;
      inputEl.placeholder = '';
      inputEl.value = _fmt(_current);
      onChange(_current, info);
    } catch (err) { onCancel(); throw err; }
    onCommit();
  }

  function setValue(v) {
    _mixed = false;
    _current = _clamp(v);
    inputEl.placeholder = '';
    inputEl.value = _fmt(_current);
  }

  // 혼합 상태 (여러 레이어 값이 다름) — base는 드래그 상대 기준값
  function setMixed(base = 0) {
    _mixed = true;
    _current = _clamp(base);
    inputEl.value = '';
    inputEl.placeholder = '혼합';
  }

  function getValue() { return _current; }

  // 레이블 드래그 (상대)
  labelEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    _dragging = false;
    _dragStart = { x: e.clientX, origVal: _current };
    labelEl.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  labelEl.addEventListener('pointermove', (e) => {
    if (!_dragStart) return;
    const dx = e.clientX - _dragStart.x;
    if (!_dragging && Math.abs(dx) >= 2) { _dragging = true; onBegin(); }
    if (_dragging) {
      const factor = e.shiftKey ? step * 10 : e.altKey ? step * 0.1 : step;
      const newVal = _clamp(_dragStart.origVal + dx * factor);
      const delta  = newVal - _dragStart.origVal;
      _current = newVal;
      _mixed = false;
      inputEl.placeholder = '';
      inputEl.value = _fmt(_current);
      try { onChange(_current, { relative: true, delta }); }
      catch (err) { _dragging = false; _dragStart = null; onCancel(); throw err; }
    }
  });

  labelEl.addEventListener('pointerup', (e) => {
    if (_dragging) { _dragging = false; _dragStart = null; onCommit(); }
    else { _dragStart = null; }
    labelEl.releasePointerCapture(e.pointerId);
  });
  // 터치 스크롤·창 전환 등으로 끌기가 끊기면 pointerup 이 오지 않는다. 지금 값으로 닫는다.
  labelEl.addEventListener('pointercancel', () => {
    _dragStart = null;
    if (_dragging) { _dragging = false; onCommit(); }
  });

  // 레이블 더블클릭: 기본값 복원 (절대)
  labelEl.addEventListener('dblclick', () => {
    _once(defaultValue, { relative: false, delta: 0 });
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const dir = e.key === 'ArrowUp' ? 1 : -1;
      const delta = (e.shiftKey ? step * 10 : e.altKey ? step * 0.1 : step) * dir;
      _once(_current + delta, { relative: true, delta });
    }
    if (e.key === 'Enter') {
      // 한글 조합 중 Enter 는 글자 확정용 — 값 커밋으로 번지지 않게 무시.
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      const v = parseFloat(inputEl.value);
      if (Number.isFinite(v)) {
        _once(v, { relative: false, delta: 0 });
      }
      inputEl.blur();
    }
    if (e.key === 'Escape') {
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      inputEl.value = _mixed ? '' : _fmt(_current);
      onCancel();
      inputEl.blur();
    }
  });

  inputEl.addEventListener('blur', () => {
    const v = parseFloat(inputEl.value);
    // Enter 처리 직후(값 동일)·빈 입력이면 재커밋하지 않음 (되돌리기 중복 방지)
    if (Number.isFinite(v) && _clamp(v) !== _current) {
      _once(v, { relative: false, delta: 0 });
    } else if (!_mixed) {
      inputEl.value = _fmt(_current);
    } else {
      inputEl.value = '';
    }
  });

  return { el, setValue, setMixed, getValue };
}
