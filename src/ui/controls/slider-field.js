import { createNumberField } from './number-field.js';

// 슬라이더 + 숫자 칸 조합
export function createSliderField({
  label = '',
  value = 0,
  min = 0,
  max = 100,
  step = 1,
  unit = '',
  defaultValue,
  onBegin = () => {},
  onChange = () => {},
  onCommit = () => {},
  onCancel = () => {},
} = {}) {
  const el = document.createElement('span');
  el.className = 'slider-field';

  const sliderEl = document.createElement('input');
  sliderEl.type  = 'range';
  sliderEl.className = 'slider-range';
  sliderEl.min   = String(min);
  sliderEl.max   = String(max);
  sliderEl.step  = String(step);
  sliderEl.value = String(value);

  const numField = createNumberField({
    label, value, step, min, max, unit,
    defaultValue: defaultValue ?? (min + max) / 2,
    onBegin, onCommit, onCancel,
    onChange: (v) => {
      sliderEl.value = String(v);
      onChange(v);
    },
  });

  let _current = value;

  // 끌기 = 묶음 하나, 키보드·한 번 클릭 = 그 자리에서 열고 닫는 묶음.
  //   묶음은 여기서 연 것만 여기서 닫는다(pointerup 이 안 와도 pointercancel·값 확정(change)에서 닫힌다).
  let _open = false;
  function _start() { if (_open) return; _open = true; onBegin(); }
  function _end() { if (!_open) return; _open = false; onCommit(); }

  sliderEl.addEventListener('pointerdown', (e) => { if (e.button === 0) _start(); });

  sliderEl.addEventListener('input', () => {
    const single = !_open;
    if (single) _start();
    try {
      _current = parseFloat(sliderEl.value);
      numField.setValue(_current);
      onChange(_current);
    } catch (err) { _open = false; onCancel(); throw err; }
    if (single) _end();
  });

  sliderEl.addEventListener('pointerup', _end);
  sliderEl.addEventListener('pointercancel', _end);
  sliderEl.addEventListener('change', _end);

  function setValue(v) {
    _current = Math.max(min, Math.min(max, v));
    sliderEl.value = String(_current);
    numField.setValue(_current);
  }

  // 여러 레이어 값이 다를 때: 숫자 칸은 '혼합' 표시, 슬라이더는 base 위치.
  function setMixed(base = 0) {
    _current = Math.max(min, Math.min(max, base));
    sliderEl.value = String(_current);
    numField.setMixed(base);
  }

  function getValue() { return _current; }

  // 레이아웃: [라벨][슬라이더][숫자][단위] — 다른 섹션(숫자 칸)과 같은 "라벨 왼쪽" 정렬.
  //   number-field 의 라벨/입력/단위를 꺼내 격자에 다시 배치(드래그·키 리스너는 각 요소에 붙어 있어 그대로 동작).
  const labelEl = numField.el.querySelector('.num-label');
  const inputEl = numField.el.querySelector('.num-input');
  const unitEl  = numField.el.querySelector('.num-unit');
  el.append(labelEl, sliderEl, inputEl, unitEl);

  return { el, setValue, setMixed, getValue };
}
