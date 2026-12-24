import { toggle as toggleTheme } from './theme.js';
import { initStage }      from '../canvas/stage.js';
import { initKeys }       from '../keys.js';
import { createPlayback } from '../playback.js';
import { createAudioPreview } from '../audio/audio-preview.js';
import { initTimeline }   from '../timeline/index.js';
import { initInspector }  from '../inspector/index.js';
import { initExport }     from '../export/index.js';
import { startUpdateCheck } from '../update-banner.js';
import { isDesktop }      from '../../platform/index.js';
import { iconMarkup } from '../icons.js';
import { openLibrary } from '../library.js';
import { openHelp, startOnboarding } from '../help.js';
import { createPanelDock, resetWorkspace } from './panels.js';
import { createProjectPanel } from './project-panel.js';
import { createEffectsPanel } from './effects-panel.js';
import { createInfoPanel } from './info-panel.js';
import { createFxControlPanel } from './fx-control-panel.js';
import { registerOpenEffects, openEffectsPanel } from './panel-actions.js';
import { showToast } from './status.js';
import { hasDrag, readDrag } from './panel-dnd.js';
import { createMenubar } from './menubar.js';
import { createToolbar } from './toolbar.js';
import { createBottombar } from './bottombar.js';
import { hitTest } from '../canvas/hit.js';
import { addFxToLayer, addEffectLayer, addMotionToLayers, addAssetLayer } from '../layer-ops.js';
import { groupSelection, ungroupSelection } from '../group-ops.js';
import { openMyParts } from '../library-parts.js';
import { openLoopCheck } from '../loop-check.js';
import { openNewScene } from '../new-scene.js';
import { createLayer } from '../../core/doc/schema.js';
import { putAsset } from '../../core/io/assets.js';
import { probeAnim } from '../../core/io/anim-decode.js';

const TL_KEY       = 'apng2.timelineHeight';
const TL_MIN       = 120;   // 타임라인 최소(R23d: 작은 창에서 더 줄 수 있게 낮춤)
const TL_MAX       = 600;
const STAGE_MIN    = 280;   // 그림판 칸 최소(R23d item 11)
const BOTTOMBAR_H  = 30;    // 화면 아래 줄
const CHROME_H     = 48 + 34; // topbar + toolbar
const NARROW_PX    = 1280;  // 이 폭 이하로 "줄어드는 순간" 왼쪽 패널을 접는다(R33-2, 바꿀 수 있는 기본값)

