// 렌더 엔진 — createRenderEngine() + renderFrame(ctx, doc, f, opts)
import { evalCamera } from '../anim/evaluate.js';
import { localWithFollow } from '../anim/world.js';
import { composeTransforms, applyCamera, cameraScreenTr } from './matrix.js';
import { is3D, viewFor, isDefaultView, mul3, fromAffine, isIdentityAff, localAff, space3DOn, planeLin } from '../anim/three-d.js';
import { evalLights, hasLights, litLayer, shadowsActive, materialOf } from '../anim/lights.js';
import { makeLighter } from './lighting.js';
import { flatLocalRect, flatOutputRect } from './flat-bounds.js';
import { innerFrame, groupHidden } from '../anim/time.js';
import { plane3D, depthOrder } from '../anim/space3d.js';
import { drawPerspective } from './persp.js';
import { blendToComposite } from './blend.js';

const _IDENTITY_TR = { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0, alpha: 1 };
import { createPool }  from './pool.js';
import { createCache } from './cache.js';
import { renderMask as _renderMask } from './mask.js';
import { createGLContext }   from './gpu/context.js';
import { createTexturePool } from './gpu/textures.js';
import { createUploader }    from './gpu/upload.js';
import { createGpuBlur }     from './gpu/blur.js';
import { createGpuCompositor } from './gpu/composite.js';
import { createGpuFrame, gpuBlendSupported } from './gpu/frame-gpu.js';

import { renderImageLayer }    from './layers/image.js';
import { renderAnimLayer }     from './layers/anim.js';
import { renderTextLayer }     from './layers/text.js';
import { renderShapeLayer }    from './layers/shape.js';
import { renderGroupLayer }    from './layers/group.js';
import { renderInstanceLayer } from './layers/instance.js';
import { renderAdjustLayer }   from './layers/adjust-layer.js';
import { renderEffectLayer }   from './layers/effect.js';

// opts:
//   createCanvas: (w, h) => canvas (필수)
//   effects:  Map<effectId, { render }> (선택)
//   assets:   { getBitmap, getAnimFrames } (선택)
//   motions:  Map<motionId, { evaluate }> (선택)
//   maxCachePx: number (선택, 기본 64MP)
//   readFrequently: boolean (선택, 기본 true) — R34c-0. 작업 캔버스에 willReadFrequently 를 준다. false 로 끈다.
//   renderer: 'cpu' | 'gpu' (선택, 기본 'cpu') — 'gpu' 인데 WebGL2 가 없으면 조용히 CPU 로 동작한다.
//     R34a 단계: GPU 는 아직 흐림(blur)만 담당한다. 합성·효과는 CPU. stats().renderer 에 실제 쓴 값을 남긴다.
// R41: 섞기 모드를 GPU 셰이더로 얹을 수 있는 레이어 종류 — 결과를 그림 한 장(같은 크기)으로 출력에 얹는 렌더러만.
//   글자는 크게 그린 것을 줄여 얹어서(가장자리 값이 8비트로 한 번 더 반올림됨) 가장자리가 4~5 까지 달라진다 → 되가져와 CPU.
//   도형은 칠·테두리를 따로 얹고, 인스턴스·보정은 아래를 읽거나 여러 번 얹을 수 있어 되가져와 CPU 로 그린다.
const _GPU_BLEND_TYPES = new Set(['image', 'anim', 'effect', 'group']);

