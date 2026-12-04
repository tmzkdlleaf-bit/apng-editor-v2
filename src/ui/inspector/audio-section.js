// 인스펙터 — 소리 레이어(R36): 파일 정보, 시작 위치, 크기, 끄기, 재생선에서 시작, 장면 길이 맞추기.
import { makeSectionShell } from './section-shell.js';
import { createNumberField } from '../controls/number-field.js';
import { audioDurationSec } from '../../core/audio/schedule.js';
import { detectBeats } from '../../core/audio/beats.js';
import { ensureAudio } from '../audio/audio-cache.js';

// 장면 길이 상한(초) — CLAUDE.md "길이 상한 600초".
const MAX_SCENE_SEC = 600;

function _infoRow(label) {
  const row = document.createElement('div'); row.className = 'info-row';
  const l = document.createElement('span'); l.className = 'info-label'; l.textContent = label;
  const v = document.createElement('span'); v.className = 'info-value'; v.textContent = '-';
  row.append(l, v); return { row, v };
}
function _fmtSec(sec) {
  const m = Math.floor(sec / 60), s = sec - m * 60;
  return m > 0 ? `${m}분 ${s.toFixed(1)}초` : `${s.toFixed(2)}초`;
}

export function createAudioSection(store, editorState) {
  const { section, body } = makeSectionShell('소리', false);
  section.dataset.section = 'audio';
  let _batch = false;
  const ids = () => { const doc = store.get(); return editorState.get().selection.filter((id) => doc.layers[id]?.type === 'audio'); };
  const first = () => { const id = ids()[0]; return id ? store.get().layers[id] : null; };

  const lenInfo = _infoRow('소리 길이');
  const fmtInfo = _infoRow('형식');
  const sceneInfo = _infoRow('장면 길이');
  body.append(lenInfo.row, fmtInfo.row, sceneInfo.row);

  function _patchAudio(partial, preview) {
    const doc = store.get();
    const cmds = ids().map((id) => ({ type: 'setLayer', id, patch: { audio: { ...(doc.layers[id].audio ?? {}), ...partial } } }));
    if (!cmds.length) return;
    const cmd = cmds.length === 1 ? cmds[0] : { type: 'batch', cmds };
    if (preview) store.preview(cmd); else store.apply(cmd);
  }

  // 시작 위치(프레임) — 음수면 파일 중간부터 들린다.
  const startField = createNumberField({
    label: '시작 위치', min: -100000, max: 100000, step: 1, unit: '프레임', defaultValue: 0,
    onBegin() { if (_batch) return; _batch = true; store.begin('소리 시작 위치'); },
    onChange(v) { if (_batch) _patchAudio({ start: Math.round(v) }, true); },
    onCommit() { _batch = false; store.commit(); },
    onCancel() { _batch = false; store.cancel(); },
  });
  const startRow = document.createElement('div'); startRow.className = 'prop-row'; startRow.appendChild(startField.el);
  const startSec = document.createElement('div'); startSec.className = 'info-note';

  // 크기(%) — 100 = 원래 크기, 200 까지.
  const volField = createNumberField({
    label: '크기', min: 0, max: 200, step: 1, unit: '%', defaultValue: 100,
    onBegin() { if (_batch) return; _batch = true; store.begin('소리 크기'); },
    onChange(v) {
      if (!_batch) return;
      const doc = store.get();
      _patchAudio({ volume: { ...(doc.layers[ids()[0]]?.audio?.volume ?? {}), value: Math.max(0, Math.min(2, v / 100)) } }, true);
    },
    onCommit() { _batch = false; store.commit(); },
    onCancel() { _batch = false; store.cancel(); },
  });
  const volRow = document.createElement('div'); volRow.className = 'prop-row'; volRow.appendChild(volField.el);

  const muteRow = document.createElement('label'); muteRow.className = 'prop-row blur-row';
  const muteCb = document.createElement('input'); muteCb.type = 'checkbox'; muteCb.className = 'audio-mute';
  const muteText = document.createElement('span'); muteText.textContent = '소리 끄기';
  muteRow.append(muteCb, muteText);
  muteCb.addEventListener('change', () => _patchAudio({ muted: muteCb.checked }));

  const btnRow = document.createElement('div'); btnRow.className = 'audio-btns';
  const hereBtn = document.createElement('button'); hereBtn.className = 'sm audio-here';
  hereBtn.textContent = '재생선에서 시작';
  hereBtn.title = '지금 재생선 위치에서 소리가 시작되게 합니다';
  hereBtn.addEventListener('click', () => _patchAudio({ start: editorState.get().f }));
  const fitBtn = document.createElement('button'); fitBtn.className = 'sm audio-fit';
  fitBtn.textContent = '장면 길이를 소리에 맞추기';
  fitBtn.addEventListener('click', () => {
    const doc = store.get(); const l = first(); if (!l) return;
    const fps = doc.meta.fps ?? 12;
    const end = Math.ceil((l.audio?.start ?? 0) + audioDurationSec(doc, l) * fps);
    const fc = Math.max(1, Math.min(MAX_SCENE_SEC * fps, end));
    if (fc !== doc.meta.frameCount) store.apply({ type: 'setMeta', patch: { frameCount: fc } });
  });
  btnRow.append(hereBtn, fitBtn);

  const note = document.createElement('div'); note.className = 'info-note';
  note.textContent = '소리는 MP4 내보내기에만 들어갑니다. 타임라인에서 파형을 끌어 시작 위치를 옮길 수 있습니다. 박자 표시는 소리를 따라 움직이고, 키·클립을 끌면 표시에 붙습니다(스냅 켬일 때). M 키로 표시를 직접 넣고, J·K 로 표시 사이를 오갑니다.';
  const keyNote = document.createElement('div'); keyNote.className = 'info-note'; keyNote.style.display = 'none';
  keyNote.textContent = '크기에 키가 있어 위 값은 처음 값만 바꿉니다.';

  // ── R37 박자: 찾기 → BPM·첫 박 고치기, ×2·÷2, 표시 켜기/끄기, 지우기 ──
  const beatSub = document.createElement('div'); beatSub.className = 'adj-subtitle'; beatSub.textContent = '박자';
  const findBtn = document.createElement('button'); findBtn.className = 'sm audio-beat-find'; findBtn.textContent = '박자 찾기';
  const beatMsg = document.createElement('div'); beatMsg.className = 'info-note audio-beat-msg';
  const _patchBeat = (partial, preview) => { const l = first(); if (!l?.audio?.beat) return; _patchAudio({ beat: { ...l.audio.beat, ...partial } }, preview); };
  const bpmField = createNumberField({
    label: 'BPM', min: 20, max: 400, step: 0.1, defaultValue: 120,
    onBegin() { if (_batch) return; _batch = true; store.begin('박자 BPM'); },
    onChange(v) { if (_batch) _patchBeat({ bpm: Math.max(20, Math.min(400, v)) }, true); },
    onCommit() { _batch = false; store.commit(); },
    onCancel() { _batch = false; store.cancel(); },
  });
  const phaseField = createNumberField({
    label: '첫 박', min: 0, max: 60, step: 0.01, unit: '초', defaultValue: 0,
    onBegin() { if (_batch) return; _batch = true; store.begin('첫 박 위치'); },
    onChange(v) { if (_batch) _patchBeat({ phase: Math.max(0, v) }, true); },
    onCommit() { _batch = false; store.commit(); },
    onCancel() { _batch = false; store.cancel(); },
  });
  const bpmRow = document.createElement('div'); bpmRow.className = 'prop-row'; bpmRow.appendChild(bpmField.el);
  const phRow = document.createElement('div'); phRow.className = 'prop-row'; phRow.appendChild(phaseField.el);
  const beatBtns = document.createElement('div'); beatBtns.className = 'audio-btns';
  const halfBtn = document.createElement('button'); halfBtn.className = 'sm audio-beat-half'; halfBtn.textContent = '÷2 (느리게)';
  const dblBtn = document.createElement('button'); dblBtn.className = 'sm audio-beat-double'; dblBtn.textContent = '×2 (빠르게)';
  const clearBtn = document.createElement('button'); clearBtn.className = 'sm audio-beat-clear'; clearBtn.textContent = '박자 지우기';
  beatBtns.append(halfBtn, dblBtn, clearBtn);
  const showRow = document.createElement('label'); showRow.className = 'prop-row blur-row';
  const showCb = document.createElement('input'); showCb.type = 'checkbox'; showCb.className = 'audio-beat-show';
  const showText = document.createElement('span'); showText.textContent = '타임라인에 박자 표시';
  showRow.append(showCb, showText);
  const beatBox = document.createElement('div'); beatBox.append(bpmRow, phRow, beatBtns, showRow);

  halfBtn.addEventListener('click', () => { const b = first()?.audio?.beat; if (b) _patchBeat({ bpm: Math.max(20, b.bpm / 2) }); });
  dblBtn.addEventListener('click', () => { const b = first()?.audio?.beat; if (b) _patchBeat({ bpm: Math.min(400, b.bpm * 2) }); });
  clearBtn.addEventListener('click', () => _patchAudio({ beat: null }));
  showCb.addEventListener('change', () => _patchBeat({ on: showCb.checked }));
  findBtn.addEventListener('click', async () => {
    const l = first(); if (!l) return;
    findBtn.disabled = true; beatMsg.textContent = '박자 찾는 중…';
    try {
      const buf = await ensureAudio(l.assetId);
      if (!buf) { beatMsg.textContent = '소리를 읽지 못했습니다.'; return; }
      await new Promise((r) => setTimeout(r, 0));   // 안내 글이 먼저 보이게
      const ch = []; for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
      const r = detectBeats(ch, buf.sampleRate);
      if (!r) { beatMsg.textContent = '박자를 찾지 못해(2초보다 짧거나 조용함) 120 BPM 으로 깔았습니다. 아래에서 BPM·첫 박을 직접 고치세요.'; _patchAudio({ beat: { bpm: 120, phase: 0, on: true } }); return; }
      _patchAudio({ beat: { bpm: r.bpm, phase: r.phase, on: true } });
      beatMsg.textContent = `약 ${r.bpm.toFixed(1)} BPM · 확실도 ${Math.round(r.confidence * 100)}%. 2배·절반으로 잘못 잡힐 수 있으니 ÷2·×2 로 고치세요.`;
    } finally { findBtn.disabled = false; }
  });

  const findRow = document.createElement('div'); findRow.className = 'audio-btns'; findRow.appendChild(findBtn);
  body.append(startRow, startSec, volRow, keyNote, muteRow, btnRow, beatSub, findRow, beatMsg, beatBox, note);

  function _refresh() {
    if (_batch) return;
    const list = ids();
    section.style.display = list.length ? '' : 'none';
    if (!list.length) return;
    const doc = store.get();
    const l = doc.layers[list[0]];
    const meta = doc.assets?.[l.assetId] ?? {};
    const fps = doc.meta.fps ?? 12;
    const dur = audioDurationSec(doc, l);
    lenInfo.v.textContent = dur > 0 ? _fmtSec(dur) : '-';
    fmtInfo.v.textContent = meta.sampleRate ? `${(meta.sampleRate / 1000).toFixed(1)}kHz · ${meta.channels === 1 ? '모노' : '스테레오'}` : '-';
    const sceneSec = (doc.meta.frameCount ?? 1) / fps;
    sceneInfo.v.textContent = _fmtSec(sceneSec);
    const st = l.audio?.start ?? 0;
    startField.setValue(st);
    startSec.textContent = `= ${(st / fps).toFixed(2)}초${st < 0 ? ' (파일 중간부터)' : ''}`;
    const vol = l.audio?.volume ?? { value: 1 };
    volField.setValue(Math.round((vol.value ?? 1) * 100));
    keyNote.style.display = vol.keys?.length ? '' : 'none';
    muteCb.checked = !!l.audio?.muted;
    const end = st / fps + dur;
    fitBtn.style.display = (dur > 0 && Math.abs(end - sceneSec) > 1 / fps) ? '' : 'none';
    const beat = l.audio?.beat;
    beatBox.style.display = beat ? '' : 'none';
    findBtn.textContent = beat ? '박자 다시 찾기' : '박자 찾기';
    if (beat) { bpmField.setValue(beat.bpm); phaseField.setValue(beat.phase); showCb.checked = beat.on !== false; }
    else if (!findBtn.disabled) beatMsg.textContent = '';
  }

  const unsubStore = store.subscribe({ layers: true, meta: true }, _refresh);
  const unsubES = editorState.subscribe((p) => { if ('selection' in p) { beatMsg.textContent = ''; _refresh(); } });
  _refresh();
  return { el: section, destroy() { unsubStore(); unsubES(); } };
}