function _vh() { return (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 900; }
function _clampTl(h) { return Math.min(TL_MAX, Math.max(TL_MIN, Math.round(h))); }

// 저장값이 없을 때 기본 높이 = 창 높이의 32%(180~340).
function defaultTlHeight() { return Math.round(Math.min(340, Math.max(180, _vh() * 0.32))); }

function getStoredTlHeight() {
  try {
    const v = parseInt(localStorage.getItem(TL_KEY), 10);
    return Number.isFinite(v) ? _clampTl(v) : null;
  } catch { return null; }
}

// 원하는 높이(저장값 또는 창에 맞춘 기본).
function desiredTlHeight() { return getStoredTlHeight() ?? defaultTlHeight(); }

function saveTlHeight(h) {
  try { localStorage.setItem(TL_KEY, String(_clampTl(h))); } catch {}
}

// 적용 높이 = 원하는 높이. 단, 창이 작으면 그림판이 최소 STAGE_MIN 남게 타임라인을 줄인다(저장값은 안 바꾼다).
function applyTlHeight(mainArea, desired) {
  const maxForStage = Math.max(140, _vh() - CHROME_H - BOTTOMBAR_H - STAGE_MIN);
  const applied = Math.max(TL_MIN, Math.min(TL_MAX, Math.min(desired, maxForStage)));
  // 캔버스(1fr) · 화면 아래 줄(auto) · 타임라인(고정). 아래 줄이 추가돼 3행이다.
  mainArea.style.gridTemplateRows = `1fr auto ${applied}px`;
  return applied;
}

export function init(store, editorState, projectApi = null) {
  const app = document.createElement('div');
  app.id = 'app';

  app.innerHTML = `
    <div data-region="topbar">
      <div class="topbar-left">
        <span class="app-title">APNG 에디터</span>
        <div class="menubar-slot"></div>
        <button class="project-name-btn" aria-label="프로젝트 이름">새 프로젝트 ▾</button>
        <span class="save-status" id="save-status"></span>
      </div>
      <div class="topbar-center"></div>
      <div class="topbar-right">
        <button class="canvas-info-btn" id="canvas-info" title="캔버스 설정">-</button>
        <div class="sep"></div>
        <button class="icon-btn" data-action="undo" aria-label="되돌리기" title="되돌리기 (Ctrl+Z)">${iconMarkup('undo')}</button>
        <button class="icon-btn" data-action="redo" aria-label="다시하기" title="다시하기 (Ctrl+Shift+Z)">${iconMarkup('redo')}</button>
        <div class="sep"></div>
        <button data-action="export" class="btn accent"><span class="btn-icon">${iconMarkup('export')}</span>내보내기</button>
      </div>
    </div>

    <div class="toolbar-slot"></div>

    <div id="main-area">
      <div data-region="canvas"></div>
      <div class="bottombar-slot"></div>

      <div data-region="timeline" style="position:relative;">
        <div class="resize-handle" id="tl-resize"></div>
        <div class="timeline-head"></div>
        <div class="timeline-body">
          <div class="timeline-layers"></div>
          <div class="timeline-tracks"></div>
        </div>
      </div>
    </div>
  `;

  // R23b: 오른쪽 도킹 패널 — 효과 컨트롤 · 속성 · 정보. 기본은 "속성". 본문은 뒤에서 채운다.
  const inspectorBody = document.createElement('div');
  inspectorBody.setAttribute('data-region', 'inspector');
  const fxControlBody = document.createElement('div');
  fxControlBody.setAttribute('data-region', 'fx-control');
  const infoBody = document.createElement('div');
  infoBody.setAttribute('data-region', 'info');
  const rightDock = createPanelDock({
    side: 'right', key: 'right', widthVar: '--inspector-width',
    defaultWidth: 320, minWidth: 220, maxWidth: 560, defaultActive: 'props',
    tabs: [
      { id: 'fx',    label: '효과 컨트롤', el: fxControlBody },
      { id: 'props', label: '속성',       el: inspectorBody },
      { id: 'info',  label: '정보',       el: infoBody },
    ],
  });
  rightDock.el.style.gridArea = 'inspector';
  app.appendChild(rightDock.el);
  // R32: 효과 레이어를 새로 고르면 설정이 있는 "효과 컨트롤" 탭을 바로 보여 준다(같은 레이어를 다시 고를 땐 그대로).
  let _lastSel = '', _autoFx = false;
  editorState.subscribe?.((patch) => {
    if (!patch || !('selection' in patch)) return;
    const sel = editorState.get().selection;
    const key = (sel ?? []).join(',');
    if (key === _lastSel) return;
    _lastSel = key;
    if (sel?.length === 1 && store.get().layers[sel[0]]?.type === 'effect') { rightDock.setActive?.('fx'); _autoFx = true; }
    else if (_autoFx) { rightDock.setActive?.('props'); _autoFx = false; }   // 저절로 바꿨던 탭은 다른 레이어를 고르면 되돌린다
  });

  // R23b: 왼쪽 도킹 패널 — 프로젝트 · 효과. 본문은 뒤에서 채운다(화면 stage 준비 후).
  const leftProjectBody = document.createElement('div');
  leftProjectBody.setAttribute('data-region', 'project');
  const leftEffectsBody = document.createElement('div');
  leftEffectsBody.setAttribute('data-region', 'effects');
  // R23c 2-4: 좁은 화면(1280px 이하)에서 처음 열면(저장된 배치 없음) 왼쪽 패널을 접힌 채로 시작.
  let _noLeftWs = true; try { _noLeftWs = !localStorage.getItem('apng2.ws.left'); } catch {}
  const _narrow = (typeof window !== 'undefined' && window.innerWidth <= NARROW_PX);
  const leftDock = createPanelDock({
    side: 'left', key: 'left', widthVar: '--left-width',
    defaultWidth: 240, minWidth: 180, maxWidth: 420, defaultActive: 'project',
    startCollapsed: _noLeftWs && _narrow,
    tabs: [
      { id: 'project', label: '프로젝트', el: leftProjectBody },
      { id: 'effects', label: '효과',     el: leftEffectsBody },
    ],
  });
  leftDock.el.style.gridArea = 'left';
  app.appendChild(leftDock.el);

  document.body.appendChild(app);

  const mainArea = app.querySelector('#main-area');
  applyTlHeight(mainArea, desiredTlHeight());

  // R23c: 테마 전환·도움말은 메뉴 막대로 옮겼다. 첫 실행 자동 안내는 없앴다 — "도움말 › 둘러보기"에서만 연다.

  // 되돌리기 / 다시하기 — 버튼과 메뉴가 함께 쓴다.
  const undoBtn = app.querySelector('[data-action="undo"]');
  const redoBtn = app.querySelector('[data-action="redo"]');
  function _undo() {
    const result = store.undo();
    if (result?.selectionSnapshot) editorState.set({ selection: result.selectionSnapshot });
    _updateUndoRedo();
  }
  function _redo() {
    const result = store.redo();
    if (result?.selectionSnapshot) editorState.set({ selection: result.selectionSnapshot });
    _updateUndoRedo();
  }
  undoBtn.addEventListener('click', _undo);
  redoBtn.addEventListener('click', _redo);

  function _updateUndoRedo() {
    undoBtn.disabled = !store.canUndo();
    redoBtn.disabled = !store.canRedo();
  }
  _updateUndoRedo();
  store.subscribe({ any: true }, _updateUndoRedo);

  // 타임라인 높이 조절 핸들
  const handle   = app.querySelector('#tl-resize');
  const tlRegion = app.querySelector('[data-region="timeline"]');

  let dragging = false, startY = 0, startH = 0;
  handle.addEventListener('mousedown', (e) => {
    dragging = true; startY = e.clientY;
    startH = tlRegion.getBoundingClientRect().height;
    handle.classList.add('dragging');
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    // 끈 값은 "원하는 높이"로 저장하고, 창이 작으면 그림판 최소(280)만큼 줄여 적용(저장값은 유지).
    const desired = _clampTl(startH + (startY - e.clientY));
    saveTlHeight(desired);
    applyTlHeight(mainArea, desired);
  });
  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('dragging');
  });
  // 더블클릭 → 기본 높이로(저장값 지움, 창 높이에 맞춰 다시 따라가게).
  handle.addEventListener('dblclick', () => {
    try { localStorage.removeItem(TL_KEY); } catch {}
    applyTlHeight(mainArea, defaultTlHeight());
  });
  // 창 크기가 바뀌면 다시 적용(그림판 최소 보장 · 저장값 없으면 창 높이 따라감).
  //   R33-2: 넓음 → 좁음(NARROW_PX 이하)으로 "건너가는 순간"에만, 왼쪽 패널이 펼쳐져 있으면 접는다.
  //   사용자가 그 뒤 직접 펼치면 존중한다(다시 넓어졌다 좁아지기 전엔 다시 접지 않는다).
  //   다시 넓어질 때 자동으로 펼치지는 않는다(사용자가 접어 둔 것일 수 있다).
  let _prevNarrow = _narrow;
  window.addEventListener('resize', () => {
    applyTlHeight(mainArea, desiredTlHeight());
    const nowNarrow = window.innerWidth <= NARROW_PX;
    if (nowNarrow && !_prevNarrow && !leftDock.getState().collapsed) leftDock.collapse(true);
    _prevNarrow = nowNarrow;
  });

  // 캔버스 스테이지
  const canvasRegion = app.querySelector('[data-region="canvas"]');
  const stage = initStage(canvasRegion, store, editorState);

  // 재생 컨트롤러 — R36: 소리 미리 듣기가 소리 시계를 주면 그 시계로 프레임을 넘긴다.
  const audioPreview = createAudioPreview(store, editorState);
  const playback = createPlayback(store, editorState, { clock: audioPreview.clock });

  // 타임라인
  const timelineEl = app.querySelector('[data-region="timeline"]');
  initTimeline(timelineEl, store, editorState, playback, { assets: stage.assets });

  // 인스펙터(속성 탭)
  const inspectorEl = app.querySelector('[data-region="inspector"]');
  initInspector(inspectorEl, store, editorState, () => ({ overlay: stage.overlayCanvas, assets: stage.assets }));

  // R23b: 나머지 패널 본문 채우기(화면 stage 가 준비된 뒤).
  const fxControl = createFxControlPanel(store, editorState);
  fxControlBody.appendChild(fxControl.el);
  const infoPanel = createInfoPanel(store, editorState, () => ({
    overlay: stage.overlayCanvas, scene: stage.sceneCanvas, screenToDoc: stage.screenToDoc, assets: stage.assets,
    readPixel: (px, py) => stage.readPixel(px, py),   // R53: GPU 그림을 바로 띄울 때도 보이는 색을 읽게
  }));
  infoBody.appendChild(infoPanel.el);
  const projectPanel = createProjectPanel(store, editorState, () => ({ assets: stage.assets }));
  leftProjectBody.appendChild(projectPanel.el);
  const effectsPanel = createEffectsPanel(store, editorState);
  leftEffectsBody.appendChild(effectsPanel.el);

  // "효과 추가" 류 버튼이 왼쪽 "효과" 탭을 펼치고 검색 칸에 초점을 주도록 연결(가운데 갤러리 대체).
  registerOpenEffects((mode) => {
    leftDock.collapse(false);
    leftDock.setActive('effects');
    effectsPanel.focusSearch(mode);
  });

  // ── 메뉴 막대(R23c) — 위쪽 막대의 흩어진 버튼을 메뉴로 모은다. 데스크톱에서도 같은 웹 메뉴. ──
  const _dispatchKey = (key, mod = {}) => document.dispatchEvent(new KeyboardEvent('keydown', {
    key, ctrlKey: !!mod.ctrl, shiftKey: !!mod.shift, altKey: !!mod.alt, bubbles: true, cancelable: true,
  }));
  const _sel = () => editorState.get().selection.filter((id) => store.get().layers[id]);
  function _addNewLayer(type) {
    const doc = store.get();
    const layer = createLayer(type, { name: type === 'text' ? '글자' : type === 'group' ? '그룹' : '도형', ...(type === 'group' ? { childOrder: [] } : {}) });
    if (type !== 'group') { layer.transform.x.value = Math.round(doc.meta.width / 2); layer.transform.y.value = Math.round(doc.meta.height / 2); }
    if (type === 'text') { layer.text = '텍스트'; layer.size = 48; layer.color = '#ffffff'; }
    if (type === 'shape') { layer.shape = { kind: 'rect', w: 120, h: 120, fill: '#ffffff', stroke: null }; }
    store.apply({ type: 'addLayer', layer, index: doc.order.length });
    editorState.set({ selection: [layer.id] });
  }
  function _toggleAllFx(on) {
    const cmds = [];
    for (const id of _sel()) { const l = store.get().layers[id]; for (const fxId of (l.fxOrder ?? [])) cmds.push({ type: 'setFx', id, fxId, patch: { enabled: on } }); }
    if (cmds.length) store.apply(cmds.length === 1 ? cmds[0] : { type: 'batch', cmds });
  }
  function _moveSelTo(top) {
    const s = editorState.get().selection; if (s.length !== 1) return;
    const id = s[0]; const pid = store.get().layers[id]?.parentId ?? null;
    store.apply({ type: 'moveLayer', id, parentId: pid, index: top ? 9999 : 0 });
  }
  const _selHasGroup = () => _sel().some((id) => store.get().layers[id]?.type === 'group');
  const _selHasFx = () => _sel().some((id) => (store.get().layers[id]?.fxOrder ?? []).length);

  // 웹 전용 프로젝트 파일 열기 입력(메뉴 전용). 데스크톱은 열기 대화상자.
  const projOpenInput = document.createElement('input');
  projOpenInput.type = 'file'; projOpenInput.accept = '.apngproj,application/json'; projOpenInput.style.display = 'none';
  projOpenInput.addEventListener('change', () => { const f = projOpenInput.files[0]; projOpenInput.value = ''; if (f) projectApi?.importFile?.(f); });
  document.body.appendChild(projOpenInput);
  const _openProjectFile = () => { if (isDesktop()) projectApi?.openProject?.(); else projOpenInput.click(); };
  const _triggerImport = () => { leftDock.collapse(false); leftDock.setActive('project'); projectPanel.triggerImport(); };
  const _hasProject = () => !!projectApi;

  const menus = [
    { id: 'file', label: '파일', items: [
      { label: '새 장면', sc: '새 장면', run: () => openNewScene(projectApi), enabled: _hasProject },
      { label: '템플릿에서 새로 만들기', run: () => openLibrary(projectApi, { currentId: projectApi?.getId?.() }), enabled: _hasProject },
      { label: '프로젝트 목록', run: () => openLibrary(projectApi, { currentId: projectApi?.getId?.() }), enabled: _hasProject },
      { sep: true },
      { label: '가져오기', sc: '가져오기', run: _triggerImport },
      { label: '내보내기', sc: '내보내기', run: () => exportUI.open() },
      { label: '저장 시점 목록', run: () => import('../snapshots.js').then((m) => m.openSnapshots(projectApi)), enabled: _hasProject },
      { sep: true },
      { label: '프로젝트 파일 저장', run: () => projectApi?.exportFile?.(), enabled: _hasProject },
      { label: '프로젝트 파일 열기', run: _openProjectFile, enabled: _hasProject },
    ] },
    { id: 'edit', label: '편집', items: [
      { label: '되돌리기', sc: '되돌리기', run: _undo, enabled: () => store.canUndo() },
      { label: '다시하기', sc: '다시하기', run: _redo, enabled: () => store.canRedo() },
      { sep: true },
      { label: '복사', sc: '복사 (레이어 / 타임라인 키)', run: () => _dispatchKey('c', { ctrl: true }), enabled: () => _sel().length > 0 },
      { label: '붙여넣기', sc: '붙여넣기', run: () => _dispatchKey('v', { ctrl: true }) },
      { label: '복제', sc: '복제', run: () => { if (_sel().length) store.apply({ type: 'duplicateLayers', ids: _sel() }); }, enabled: () => _sel().length > 0 },
      { label: '삭제', sc: '삭제 (레이어 / 선택한 키)', run: () => { if (_sel().length) { store.apply({ type: 'removeLayers', ids: _sel() }); editorState.set({ selection: [] }); } }, enabled: () => _sel().length > 0 },
      { label: '모두 선택', sc: '모두 선택', run: () => editorState.set({ selection: (store.get().order ?? []).filter((id) => store.get().layers[id]) }) },
    ] },
    { id: 'layer', label: '레이어', items: [
      { label: '새 글자 레이어', run: () => _addNewLayer('text') },
      { label: '새 도형 레이어', run: () => _addNewLayer('shape') },
      { label: '빈 그룹', run: () => _addNewLayer('group') },
      { sep: true },
      { label: '그룹으로 묶기', sc: '그룹으로 묶기', run: () => groupSelection(store, editorState), enabled: () => _sel().length > 0 },
      { label: '그룹 풀기', sc: '그룹 풀기', run: () => ungroupSelection(store, editorState), enabled: _selHasGroup },
      { sep: true },
      { label: '부품으로 저장 · 내 부품', run: () => openMyParts(store, editorState) },
      { sep: true },
      { label: '맨 앞으로', run: () => _moveSelTo(true), enabled: () => editorState.get().selection.length === 1 },
      { label: '맨 뒤로', run: () => _moveSelTo(false), enabled: () => editorState.get().selection.length === 1 },
    ] },
    { id: 'effect', label: '효과', items: [
      { label: '효과 패널 열기', run: () => openEffectsPanel('fx') },
      { sep: true },
      { label: '선택 레이어 효과 모두 끄기', run: () => _toggleAllFx(false), enabled: _selHasFx },
      { label: '선택 레이어 효과 모두 켜기', run: () => _toggleAllFx(true), enabled: _selHasFx },
    ] },
    { id: 'anim', label: '애니메이션', items: [
      { label: '자동 키 켜기/끄기', run: () => editorState.set({ autoKey: !editorState.get().autoKey }) },
      { label: '그래프 편집기', sc: '그래프 편집기', run: () => editorState.set({ graphMode: !editorState.get().graphMode }) },
      { label: '부드럽게', sc: '부드럽게', run: () => _dispatchKey('F9') },
      { label: '루프 이음새 검사', sc: '루프 이음새 검사', run: () => openLoopCheck(store, editorState) },
      { label: '모션 녹화', run: () => editorState.set({ tool: 'motion' }) },
    ] },
    { id: 'view', label: '보기', items: [
      { label: '확대', run: () => _dispatchKey('=', { ctrl: true }) },
      { label: '축소', run: () => _dispatchKey('-', { ctrl: true }) },
      { label: '화면에 맞추기 (Ctrl+0)', run: () => _dispatchKey('0', { ctrl: true }) },
      { label: '100% (Ctrl+1)', run: () => _dispatchKey('1', { ctrl: true }) },
      { sep: true },
      { label: '격자', sc: '그리드 표시/숨김', run: () => editorState.set({ grid: !editorState.get().grid }) },
      { label: '스냅', run: () => editorState.set({ snap: !editorState.get().snap }) },
      { label: '앞뒤 프레임 겹쳐 보기', sc: '앞뒤 프레임 겹쳐 보기', run: () => editorState.set({ onion: !editorState.get().onion }) },
      { sep: true },
      { label: '라이트/다크 테마', run: () => toggleTheme() },
      { label: '작업 공간 초기화', run: () => resetWorkspaceAndReload() },
    ] },
    { id: 'help', label: '도움말', items: [
      { label: '단축키 안내', run: () => openHelp(() => startOnboarding()) },
      { label: '둘러보기', run: () => startOnboarding() },
      { label: '정보', run: () => showToast('APNG 에디터 — 코코포리아용 APNG·WebP 제작 도구') },
    ] },
  ];
  const menubar = createMenubar(menus, { onOpenChange: (open) => editorState.set({ menuOpen: open }) });
  app.querySelector('.menubar-slot').appendChild(menubar.el);

  // 도구 막대(R23c 2-2) — 메뉴 막대 아래 한 줄.
  const toolbar = createToolbar(editorState);
  app.querySelector('.toolbar-slot').appendChild(toolbar.el);

  // 화면 아래 줄(R23c 2-3) — 배율·해상도·격자·가이드·안전 영역·프레임.
  const bottombar = createBottombar(store, editorState);
  app.querySelector('.bottombar-slot').appendChild(bottombar.el);

  // 키보드 단축키(메뉴와 같은 동작의 Ctrl+N·Ctrl+I 포함). 메뉴가 열려 있으면 keys 는 쉰다.
  initKeys(store, editorState, () => stage.isDragging(), {
    onNewScene: projectApi ? () => openNewScene(projectApi) : null,
    onImport: _triggerImport,
  });

  // 패널에서 끌어 온 효과·모션·에셋을 화면(캔버스)에 놓기.
  _setupCanvasDrop();

  function _setupCanvasDrop() {
    const cv = stage.overlayCanvas;
    let _hover = null;
    const _setHover = (id) => { if ((id ?? null) !== _hover) { _hover = id ?? null; editorState.set({ dndHover: _hover }); } };
    const _docAt = (e) => { const r = cv.getBoundingClientRect(); return stage.screenToDoc(e.clientX - r.left, e.clientY - r.top); };
    const _hitAt = (d) => hitTest(store.get(), d.x, d.y, editorState.get().f, null, stage.assets);
    // OS 파일(이미지)을 화면에 바로 끌어 놓았는지 — 패널 드래그(hasDrag)가 아니고 이미지 파일이 있는 경우.
    const _hasImageFiles = (e) => [...(e.dataTransfer?.items ?? [])].some((it) => it.kind === 'file' && (it.type || '').startsWith('image/'));
    cv.addEventListener('dragover', (e) => {
      if (hasDrag(e)) { e.preventDefault(); _setHover(_hitAt(_docAt(e))); return; }
      if (_hasImageFiles(e)) e.preventDefault();   // OS 이미지 파일 받기
    });
    cv.addEventListener('dragleave', (e) => { if (hasDrag(e)) _setHover(null); });
    cv.addEventListener('drop', (e) => {
      if (hasDrag(e)) {
        e.preventDefault();
        const data = readDrag(e); _setHover(null);
        if (!data) return;
        const d = _docAt(e);
        const id = _hitAt(d);
        if (data.kind === 'asset') addAssetLayer(store, editorState, data.id, { x: d.x, y: d.y });
        else if (data.kind === 'fx') addEffectLayer(store, editorState, data.id, { at: { x: d.x, y: d.y } }); // R32: 늘 새 레이어(놓은 자리에)
        else if (data.kind === 'motion') { if (id) addMotionToLayers(store, editorState, [id], data.id); else showToast('모션은 레이어 위에 놓아 주세요.'); }
        return;
      }
      // R23d item 4: 파일을 화면(캔버스)에 바로 끌어 놓으면 에셋 추가 + 놓은 자리에 레이어 생성.
      const files = [...(e.dataTransfer?.files ?? [])].filter((f) => (f.type || '').startsWith('image/'));
      if (files.length) { e.preventDefault(); _dropImageFiles(files, _docAt(e)); }
    });
  }

  // 화면에 끌어 놓은 이미지 파일 → 에셋 + 레이어(놓은 자리). 파일당 되돌리기 1건.
  async function _dropImageFiles(files, d) {
    for (const file of files) {
      const name = file.name.replace(/\.[^.]+$/, '');
      const { id, meta } = await putAsset(file, name);
      if (!meta.width || !meta.height) { showToast('이미지로 읽을 수 없는 파일입니다.'); continue; }
      const probe = await probeAnim(file).catch(() => ({ animated: false }));
      const assetMeta = probe.animated
        ? { ...meta, animated: true, frameCount: probe.frameCount, delays: probe.delays, durationMs: probe.durationMs }
        : meta;
      const doc = store.get();
      const layer = createLayer(probe.animated ? 'anim' : 'image', { name, assetId: id });
      layer.transform.x.value = Math.round(d.x);
      layer.transform.y.value = Math.round(d.y);
      const cmds = [];
      if (!doc.assets?.[id]) cmds.push({ type: 'addAsset', id, asset: assetMeta });
      cmds.push({ type: 'addLayer', layer, index: doc.order.length });
      store.apply(cmds.length === 1 ? cmds[0] : { type: 'batch', cmds });
      editorState.set({ selection: [layer.id] });
    }
  }

  // 내보내기 화면 (E3) — 상단 [내보내기] 버튼 + Ctrl+E
  const exportUI = initExport(store, editorState, projectApi);
  app.querySelector('[data-action="export"]').addEventListener('click', () => exportUI.open());

  // 자동 업데이트 확인 (E4, 데스크톱만) — 시작 10초 뒤 한 번. 실패/없음은 조용히.
  if (projectApi && isDesktop()) {
    const mount = app.querySelector('.topbar-right');
    startUpdateCheck(mount, { flush: () => projectApi.flushSave?.(), delayMs: 10000 });
  }

  // 프로젝트 파일(.apngproj) 끌어다 놓기 — 웹/데스크톱 공용
  if (projectApi) {
    document.addEventListener('dragover', (e) => {
      if ([...(e.dataTransfer?.items ?? [])].some((it) => it.kind === 'file')) e.preventDefault();
    });
    document.addEventListener('drop', (e) => {
      const f = [...(e.dataTransfer?.files ?? [])].find((x) => /\.(apngproj|json)$/i.test(x.name));
      if (f) { e.preventDefault(); projectApi.importFile?.(f); }
    });
  }

  // 캔버스 정보 + 설정 다이어로그 (D3)
  // 상단바: 크기·fps·길이 + 연필 아이콘(클릭=캔버스 설정). 확대율은 캔버스 오른쪽 아래에만.
  const canvasInfoEl = app.querySelector('#canvas-info');
  function _updateCanvasInfo() {
    const doc  = store.get();
    const { width: w, height: h, fps, frameCount } = doc.meta;
    const dur = (frameCount / Math.max(1, fps)).toFixed(1);
    // 캔버스 크기·fps 는 불러온 파일의 meta 에서 온다 — 글자는 textContent 로 넣어 HTML 해석을 막는다(R7-7).
    canvasInfoEl.textContent = '';
    const textEl = document.createElement('span'); textEl.className = 'ci-text'; textEl.textContent = `${w} × ${h} · ${fps}fps · ${dur}초`;
    const pencilEl = document.createElement('span'); pencilEl.className = 'ci-pencil'; pencilEl.innerHTML = iconMarkup('pencil', { size: 13 });
    canvasInfoEl.append(textEl, pencilEl);
  }
  _updateCanvasInfo();
  store.subscribe({ meta: true }, _updateCanvasInfo);

  // 확대율 표시는 화면 아래 줄(bottombar.js)이 담당한다(R23d item 6: 화면 위 .stage-zoom 은 지웠다).

  canvasInfoEl.addEventListener('click', () => _openCanvasSettings());

  function _openCanvasSettings() {
    if (document.querySelector('.canvas-settings-dialog')) return;
    const doc  = store.get();
    const { width, height, frameCount, fps } = doc.meta;
    const mb = doc.meta.motionBlur ?? { on: false, shutter: 180, phase: -90, samples: 8 };

    const dlg = document.createElement('div');
    dlg.className = 'canvas-settings-dialog';
    dlg.innerHTML = `
      <div class="cs-panel">
        <div class="cs-title">캔버스 설정</div>
        <div class="cs-row"><label>너비 (px)</label><input class="cs-input" id="cs-w" type="number" min="1" max="4096" value="${width}"></div>
        <div class="cs-row"><label>높이 (px)</label><input class="cs-input" id="cs-h" type="number" min="1" max="4096" value="${height}"></div>
        <div class="cs-row"><label>프레임 수</label><input class="cs-input" id="cs-fc" type="number" min="1" max="9999" value="${frameCount}"></div>
        <div class="cs-row"><label>FPS</label><input class="cs-input" id="cs-fps" type="number" min="1" max="120" value="${fps}"></div>
        <div class="cs-title cs-subtitle">움직임 번짐</div>
        <div class="cs-row"><label>켜기</label><input class="cs-check" id="cs-mb-on" type="checkbox" ${mb.on ? 'checked' : ''}></div>
        <div class="cs-row"><label>셔터 각도</label><input class="cs-input" id="cs-mb-shutter" type="number" min="0" max="360" value="${mb.shutter ?? 180}"></div>
        <div class="cs-row"><label>시작 위치</label><input class="cs-input" id="cs-mb-phase" type="number" min="-360" max="360" value="${mb.phase ?? -90}"></div>
        <div class="cs-row"><label>쪼개기 수</label><input class="cs-input" id="cs-mb-samples" type="number" min="2" max="64" value="${mb.samples ?? 8}"></div>
        <div class="cs-btns">
          <button id="cs-cancel">취소</button>
          <button id="cs-ok" class="accent">확인</button>
        </div>
      </div>
    `;
    document.body.appendChild(dlg);

    dlg.querySelector('#cs-cancel').addEventListener('click', () => dlg.remove());
    dlg.querySelector('#cs-ok').addEventListener('click', () => {
      const nw  = parseInt(dlg.querySelector('#cs-w').value, 10);
      const nh  = parseInt(dlg.querySelector('#cs-h').value, 10);
      const nfc = parseInt(dlg.querySelector('#cs-fc').value, 10);
      const nfps = parseInt(dlg.querySelector('#cs-fps').value, 10);
      if (!Number.isFinite(nw) || !Number.isFinite(nh) || !Number.isFinite(nfc) || !Number.isFinite(nfps)) return;
      const patch = {};
      if (nw !== width)        patch.width      = Math.max(1, nw);
      if (nh !== height)       patch.height     = Math.max(1, nh);
      if (nfc !== frameCount)  patch.frameCount = Math.max(1, nfc);
      if (nfps !== fps)        patch.fps        = Math.max(1, nfps);
      // R20-C: 움직임 번짐 설정
      const newMb = {
        on: dlg.querySelector('#cs-mb-on').checked,
        shutter: Math.max(0, Math.min(360, parseInt(dlg.querySelector('#cs-mb-shutter').value, 10) || 180)),
        phase: Math.max(-360, Math.min(360, parseInt(dlg.querySelector('#cs-mb-phase').value, 10) || -90)),
        samples: Math.max(2, Math.min(64, parseInt(dlg.querySelector('#cs-mb-samples').value, 10) || 8)),
      };
      if (JSON.stringify(newMb) !== JSON.stringify(mb)) patch.motionBlur = newMb;
      if (Object.keys(patch).length) store.apply({ type: 'setMeta', patch });
      dlg.remove();
    });
    // 배경 클릭으로 닫기
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.remove(); });
  }

  // ── 프로젝트 이름 메뉴(P7 임시) + 저장 상태 ─────────────────────────────
  const projBtn    = app.querySelector('.project-name-btn');
  const saveStatus = app.querySelector('#save-status');

  function setProjectName(name) {
    projBtn.textContent = (name || '새 프로젝트') + ' ▾';
  }
  function setSaveStatus(status) {
    const label = status === 'saving' ? '저장 중' : status === 'error' ? '저장 실패' : '저장됨';
    saveStatus.textContent = label;
    saveStatus.dataset.status = status || 'saved';
  }

  if (projectApi) {
    setProjectName(projectApi.getName?.());

    // 불러오기용 파일 입력
    const projFile = document.createElement('input');
    projFile.type = 'file';
    projFile.accept = '.apngproj,application/json';
    projFile.style.display = 'none';
    document.body.appendChild(projFile);
    projFile.addEventListener('change', () => {
      const f = projFile.files[0];
      projFile.value = '';
      if (f) projectApi.importFile?.(f);
    });

    const menu = document.createElement('div');
    menu.className = 'project-menu';
    menu.style.display = 'none';
    menu.innerHTML = `
      <button data-act="library">프로젝트 목록 · 새 프로젝트</button>
      <button data-act="snapshots">저장 시점</button>
      <button data-act="export">파일로 내보내기</button>
      <button data-act="import">파일 불러오기</button>
    `;
    document.body.appendChild(menu);

    function _closeProjMenu() { menu.style.display = 'none'; }
    projBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (menu.style.display === 'block') { _closeProjMenu(); return; }
      const r = projBtn.getBoundingClientRect();
      menu.style.left = r.left + 'px';
      menu.style.top  = (r.bottom + 4) + 'px';
      menu.style.display = 'block';
    });
    document.addEventListener('click', _closeProjMenu);
    menu.addEventListener('click', (e) => {
      const act = e.target?.dataset?.act;
      if (!act) return;
      _closeProjMenu();
      if (act === 'library') openLibrary(projectApi, { currentId: projectApi.getId?.() });
      else if (act === 'snapshots') import('../snapshots.js').then((m) => m.openSnapshots(projectApi));
      else if (act === 'export') projectApi.exportFile?.();
      else if (act === 'import') { if (isDesktop()) projectApi.openProject?.(); else projFile.click(); }
    });
  } else {
    // 데모 모드(projectApi 없음) — 저장되지 않음. 메뉴는 안내 한 줄 + "새 프로젝트로 시작"만. (item 9)
    projBtn.textContent = '데모 ▾';
    if (saveStatus) saveStatus.style.display = 'none';
    const menu = document.createElement('div');
    menu.className = 'project-menu';
    menu.style.display = 'none';
    menu.innerHTML = `
      <div class="project-menu-note">데모 모드 — 저장되지 않음</div>
      <button data-act="new">새 프로젝트로 시작</button>
    `;
    document.body.appendChild(menu);
    function _closeDemoMenu() { menu.style.display = 'none'; }
    projBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (menu.style.display === 'block') { _closeDemoMenu(); return; }
      const r = projBtn.getBoundingClientRect();
      menu.style.left = r.left + 'px';
      menu.style.top  = (r.bottom + 4) + 'px';
      menu.style.display = 'block';
    });
    document.addEventListener('click', _closeDemoMenu);
    menu.addEventListener('click', (e) => {
      if (e.target?.dataset?.act !== 'new') return;
      _closeDemoMenu();
      // demo 파라미터를 빼고 일반 모드로 — 새/마지막 프로젝트가 열린다.
      location.href = location.pathname;
    });
  }

  // 작업 공간 초기화(배치 저장값 비우고 새로고침) — 메뉴 "보기 › 작업 공간 초기화"에서 호출(R23 뒤 단계에 메뉴 연결).
  function resetWorkspaceAndReload() {
    resetWorkspace();
    if (typeof window !== 'undefined' && window.__noReload) return;
    location.reload();
  }
  if (typeof window !== 'undefined') window.__resetWorkspace = resetWorkspaceAndReload;

  return { stage, playback, setSaveStatus, setProjectName, rightDock, leftDock, resetWorkspace: resetWorkspaceAndReload };
}