export function createRenderEngine(opts = {}) {
  const { createCanvas, effects, assets, motions, maxCachePx, renderer, readFrequently } = opts;
  // R53: createGLCanvas = GPU 합성 캔버스를 만드는 함수(미리보기는 OffscreenCanvas 를 넘겨 "화면에 바로 보여 주기"를 쓴다).
  //   없으면 createCanvas 로 만든다(지금과 같음).
  const createGLCanvas = opts.createGLCanvas ?? createCanvas;
  // R50: fullFlat = 3D 판 줄이기를 끈다(시험·측정에서 예전 방식과 비교할 때만). 그림 결과는 같다.
  const fullFlat = !!opts.fullFlat;
  // R55: fullShadowMaps = 그림자 판을 예전처럼 판 전체로 지우고·읽는다(시험·측정에서 비교할 때만). 그림 결과는 같다.
  const fullShadowMaps = !!opts.fullShadowMaps;
  let _shadowReadPx = 0;
  // R38: 시간 재기(기본 꺼짐). 켜면 레이어마다 "자기 시간"(자식 제외)을 종류·효과별로 모은다. 그림 결과는 같다.
  let _profile = opts.profile ? _newProfile() : null;
  const _pstack = [];
  if (!createCanvas) throw new Error('createCanvas 함수가 필요합니다.');

  // R34c-0: readFrequently(기본 켜짐) — 작업 캔버스를 CPU 메모리에 두어 getImageData 대기를 없앤다(pool.js 참고).
  // R34e: 켜 두는 이유는 속도가 아니라 기기 간 같은 그림이다(docs/r34e-결과.md).
  //   - 켬: 실제 GPU(Intel Arc 130V)의 결과가 자동 테스트 환경(그래픽카드 없음)과 보이는 값 최대 2.33 이하 — 허용 기준 안.
  //   - 끔: 도형·빛 가장자리를 그래픽카드가 그려 보이는 값 최대 9~43 차이 — 허용 기준 밖.
  //   - 속도: 메모리 정리(R34d) 뒤 다시 재면 끔/켬 차이 없음(1080p x1.01). R34c-0 의 x0.86 은 메모리가 쌓인 상태에서 잰 값.
  //   끄려면 readFrequently: false(기준 렌더러가 아니게 된다).
  const _readFrequently = readFrequently !== false;
  const pool  = createPool(createCanvas, undefined, { readFrequently: _readFrequently });
  const cache = createCache(createCanvas, maxCachePx);

  // R34a: GPU 렌더(시험). 'gpu' 요청 + WebGL2 가능할 때만 _gpu 가 생긴다. 실패·분실 시 CPU 로 동작.
  let _gpu = null;
  let _rendererActual = 'cpu';
  if (renderer === 'gpu') {
    _gpu = _setupGpu(createCanvas);
    _rendererActual = _gpu ? 'gpu' : 'cpu';
  }
  function _setupGpu(mk) {
    try {
      const glctx = createGLContext(mk);
      if (!glctx) return null;
      const texPool  = createTexturePool(glctx.gl);
      const uploader = createUploader(glctx.gl);
      const blur     = createGpuBlur(glctx.gl, texPool, uploader);
      // R40: 이미지 합성용 GPU(따로 된 컨텍스트 — 미리 곱한 알파로 겹쳐 2D 캔버스에 바로 얹는다). 못 만들면 null(합성은 CPU).
      const comp     = createGpuCompositor(createGLCanvas ?? mk);   // R53
      return { glctx, texPool, uploader, blur, comp };
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('GPU 렌더 준비 실패 — CPU 로 동작합니다.', err);
      return null;
    }
  }

  let _totalRenders = 0;
  let _totalHits    = 0;
  let _totalMisses  = 0;
  let _lastAdjustRuns = 0;
  let _lastMs       = 0;

  function invalidate(layerId) { cache.invalidate(layerId); }

  // 지금 프레임에 쓸 흐림 서비스. GPU 가 살아 있으면 GPU 흐림, 아니면 null(소비자가 CPU blur.js 사용).
  //   컨텍스트를 잃었으면 CPU 로 영구 전환(경고는 context.js 가 한 번만 냈다).
  function _activeBlur() {
    if (!_gpu) return null;
    if (_gpu.glctx.isLost()) { _gpu = null; _rendererActual = 'cpu'; return null; }
    return _gpu.blur;
  }

  async function prepare(_doc) {
    // 에셋 사전 로드, 캐시 준비 등 (현재는 stub)
  }

  // ─── 메인 렌더 함수 ────────────────────────────────────────────────────
  // ctx: CanvasRenderingContext2D (또는 OffscreenCanvasRenderingContext2D)
  // doc: 문서 스냅샷
  // f:   프레임 번호 (0-based; f=frameCount도 허용, 루프 보장)
  // opts: { scale=1, quality='final', view? }
  //   scale:   출력 캔버스 크기 = 문서 크기(또는 view 크기) × scale
  //   quality: 'final' | 'draft' (draft는 절반 해상도로 렌더 후 확대)
  //   view:    { x, y, w, h } doc 좌표 가시 영역 — 지정 시 해당 영역만 렌더
  // R53: gpuDirect = GPU 로 그린 프레임을 출력 캔버스(ctx)에 옮기지 않고 그림(ImageBitmap)으로 넘긴다 — 화면이 그대로 띄운다.
  //   그렇게 끝났으면 takeDirect() 가 그 그림을 준다(한 번 가져가면 비움). GPU 판에 아무것도 안 그렸거나,
  //   GPU 캔버스가 그림 넘기기(transferToImageBitmap)를 못 하면 예전처럼 ctx 에 그려지고 takeDirect() 는 null.
  let _wantDirect = false, _directBmp = null;
  function takeDirect() { const b = _directBmp; _directBmp = null; return b; }
  function renderFrame(ctx, doc, f, frameOpts = {}) {
    _wantDirect = !!frameOpts.gpuDirect;
    if (_directBmp) { _directBmp.close?.(); _directBmp = null; }
    const t0 = (typeof performance !== 'undefined') ? performance.now() : 0;
    const { scale = 1, quality = 'final', view } = frameOpts;
    const { width, height } = doc.meta;

    cache.resetFrameStats();
    pool.resetBorrowStats();

    const renderScale = (quality === 'draft') ? scale * 0.5 : scale;

    // view 있으면 view 영역만, 없으면 전체 문서 크기
    const renderW = view
      ? Math.max(1, Math.ceil(view.w * renderScale))
      : Math.max(1, Math.round(width  * renderScale));
    const renderH = view
      ? Math.max(1, Math.ceil(view.h * renderScale))
      : Math.max(1, Math.round(height * renderScale));

    let workCtx    = ctx;
    let workCanvas = null;

    if (renderScale !== 1 || quality === 'draft' || view) {
      workCanvas = pool.borrow(renderW, renderH);
      workCtx    = workCanvas.getContext('2d');
    }

    _doRender(workCtx, doc, f, renderW, renderH, renderScale, view, quality);

    if (workCanvas) {
      const outW = view
        ? Math.max(1, Math.ceil(view.w * scale))
        : Math.max(1, Math.round(width  * scale));
      const outH = view
        ? Math.max(1, Math.ceil(view.h * scale))
        : Math.max(1, Math.round(height * scale));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, outW, outH);
      // A1: pool 정렬로 캔버스가 renderW×renderH보다 클 수 있음 → 실제 내용 영역만 지정
      ctx.drawImage(workCanvas, 0, 0, renderW, renderH, 0, 0, outW, outH);
      pool.release(workCanvas);
    }

    // R34d: 렌더 한 번 끝 — 오래 안 쓴 작업 캔버스를 놓는다(메모리가 지금 장면에 필요한 만큼으로 줄어든다).
    pool.tick();

    _totalRenders++;
    _totalHits    += cache.getLastHits();
    _totalMisses  += cache.getLastMisses();
    _lastAdjustRuns = cache.getAdjustCount();
    _lastMs = (typeof performance !== 'undefined') ? performance.now() - t0 : 0;
    if (_profile) { _profile.frames++; _profile.totalMs += _lastMs; }
  }

  function _newProfile() { return { frames: 0, totalMs: 0, byKey: {} }; }
  // R38: 시간 재기 켜기/끄기·읽기. 읽은 값은 복사본(프레임 수·합계 ms·종류별 { ms, count }).
  function setProfile(on) { _profile = on ? _newProfile() : null; }
  function getProfile() { return _profile ? JSON.parse(JSON.stringify(_profile)) : null; }

  function _doRender(ctx, doc, f, width, height, renderScale = 1, view, quality = 'final') {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // 배경 doc.meta.background에서 읽기
    const bg = doc.meta.background;
    if (bg) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (bg.type === 'solid' && bg.color) {
        ctx.fillStyle = bg.color;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
    }

    // view 있으면 doc 좌표 (view.x, view.y)를 캔버스 (0, 0)에 대응
    if (view) {
      ctx.translate(-view.x * renderScale, -view.y * renderScale);
    }

    const { frameCount } = doc.meta;

    // docWidth/docHeight: renderScale 적용 픽셀 크기 (레이어 좌표 변환 기준)
    const docWidth  = Math.max(1, Math.round(doc.meta.width  * renderScale));
    const docHeight = Math.max(1, Math.round(doc.meta.height * renderScale));

    // view 오프셋(물리 픽셀) — 레이어 렌더러가 작업 캔버스에 translate로 적용
    const viewOffsetX = view ? Math.round(view.x * renderScale) : 0;
    const viewOffsetY = view ? Math.round(view.y * renderScale) : 0;

    // 합성은 전부 문서 단위로 한다. renderScale 은 leaf 렌더러에 넘기기 직전
    // (_renderLayer)에서 한 번만 곱한다 — 배율에 따라 위치가 틀어지지 않도록.
    // R8-1: 카메라는 더 이상 합성 부모가 아니다(줌 1에서 이동 불가). 가운데 축척+이동 아핀으로
    //   리프마다 applyCamera 로 얹는다. 루트 부모는 항등. 그룹/인스턴스는 문서 단위로 합성된다.
    const cam   = evalCamera(doc, f);
    const camScr = cameraScreenTr(cam, doc.meta.width, doc.meta.height);

    const rctx = {
      doc,
      f,
      width,
      height,
      docWidth,
      docHeight,
      rawDocWidth:  doc.meta.width,   // 이펙트에 전달하는 문서 단위 크기
      rawDocHeight: doc.meta.height,
      viewOffsetX,
      viewOffsetY,
      frameCount,
      fps:          doc.meta.fps || 12, // R30: 실사 효과가 실제 시간(초)을 계산할 때
      motions:      motions      ?? null,
      effects:      effects      ?? null,
      assets:       assets       ?? { getBitmap: () => null, getAnimFrames: () => null },
      pool,
      cache,
      createCanvas,
      renderScale,
      quality,           // R20-C: draft(절반)·재생 중이면 번짐 samples 를 줄인다
      camScr,            // R8-1: leaf 에서 applyCamera 로 얹는 카메라(가운데 축척+이동)
      view3:        viewFor(doc, f), // R47: 3D 시점은 바깥(맨 위) 프레임 기준 하나(시간 그룹 안에서도 같은 카메라)
      par3:         null,            // R47: 바깥 3D 그룹들이 합쳐 준 아핀(그룹 렌더가 채움)
      lights3:      hasLights(doc) ? evalLights(doc, f) : null,   // R49: 켜진 조명(맨 위 프레임 기준). 없으면 null = 예전 그대로
      casters:      null,            // R49: 그림자 드리우는 3D 레이어(아래에서 채움)
      blur:         _activeBlur(), // R34a: GPU 흐림 서비스(없으면 null → CPU blur.js). 효과 env 로도 내려간다.
      renderMask: null,
    };

    rctx.renderMask = function renderMaskFn(sourceLayer, frame, w, h, maskOpts) {
      return _renderMask(sourceLayer, frame, w, h, maskOpts, pool, (maskCtx) => {
        // 마스크 캔버스도 view 크기: view 오프셋을 먼저 적용해 좌표 일치
        if (viewOffsetX || viewOffsetY) {
          maskCtx.translate(-viewOffsetX, -viewOffsetY);
        }
        // 효과 소스 슬롯(ignoreVisible)은 숨김 레이어도 재료로 그린다.
        if (maskOpts?.ignoreVisible || sourceLayer.visible !== false) {
          _renderLayer(maskCtx, sourceLayer, _IDENTITY_TR, rctx);
        }
      });
    };

    // R49: 그림자 — 드리우는 3D 레이어마다 평평한 그림(알파)을 미리 한 번 그려 둔다(받는 레이어가 먼저 그려져도 쓸 수 있게).
    _shadowReadPx = 0;
    if (rctx.lights3 && shadowsActive(doc)) {
      const t0 = _profile ? performance.now() : 0;
      rctx.casters = _buildCasters(ctx, doc, rctx);
      if (_profile) { const e = _profile.byKey['그림자 판 만들기'] ?? (_profile.byKey['그림자 판 만들기'] = { ms: 0, count: 0 }); e.ms += performance.now() - t0; e.count++; }   // R55: 재기
    }

    // R41: GPU 프레임 — 한 프레임을 GPU 판 위에서 겹치고 맨 끝에 한 번만 CPU 캔버스로 되가져온다.
    //   GPU 가 꺼져 있으면 아래 for 문은 예전(CPU)과 같다.
    const gf = _activeFrame();
    if (!gf) {
      for (const layerId of depthOrder(doc, doc.order, f, rctx.motions, _IDENTITY_TR, null, rctx.view3)) {
        const layer = doc.layers[layerId];
        if (!layer || layer.visible === false) continue;
        // 레이어 하나가 터져도 프레임 전체가 멈추지 않게 그 레이어만 건너뛴다(R7-6). 경고는 한 번만.
        try { _renderLayer(ctx, layer, _IDENTITY_TR, rctx); }
        catch (err) { _warnLayerError(layer?.id, err); }
      }
      return;
    }
    _renderGpuFrame(ctx, doc, rctx, gf, width, height);
  }

  // R49: 그림자 드리우는 3D 레이어 모으기. 맨 위와 그룹 안(인스턴스 안은 빼고)을 그리기와 같은 규칙으로 따라간다.
  //   그림자 맵 = 출력 범위를 사방 절반씩 넓힌 곳(가로·세로 2배)을 절반 해상도로 — 출력과 같은 픽셀 수, 가장자리는 조금 부드럽다.
  function _buildCasters(ctx, doc, rctx) {
    const T = ctx.getTransform();
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const { motions: mot, renderScale, camScr, frameCount } = rctx;
    const rs = renderScale || 1;
    const A = mul3(fromAffine(T), [rs * camScr.z, 0, rs * camScr.tx, 0, rs * camScr.z, rs * camScr.ty, 0, 0, 1]);
    const sc = 0.5, ox = -W / 2, oy = -H / 2, mw = W, mh = H;
    const out = [];
    const walk = (ids, parentTr, par3, fc) => {
      for (const id of ids) {
        const l = doc.layers[id];
        if (!l || l.visible === false) continue;
        const wtr = composeTransforms(parentTr, localWithFollow(doc, id, fc, mot));
        if (l.type === 'group') {
          if (l.time && groupHidden(l, fc, frameCount)) continue;
          let p3 = par3;
          if (is3D(l) && space3DOn(doc)) {
            const pl = plane3D(doc, l, fc, mot, parentTr, par3, { x: wtr.x ?? 0, y: wtr.y ?? 0 });
            const a = pl.aff ?? localAff(pl.P, pl.t3);
            if (!isIdentityAff(a)) p3 = a;
          }
          walk(l.childOrder ?? [], { ...wtr, alpha: 1 }, p3, l.time ? innerFrame(l, fc, frameCount) : fc);
          continue;
        }
        if (!is3D(l) || !materialOf(l).cast) continue;
        const alpha = (wtr.alpha ?? 1) * (l.opacity ?? 1);
        if (alpha < 0.004) continue;
        const pl = plane3D(doc, l, fc, mot, parentTr, par3, { x: wtr.x ?? 0, y: wtr.y ?? 0 });
        const lin = planeLin(pl.P, pl.aff ? { aff: pl.aff } : pl.t3);
        const sTr = _scaleWorldTr(applyCamera(wtr, camScr), renderScale);
        const flatLayer = (l.blend && l.blend !== 'normal') ? { ...l, blend: 'normal' } : l;
        const M = { a: sc * T.a, b: sc * T.b, c: sc * T.c, d: sc * T.d, e: sc * (T.e - ox), f: sc * (T.f - oy) };
        // R55: 그림이 차지하는 자리(flat-bounds)만 지우고·읽는다. 모르는 경우(효과·글자 등)는 예전처럼 판 전체.
        //   그 밖의 자리는 그림이 닿지 않으므로 알파 0 — 결과는 판 전체를 읽을 때와 같다.
        let bx0 = 0, by0 = 0, bx1 = mw, by1 = mh;
        if (!fullShadowMaps) {
          const lr = flatLocalRect(flatLayer, sTr, rctx);
          const r = lr ? flatOutputRect(lr, sTr, M) : null;
          if (r) { bx0 = Math.max(0, r.x0); by0 = Math.max(0, r.y0); bx1 = Math.min(mw, r.x1); by1 = Math.min(mh, r.y1); }
        }
        const a = new Uint8Array(mw * mh);
        if (bx1 > bx0 && by1 > by0) {
          const cv = rctx.pool.borrow(mw, mh);
          const cc = cv.getContext('2d');
          cc.setTransform(1, 0, 0, 1, 0, 0); cc.clearRect(bx0, by0, bx1 - bx0, by1 - by0);
          cc.setTransform(M.a, M.b, M.c, M.d, M.e, M.f);
          cc.globalAlpha = 1; cc.globalCompositeOperation = 'source-over';
          _drawLeafAt(cc, flatLayer, l.type, sTr, alpha, fc === rctx.f ? rctx : { ...rctx, f: fc });
          cc.setTransform(1, 0, 0, 1, 0, 0);
          const bw = bx1 - bx0, bh = by1 - by0;
          _shadowReadPx += bw * bh;
          const d = cc.getImageData(bx0, by0, bw, bh).data;
          for (let y = 0; y < bh; y++) { let i = (by0 + y) * mw + bx0, j = y * bw * 4 + 3; for (let x = 0; x < bw; x++, i++, j += 4) a[i] = d[j]; }
          rctx.pool.release(cv);
        }
        out.push({ id, lin, A, map: { a, w: mw, h: mh, ox, oy, s: sc } });
      }
    };
    walk(doc.order, _IDENTITY_TR, null, rctx.f);
    return out;
  }

  // R41: GPU 프레임 그리기.
  //   판(stage, CPU 캔버스) 상태: 'empty' | 'over'(투명 바탕에 그린 레이어 — GPU 판 위에 보통 겹치기로 얹을 것)
  //                               | 'full'(GPU 판 전체를 되가져와 그 위에 그림 — 다시 올려 GPU 판을 바꿀 것)
  //   - 이미지 레이어(gpuSink): 판을 먼저 비우고 GPU 판에 바로 그린다.
  //   - 아래를 읽지 않는 CPU 레이어(보통 섞기): 판에 그린다('over').
  //   - 섞기 모드 레이어(그림 한 장으로 얹는 종류): 보통 섞기로 따로 그려 GPU 섞기 셰이더로 얹는다.
  //   - 보정 레이어(빠른 경로): GPU 보정 셰이더. 그 밖에 아래를 읽는 레이어: 되가져와('full') CPU 로 그린다.
  function _renderGpuFrame(ctx, doc, rctx, gf, width, height) {
    const { frame: fr, comp } = gf;
    const base = ctx.getTransform();
    // R42: 출력 캔버스가 정확히 이 크기면 그것을 판으로 쓴다 — GPU 를 한 번도 안 쓰는 프레임(글자만 등)은 CPU 와 같은 비용.
    const ownStage = !(ctx.canvas && ctx.canvas.width === width && ctx.canvas.height === height);
    const stage = ownStage ? pool.borrow(width, height) : ctx.canvas;
    const sc = ownStage ? stage.getContext('2d') : ctx;
    let state = 'empty', sinks = 0;
    let gpuDirty = false;   // GPU 판에 무언가 그렸나. 아직 아니면 판(stage)이 곧 화면 전체 — 올리기·되가져오기를 건너뛴다.
    const prof = (key, fn) => {
      if (!_profile) return fn();
      try { sc.getImageData(0, 0, 1, 1); } catch {}
      const t0 = performance.now();
      const r = fn();
      fr.sync();
      const e = _profile.byKey[key] ?? (_profile.byKey[key] = { ms: 0, count: 0 });
      e.ms += performance.now() - t0; e.count++;
      if (_pstack.length) _pstack[_pstack.length - 1] += performance.now() - t0;
      return r;
    };
    const resetStage = () => {
      sc.setTransform(1, 0, 0, 1, 0, 0);
      sc.globalAlpha = 1; sc.globalCompositeOperation = 'source-over';
      sc.clearRect(0, 0, width, height);
    };
    const flushStage = () => {
      if (state === 'empty') return;
      const s = state;
      prof('GPU 올리기', () => { if (s === 'over' && gpuDirty) fr.compositeCanvas(stage, 'normal'); else fr.replaceFromCanvas(stage); });
      resetStage(); sc.setTransform(base);
      state = 'empty'; gpuDirty = true;
    };
    // 판에 지금까지의 화면 전체를 받는다(아래를 읽는 CPU 그리기 전에)
    const materialize = () => {
      if (state === 'full') return;
      if (!gpuDirty) { state = 'full'; return; }   // GPU 판이 비어 있으면 판이 이미 화면 전체
      flushStage();
      prof('GPU 되가져오기', () => {
        fr.present();
        resetStage();
        sc.drawImage(comp.canvas, 0, 0, width, height, 0, 0, width, height);
      });
      sc.setTransform(base);
      state = 'full';
    };

    comp.newFrame(width, height);
    fr.begin(width, height);
    // 배경(단색)은 판에 그려 첫 GPU 동작 때 함께 올린다
    resetStage();
    const bg = doc.meta.background;
    if (bg && bg.type === 'solid' && bg.color) { sc.fillStyle = bg.color; sc.fillRect(0, 0, width, height); state = 'over'; }
    sc.setTransform(base);

    rctx.mainCtx = sc;
    rctx.baseMatrix = base;
    rctx.gpuSink = (item) => {
      flushStage();
      fr.drawInto(comp.bounds(item), (back) => { comp.prepFbo(back); comp.draw(item); });
      sinks++; gpuDirty = true;
    };
    // CPU 가 판에 그리기 직전. needBackdrop = 아래 화면을 읽는 그리기(예: 밝기 채널의 source-atop)
    rctx.gpuFlush = (needBackdrop) => { if (needBackdrop) materialize(); else if (state === 'empty') state = 'over'; };
    rctx.gpuNeedBackdrop = () => materialize();
    // R42: 효과 레이어의 카메라 후처리(입자감·빛 번짐·얹기)를 GPU 에서. upload 는 효과가 그리는 중에(재료 캔버스가 살아 있을 때),
    //   composite 는 효과가 끝난 뒤 순서대로 GPU 판에 얹는다.
    rctx.gpuEffect = {
      begin: (job) => prof('GPU 올리기', () => fr.effectBegin(job)),
      small: (qw, qh) => prof('GPU 되가져오기', () => fr.effectSmall(qw, qh)),
      finish: (job) => prof('GPU 올리기', () => fr.effectFinish(job)),
      composite: (h, o) => {
        flushStage();
        prof('GPU 효과 후처리', () => fr.effectPost(h, o));
        sinks++; gpuDirty = true;
      },
    };
    // R48: 3D 레이어 원근을 GPU 에서(평평한 판만 CPU 로 그려 올림). 출력 판(sc)에 보통 섞기로 그릴 때만.
    rctx.gpuPersp = (plan, alpha, light = null) => {
      if (light && !fr.perspLightOk(light)) return false;   // R54: 조명·그림자 판이 너무 많으면 CPU
      flushStage();
      prof('GPU 원근', () => fr.persp(plan, alpha, light));
      sinks++; gpuDirty = true;
      return true;
    };
    rctx.gpuAdjust = (adj) => {
      if (state === 'full') return false;       // 이미 CPU 에 전체가 있으면 CPU 로(왕복이 더 늘지 않게)
      flushStage();
      prof('GPU 보정', () => fr.adjust(adj));
      gpuDirty = true;
      return true;
    };

    for (const layerId of depthOrder(doc, doc.order, rctx.f, rctx.motions, _IDENTITY_TR, null, rctx.view3)) {
      const layer = doc.layers[layerId];
      if (!layer || layer.visible === false) continue;
      try {
        const blend = layer.blend && layer.blend !== 'normal' ? layer.blend : null;
        if (!blend) {
          // 판에 그려질 수 있으면 'over' 로. 이미지 종류는 GPU 로 갔으면(sinks 증가) 판이 비어 있다 — 쓸데없는 올리기를 막는다.
          //   아래를 읽는 레이어는 각 렌더러가 gpuNeedBackdrop 을 부른다.
          // R48: 3D 레이어도 GPU 로 바로 얹힐 수 있다(원근으로 그려지지 않으면 아래에서 'over')
          const img = layer.type === 'image' || layer.type === 'anim' || layer.type === 'effect' || (is3D(layer) && layer.type !== 'group');
          if (!img && layer.type !== 'adjust' && state === 'empty') state = 'over';
          const n0 = sinks;
          _renderLayer(sc, layer, _IDENTITY_TR, rctx);
          if (img && sinks === n0 && state === 'empty') state = 'over';
        } else if (_GPU_BLEND_TYPES.has(layer.type) && gpuBlendSupported(blend)) {
          // 보통 섞기로 따로 그린 뒤 GPU 섞기 셰이더로 얹는다(그림 한 장으로 얹는 레이어라 결과가 같다)
          flushStage();
          const own = pool.borrow(width, height);
          const oc = own.getContext('2d');
          oc.setTransform(base);
          _renderLayer(oc, { ...layer, blend: 'normal' }, _IDENTITY_TR, rctx);
          prof('GPU 올리기', () => { if (gpuDirty) fr.compositeCanvas(own, blend); else fr.replaceFromCanvas(own); });
          pool.release(own);
          gpuDirty = true;
        } else {
          materialize();
          _renderLayer(sc, layer, _IDENTITY_TR, rctx);
        }
      } catch (err) { _warnLayerError(layer?.id, err); }
    }

    // 끝: GPU 판을 한 번 되가져와 출력 캔버스에 얹는다
    if (state === 'full' || !gpuDirty) {
      if (ownStage) {
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(stage, 0, 0);
        ctx.restore();
      }
    } else if (_wantDirect && typeof comp.canvas.transferToImageBitmap === 'function') {
      // R53: 되가져오지 않고 GPU 캔버스의 그림을 그대로 넘긴다(복사 없음). ctx 는 비워 둔다 — 화면이 이 그림을 띄운다.
      flushStage();
      prof('GPU 화면에 바로', () => { fr.present(); _directBmp = comp.canvas.transferToImageBitmap(); });
    } else {
      flushStage();
      prof('GPU 되가져오기', () => {
        fr.present();
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(comp.canvas, 0, 0, width, height, 0, 0, width, height);
        ctx.restore();
      });
    }
    if (ownStage) pool.release(stage);
    rctx.mainCtx = rctx.gpuSink = rctx.gpuFlush = rctx.gpuNeedBackdrop = rctx.gpuAdjust = rctx.gpuEffect = rctx.gpuPersp = null;
  }

  // R41: 지금 쓸 GPU 프레임(합성기 + 프레임 판). 잃었으면 CPU 로 영구 전환.
  function _activeFrame() {
    const comp = _activeComp();
    if (!comp) return null;
    if (!_gpu.frame) {
      try { _gpu.frame = createGpuFrame(comp.gl, comp.texPool, comp.canvas); }
      catch (err) { if (typeof console !== 'undefined') console.warn('GPU 프레임 준비 실패 — CPU 로 동작합니다.', err); _gpu.comp.dispose(); _gpu.comp = null; return null; }
    }
    return { comp, frame: _gpu.frame };
  }

  // R40: 지금 쓸 GPU 합성기. 잃었으면 CPU 로 영구 전환.
  function _activeComp() {
    if (!_gpu?.comp) return null;
    if (_gpu.comp.isLost()) { _gpu.frame?.dispose(); _gpu.frame = null; _gpu.comp.dispose(); _gpu.comp = null; return null; }
    return _gpu.comp;
  }

  let _warnedLayerError = false;
  function _warnLayerError(layerId, err) {
    if (_warnedLayerError) return;
    _warnedLayerError = true;
    if (typeof console !== 'undefined') console.warn('레이어 렌더 중 오류 — 해당 레이어를 건너뜁니다:', layerId, err);
  }

  function _profileKey(layer) {
    let k = layer.type === 'effect' ? `효과:${layer.effectId}` : layer.type;
    if (layer.fxOrder?.length) k += `+쌓은효과(${layer.fxOrder.map((id) => layer.fx?.[id]?.effectId).filter(Boolean).join(',')})`;
    if (layer.masks?.length || layer.mask) k += '+가리기';
    return k;
  }
  function _renderLayer(outputCtx, layer, parentTr, rctx) {
    if (!_profile) return _renderLayerInner(outputCtx, layer, parentTr, rctx);
    try { outputCtx.getImageData(0, 0, 1, 1); } catch {}   // 앞선 그리기를 먼저 끝냄
    const t0 = performance.now();
    _pstack.push(0);
    try {
      _renderLayerInner(outputCtx, layer, parentTr, rctx);
      // 2D 캔버스는 그리기 명령을 모았다가 픽셀을 읽을 때 한꺼번에 처리한다. 재는 동안에는 1픽셀을 읽어
      //   이 레이어의 그리기를 여기서 끝내게 한다(안 그러면 다음에 픽셀을 읽는 레이어가 시간을 다 뒤집어쓴다).
      try { outputCtx.getImageData(0, 0, 1, 1); } catch {}
    }
    finally {
      const dt = performance.now() - t0;
      const child = _pstack.pop();
      if (_pstack.length) _pstack[_pstack.length - 1] += dt;
      const key = _profileKey(layer);
      const e = _profile.byKey[key] ?? (_profile.byKey[key] = { ms: 0, count: 0 });
      e.ms += dt - child; e.count++;
    }
  }
  function _renderLayerInner(outputCtx, layer, parentTr, rctx) {
    const { doc, f, motions: mot, renderScale, camScr } = rctx;
    // R20-A: 따라가기(follow) 포함 로컬 변형. follow 없으면 evalTransform 과 동일(결과 불변).
    const localTr   = localWithFollow(doc, layer.id, f, mot);
    const worldTr   = composeTransforms(parentTr, localTr);  // 문서 단위(카메라 없음)
    const opacity   = layer.opacity ?? 1;
    const totalAlpha = (worldTr.alpha ?? 1) * opacity;

    if (totalAlpha < 0.004) return;

    const type = layer.type;
    const childRenderFn = (offCtx, child, groupParentTr, childRctx) => {
      _renderLayer(offCtx, child, groupParentTr, childRctx ?? rctx);
    };

    // group·instance 는 geometry 를 직접 쓰지 않고 자식에게 worldTr 을 그대로 넘긴다
    // → 문서 단위 worldTr 을 그대로 전달하고, renderScale 은 각 leaf 가 곱한다.
    if (type === 'group') {
      // R47: 3D 그룹 — 그룹의 깊이·X/Y 회전을 안의 3D 레이어에 물려준다(rctx.par3). 변환이 없으면 그대로.
      let gctx = rctx;
      if (is3D(layer) && space3DOn(doc)) {
        const pl = plane3D(doc, layer, f, mot, parentTr, rctx.par3, { x: worldTr.x ?? 0, y: worldTr.y ?? 0 });
        const a = pl.aff ?? localAff(pl.P, pl.t3);
        if (!isIdentityAff(a)) gctx = { ...rctx, par3: a };
      }
      renderGroupLayer(outputCtx, layer, worldTr, totalAlpha, gctx, childRenderFn);
      return;
    }
    if (type === 'instance') {
      renderInstanceLayer(outputCtx, layer, worldTr, totalAlpha, rctx, childRenderFn);
      return;
    }

    // leaf: 카메라(가운데 축척+이동)를 얹은 뒤, renderScale 을 여기서 한 번만 곱한다.
    //   그룹/인스턴스는 위에서 문서 단위 worldTr 로 처리했고, 자식 leaf 들이 각자 카메라를 얹는다.
    //   scope=full 이펙트는 출력 프레임 전체를 덮는 후처리라 카메라로 옮기지 않는다(소스는 이미 카메라 적용됨).
    const isFullEffect = (type === 'effect') && (!layer.scope || layer.scope === 'full');
    const screenTr = isFullEffect ? worldTr : applyCamera(worldTr, camScr);
    const sTr = _scaleWorldTr(screenTr, renderScale);

    // R45: 3D 레이어 — 깊이·X/Y 회전이 하나라도 있으면 원근으로 그린다(모두 0 이면 아래 2D 경로 그대로 = 픽셀 동일).
    if (!isFullEffect && is3D(layer)) {
      // R47: 3D 부모(3D 그룹 rctx.par3 · 3D 따라가기 대상)가 있으면 합친 아핀으로 그린다.
      const pl = plane3D(doc, layer, f, mot, parentTr, rctx.par3, { x: worldTr.x ?? 0, y: worldTr.y ?? 0 });
      const t3 = pl.aff ? { aff: pl.aff } : pl.t3;
      // R46: 3D 카메라가 켜져 있으면 판이 평평해도 시점이 바뀌므로 원근으로 그린다(기본 시점과 같으면 2D 경로).
      const view = rctx.view3 ?? viewFor(doc, f);
      const flat = pl.aff ? isIdentityAff(pl.aff) : !(pl.t3.z || pl.t3.rx || pl.t3.ry);
      // R49: 조명을 받는 레이어는 평평해도 밝기가 바뀌므로 이 경로로(조명이 없으면 lit = false → 예전 그대로).
      const lit = !!rctx.lights3 && litLayer(doc, layer);
      if (!flat || !isDefaultView(view, doc) || lit) {
        const T = outputCtx.getTransform();
        const rs = renderScale || 1;
        const A = mul3(fromAffine(T), [rs * camScr.z, 0, rs * camScr.tx, 0, rs * camScr.z, rs * camScr.ty, 0, 0, 1]);
        const flatLayer = (layer.blend && layer.blend !== 'normal') ? { ...layer, blend: 'normal' } : layer;
        drawPerspective(outputCtx, {
          doc, P: pl.P, t3, A, view, pool: rctx.pool,
          alpha: totalAlpha, blend: layer.blend,
          drawFlat: (fc) => _drawLeafAt(fc, flatLayer, type, sTr, 1, rctx),
          // R50: 그림이 차지하는 출력 범위(알 때만) — 판을 그만큼만
          flatRect: fullFlat ? null : (() => { const lr = flatLocalRect(flatLayer, sTr, rctx); return lr ? flatOutputRect(lr, sTr, T) : null; })(),
          // R48: GPU 미리보기 — 출력 판에 보통 섞기로 얹을 때만(그룹 안·섞기 모드·가리기 중간 캔버스는 CPU)
          // R54: 조명을 받는 레이어도 GPU 에서(셰이더가 같은 식으로 밝기·그림자를 곱한다)
          ...(() => {
            const light = lit ? (() => {
              const lin = planeLin(pl.P, t3);
              return { lin, casters: rctx.casters ?? [], lighter: makeLighter({ lights: rctx.lights3, lin, eye: view.E, casters: rctx.casters ?? [], selfId: layer.id, accept: materialOf(layer).accept }) };
            })() : null;
            const gp = (rctx.gpuPersp && outputCtx === rctx.mainCtx && (!layer.blend || layer.blend === 'normal')) ? rctx.gpuPersp : null;
            return {
              gpu: gp ? (plan, a) => gp(plan, a, light) : null,
              ...(light ? { lin: light.lin, lighter: light.lighter } : {}),
            };
          })(),
        });
        return;
      }
    }

    // R20-C: 움직임 번짐 — 문서·레이어 스위치가 둘 다 켜진 leaf(image/anim/text/shape)만.
    if (_blurActive(doc, layer, type) && _drawLeafBlur(outputCtx, layer, type, parentTr, totalAlpha, rctx)) return;

    _drawLeafAt(outputCtx, layer, type, sTr, totalAlpha, rctx);
  }

  function _drawLeafAt(outputCtx, layer, type, sTr, totalAlpha, rctx) {
    if      (type === 'image')  renderImageLayer(outputCtx, layer, sTr, totalAlpha, rctx);
    else if (type === 'anim')   renderAnimLayer(outputCtx, layer, sTr, totalAlpha, rctx);
    else if (type === 'text')   renderTextLayer(outputCtx, layer, sTr, totalAlpha, rctx);
    else if (type === 'shape')  renderShapeLayer(outputCtx, layer, sTr, totalAlpha, rctx);
    else if (type === 'adjust') renderAdjustLayer(outputCtx, layer, sTr, totalAlpha, rctx);
    else if (type === 'effect') renderEffectLayer(outputCtx, layer, sTr, totalAlpha, rctx);
  }

  // 번짐이 실제로 동작하는가(leaf 종류 + 문서 스위치 + 레이어 스위치).
  function _blurActive(doc, layer, type) {
    if (!(type === 'image' || type === 'anim' || type === 'text' || type === 'shape')) return false;
    return !!(doc.meta?.motionBlur?.on && layer.motionBlur);
  }

  // 하위 프레임 래핑(반복/핑퐁/한번). frameCount 로 접는다.
  function _wrapSubFrame(sub, fc, playback) {
    if (fc <= 0) return 0;
    if (sub >= 0 && sub <= fc) return sub;
    if (playback === 'pingpong') {
      const m = ((sub % (2 * fc)) + 2 * fc) % (2 * fc);
      return m > fc ? 2 * fc - m : m;
    }
    if (playback === 'once') return Math.max(0, Math.min(fc, sub));
    return ((sub % fc) + fc) % fc; // loop
  }

  function _trEqual(a, b) {
    return Math.abs((a.x ?? 0) - (b.x ?? 0)) < 1e-4 && Math.abs((a.y ?? 0) - (b.y ?? 0)) < 1e-4
      && Math.abs((a.scale ?? 1) - (b.scale ?? 1)) < 1e-6 && Math.abs((a.rotation ?? 0) - (b.rotation ?? 0)) < 1e-4
      && Math.abs((a.scaleX ?? 1) - (b.scaleX ?? 1)) < 1e-6 && Math.abs((a.scaleY ?? 1) - (b.scaleY ?? 1)) < 1e-6;
  }

  // 번짐 그리기: 내용(프레임 f)은 그대로, 변형만 하위 프레임으로 N번 바꿔 평균. 처리했으면 true.
  //   R22b: 그룹 안이면 rctx.f 는 이미 안쪽 프레임이므로 worldTr(루트부터 재변환) 대신 parentTr
  //   위에 로컬 변형만 얹는다 — 그룹 시간이 두 번 적용되는 것을 막는다(그룹 밖에서는 결과 동일).
  function _drawLeafBlur(outputCtx, layer, type, parentTr, totalAlpha, rctx) {
    const { doc, f, motions: mot, renderScale, camScr, pool, quality } = rctx;
    const mb = doc.meta.motionBlur;
    const cap = (quality === 'draft') ? 3 : 999;
    const N = Math.max(2, Math.min((mb.samples | 0) || 8, cap));
    const shutter = mb.shutter ?? 180, phase = mb.phase ?? -90;
    const fc = doc.meta.frameCount || 1;

    // 하위 프레임별 화면 변형(내용은 f 고정 → sTr 만 바뀜)
    const trs = [];
    let allSame = true;
    for (let i = 0; i < N; i++) {
      const sub = f + (phase + shutter * (i / (N - 1))) / 360;
      const wf = _wrapSubFrame(sub, fc, doc.meta.playback);
      const w = composeTransforms(parentTr, localWithFollow(doc, layer.id, wf, mot));
      const sTr = _scaleWorldTr(applyCamera(w, camScr), renderScale);
      trs.push(sTr);
      if (i > 0 && !_trEqual(sTr, trs[0])) allSame = false;
    }
    if (allSame) return false; // 움직임 없음 → 일반 경로(픽셀 동일)

    const cnv = outputCtx.canvas;
    const W = cnv.width, H = cnv.height;
    const base = outputCtx.getTransform();
    const acc = pool.borrow(W, H);
    const ac = acc.getContext('2d');
    ac.setTransform(1, 0, 0, 1, 0, 0); ac.clearRect(0, 0, acc.width, acc.height);
    const sub = pool.borrow(W, H);
    const sc = sub.getContext('2d');
    const plain = { ...layer, blend: 'normal', motionBlur: false, opacity: 1 };
    for (let i = 0; i < N; i++) {
      sc.setTransform(1, 0, 0, 1, 0, 0); sc.clearRect(0, 0, sub.width, sub.height);
      sc.setTransform(base);                 // 출력과 같은 좌표계(view 오프셋 포함)
      _drawLeafAt(sc, plain, type, trs[i], 1, rctx);
      ac.setTransform(1, 0, 0, 1, 0, 0);
      ac.globalCompositeOperation = 'lighter';
      ac.globalAlpha = 1 / N;                 // 1/N 로 'lighter' 누적 = 평균
      ac.drawImage(sub, 0, 0);
    }
    ac.globalAlpha = 1; ac.globalCompositeOperation = 'source-over';

    outputCtx.save();
    outputCtx.setTransform(1, 0, 0, 1, 0, 0);  // acc 는 이미 출력 픽셀 좌표계
    outputCtx.globalAlpha = totalAlpha;
    outputCtx.globalCompositeOperation = blendToComposite(layer.blend);
    outputCtx.drawImage(acc, 0, 0);
    outputCtx.restore();
    pool.release(sub); pool.release(acc);
    return true;
  }

  // 문서 단위 worldTr 에 renderScale 을 곱해 물리 픽셀 worldTr 로 만든다.
  // 위치(x,y)와 전체 축척(scale)만 곱한다. scaleX/scaleY(비율)·회전·alpha 는 그대로.
  function _scaleWorldTr(tr, rs) {
    if (!rs || rs === 1) return tr;
    return {
      ...tr,
      x:     (tr.x ?? 0) * rs,
      y:     (tr.y ?? 0) * rs,
      scale: (tr.scale ?? 1) * rs,
    };
  }

  function stats() {
    const { maxBorrowW, maxBorrowH, borrowPx } = pool.getBorrowStats();
    return {
      borrowPx,          // R50: 마지막 프레임에 빌린 캔버스 넓이 합
      shadowReadPx: _shadowReadPx,   // R55: 마지막 프레임에 그림자 판에서 읽은 픽셀 수
      renders:    _totalRenders,
      cacheHits:  _totalHits,
      cacheMisses: _totalMisses,
      adjustRuns: _lastAdjustRuns,
      lastMs:     _lastMs,
      maxBorrowW,
      maxBorrowH,
      renderer:     _rendererActual,                   // R34a: 실제로 쓴 렌더러('cpu'|'gpu')
      readFrequently: _readFrequently,                  // R34c-0: 작업 캔버스 willReadFrequently(기본 켜짐)
      gpuUploads:   _gpu ? _gpu.uploader.uploads   : 0, // GPU↔CPU 왕복 횟수(성능 보고용)
      gpuDownloads: _gpu ? _gpu.uploader.downloads : 0,
      gpuComposite: _gpu?.comp ? { ..._gpu.comp.stats(), frame: _gpu.frame ? _gpu.frame.stats() : null } : null,   // R40·R41: GPU 합성 횟수·올린 텍스처·판 올리기·보정·되가져오기
    };
  }

  // R34a: GPU 왕복 카운터 초기화(성능 측정에서 프레임 묶음마다 다시 센다).
  function resetGpuStats() { if (_gpu) _gpu.uploader.reset(); }

  // R34d: 엔진을 더 쓰지 않을 때 부른다 — 작업 캔버스 메모리를 바로 놓고 캐시를 비운다.
  //   부른 뒤에 renderFrame 을 다시 불러도 동작은 한다(캔버스를 새로 만든다).
  function dispose() {
    pool.clear();
    cache.invalidate();
    if (_gpu?.frame) { _gpu.frame.dispose(); _gpu.frame = null; }
    if (_gpu?.comp) { _gpu.comp.dispose(); _gpu.comp = null; }
  }

  return { renderFrame, invalidate, prepare, stats, resetGpuStats, dispose, setProfile, getProfile, pool, cache, takeDirect };
}
