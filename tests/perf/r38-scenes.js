// R38 측정용 1080p 장면 3개 — 실제로 쓸 법한 구성. 테스트와 측정 페이지가 같이 쓴다.
//   makeScenes(createCanvas, { createDoc, createLayer, effects }) → [{ name, doc, assets }]
//   그림 소재(배경·캐릭터)는 캔버스로 직접 그려 만든다(파일 없이 어디서나 같은 장면).

function _key(f, v, ease = 'easeInOut') { return { f, v, ease }; }

// R51: 측정용 그림은 앱의 소재(불러온 파일 = ImageBitmap)처럼 CPU 쪽 그림으로 만든다(willReadFrequently).
//   보통(가속) 캔버스를 소재로 쓰면 일부 기기 크롬(Intel Arc, 크롬 158 측정)이 CPU 캔버스에 키워 그릴 때 다른 보간 식을 써서
//   앱에는 없는 CPU·GPU 차이가 측정에 섞인다.
function _bg(mk) {
  const c = mk(1920, 1080), x = c.getContext('2d', { willReadFrequently: true });
  const g = x.createLinearGradient(0, 0, 1920, 1080); g.addColorStop(0, '#1b2a4a'); g.addColorStop(1, '#5a2d55');
  x.fillStyle = g; x.fillRect(0, 0, 1920, 1080);
  for (let i = 0; i < 400; i++) { x.fillStyle = `hsla(${(i * 37) % 360},60%,60%,0.25)`; x.beginPath(); x.arc((i * 211) % 1920, (i * 97) % 1080, 6 + (i % 30), 0, Math.PI * 2); x.fill(); }
  return c;
}
function _chara(mk, hue) {
  const c = mk(600, 900), x = c.getContext('2d', { willReadFrequently: true });   // R51: _bg 와 같은 이유
  x.fillStyle = `hsl(${hue},55%,70%)`; x.beginPath(); x.ellipse(300, 220, 150, 170, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = `hsl(${hue},45%,45%)`; x.beginPath(); x.moveTo(120, 880); x.quadraticCurveTo(300, 330, 480, 880); x.fill();
  x.fillStyle = '#222'; x.beginPath(); x.arc(250, 220, 14, 0, 7); x.arc(350, 220, 14, 0, 7); x.fill();
  x.strokeStyle = `hsl(${hue},40%,30%)`; x.lineWidth = 10; x.strokeRect(5, 5, 590, 890);
  return c;
}
function _fx(createLayer, effects, id, extra = {}) {
  const fx = createLayer('effect', { name: id, effectId: id });
  fx.params = {}; for (const d of (effects.get(id)?.params ?? [])) fx.params[d.key] = d.default;
  Object.assign(fx, extra);
  return fx;
}

export function makeScenes(mk, { createDoc, createLayer, effects }) {
  const scenes = [];
  const FC = 60, FPS = 30;

  // ── A: MV 장면 — 배경 + 캐릭터 6장(움직임·회전·투명) + 카메라 이동 + 글자 2 + 보정 + 효과 2 ──
  {
    const doc = createDoc({ width: 1920, height: 1080, fps: FPS, frameCount: FC });
    const bmps = { bg: _bg(mk) };
    const add = (l) => { doc.layers[l.id] = l; doc.order.push(l.id); return l; };
    const bg = createLayer('image', { name: '배경', assetId: 'bg' }); bg.transform.x.value = 960; bg.transform.y.value = 540; bg.transform.scale.value = 1.1; add(bg);
    for (let i = 0; i < 6; i++) {
      const id = 'ch' + i; bmps[id] = _chara(mk, i * 55);
      const l = createLayer('image', { name: '캐릭터' + i, assetId: id });
      l.transform.x = { value: 0, keys: [_key(0, 200 + i * 300), _key(FC - 1, 260 + i * 300)] };
      l.transform.y.value = 620 + (i % 2) * 60;
      l.transform.scale.value = 0.8;
      l.transform.rotation = { value: 0, keys: [_key(0, -4 + i), _key(FC - 1, 4 - i)] };
      l.transform.alpha.value = i === 5 ? 0.7 : 1;
      add(l);
    }
    for (const [t, y, size] of [['노래 제목', 160, 120], ['가사 한 줄이 여기에 나옵니다', 960, 64]]) {
      const l = createLayer('text', { name: t, text: t, size, color: '#ffffff', font: 'IBM Plex Sans KR', weight: 700 });
      l.stroke = { color: '#20133a', width: 6 }; l.shadow = { color: 'rgba(0,0,0,0.6)', blur: 12, offsetX: 4, offsetY: 6 };
      l.transform.x.value = 960; l.transform.y.value = y; add(l);
    }
    const adj = createLayer('adjust', { name: '보정' }); adj.adjust = { brightness: 105, contrast: 110, saturation: 115, hue: 0 }; add(adj);
    add(_fx(createLayer, effects, 'light-leak'));
    add(_fx(createLayer, effects, 'particles'));
    doc.camera.zoom = { value: 1, keys: [_key(0, 1), _key(FC - 1, 1.08)] };
    doc.camera.x = { value: 0, keys: [_key(0, 0), _key(FC - 1, -40)] };
    scenes.push({ name: 'A MV 장면', doc, assets: { getBitmap: (id) => bmps[id] ?? null, getAnimFrames: () => null } });
  }

  // ── B: 효과 많은 장면 — 배경 + 비·안개·반짝이·크로마틱 + 캐릭터 하나에 쌓은 흐림(글로우) ──
  {
    const doc = createDoc({ width: 1920, height: 1080, fps: FPS, frameCount: FC });
    const bmps = { bg: _bg(mk), ch: _chara(mk, 200) };
    const add = (l) => { doc.layers[l.id] = l; doc.order.push(l.id); return l; };
    const bg = createLayer('image', { name: '배경', assetId: 'bg' }); bg.transform.x.value = 960; bg.transform.y.value = 540; add(bg);
    const ch = createLayer('image', { name: '캐릭터', assetId: 'ch' }); ch.transform.x.value = 960; ch.transform.y.value = 600; add(ch);
    for (const id of ['fog', 'rain', 'sparkle', 'chromatic']) add(_fx(createLayer, effects, id));
    scenes.push({ name: 'B 효과 많은 장면', doc, assets: { getBitmap: (id) => bmps[id] ?? null, getAnimFrames: () => null } });
  }

  // ── C: 글자 많은 장면 — 글자 12줄(외곽선·그림자, 반은 움직임) ──
  {
    const doc = createDoc({ width: 1920, height: 1080, fps: FPS, frameCount: FC });
    doc.meta.background = { type: 'solid', color: '#101820' };
    const add = (l) => { doc.layers[l.id] = l; doc.order.push(l.id); return l; };
    for (let i = 0; i < 12; i++) {
      const l = createLayer('text', { name: '글자' + i, text: `${i + 1}번째 줄 — 움직이는 글자 시험`, size: 56, color: `hsl(${i * 30},70%,70%)`, font: 'IBM Plex Sans KR', weight: 700 });
      l.stroke = { color: '#000000', width: 4 }; l.shadow = { color: 'rgba(0,0,0,0.5)', blur: 8, offsetX: 3, offsetY: 3 };
      l.transform.x = i % 2 ? { value: 0, keys: [_key(0, 700), _key(FC - 1, 1220)] } : { value: 960 };
      l.transform.y.value = 70 + i * 82;
      add(l);
    }
    scenes.push({ name: 'C 글자 많은 장면', doc, assets: { getBitmap: () => null, getAnimFrames: () => null } });
  }
  return scenes;
}

// ── D(R48): 3D 장면 — 배경(2D) + 3D 카드 5장(깊이·X/Y 회전 움직임) + 3D 카메라 돌기. makeScenes 와 따로(기존 측정·테스트 그대로).
export function make3DScene(mk, { createDoc, createLayer }) {
  const FC = 60, FPS = 30;
  const doc = createDoc({ width: 1920, height: 1080, fps: FPS, frameCount: FC });
  const bmps = { bg: _bg(mk) };
  const add = (l) => { doc.layers[l.id] = l; doc.order.push(l.id); return l; };
  const bg = createLayer('image', { name: '배경', assetId: 'bg' }); bg.transform.x.value = 960; bg.transform.y.value = 540; bg.transform.scale.value = 1.1; add(bg);
  for (let i = 0; i < 5; i++) {
    const id = 'ch' + i; bmps[id] = _chara(mk, i * 60);
    const l = createLayer('image', { name: '카드' + i, assetId: id });
    l.transform.x.value = 360 + i * 300; l.transform.y.value = 560;
    l.threeD = true;
    l.transform.z = { value: 0, keys: [_key(0, (i - 2) * 120), _key(FC - 1, (2 - i) * 120)] };
    l.transform.rotationX = { value: 0, keys: [_key(0, -10), _key(FC - 1, 10)] };
    l.transform.rotationY = { value: 0, keys: [_key(0, -30 + i * 15), _key(FC - 1, 30 - i * 15)] };
    add(l);
  }
  const d = 1920 * 1.3889;
  doc.camera3d = { on: true, space3d: true,
    px: { value: 960, keys: [_key(0, 700), _key(FC - 1, 1220)] }, py: { value: 400, keys: [] }, pz: { value: -d, keys: [] },
    tx: { value: 960, keys: [] }, ty: { value: 540, keys: [] }, tz: { value: 0, keys: [] }, fov: { value: 39.6, keys: [] } };
  return { name: 'D 3D 장면', doc, assets: { getBitmap: (id) => bmps[id] ?? null, getAnimFrames: () => null } };
}

// R51: 소재를 앱처럼 ImageBitmap 으로 바꾼 3D 장면(앱은 불러온 그림을 ImageBitmap 으로 쓴다). 속도·그림 차이 측정은 이것으로.
export async function make3DSceneBitmaps(mk, deps) {
  const sc = make3DScene(mk, deps);
  const ids = Object.keys(sc.doc.layers).map((id) => sc.doc.layers[id].assetId).filter(Boolean);
  const bm = {};
  for (const a of new Set(ids)) { const src = sc.assets.getBitmap(a); bm[a] = src ? await createImageBitmap(src) : null; }
  return { ...sc, name: sc.name + '(ImageBitmap)', assets: { getBitmap: (id) => bm[id] ?? null, getAnimFrames: () => null } };
}

// 한 장면을 재기: 앞 3프레임은 데우기(캐시 채움), 그다음 frames 장의 평균. 종류별 시간도 함께.
export async function measureScene(createRenderEngine, mk, scene, { effects, scale = 1, frames = 30, readFrequently, renderer } = {}) {
  const eng = createRenderEngine({ createCanvas: mk, effects, assets: scene.assets, readFrequently, renderer });
  const W = Math.round(scene.doc.meta.width * scale), H = Math.round(scene.doc.meta.height * scale);
  const out = mk(W, H), ctx = out.getContext('2d');
  for (let f = 0; f < 3; f++) eng.renderFrame(ctx, scene.doc, f, { scale });
  // R42: 시간은 재기(profile)를 끈 채로 잰다 — 재기는 종류마다 GPU 를 기다리게 해서 GPU 쪽 시간을 부풀린다.
  const ts = [];
  for (let i = 0; i < frames; i++) {
    const f = (3 + i * 2) % scene.doc.meta.frameCount;
    const t0 = performance.now();
    eng.renderFrame(ctx, scene.doc, f, { scale });
    ctx.getImageData(0, 0, 1, 1);   // 그리기가 실제로 끝날 때까지
    ts.push(performance.now() - t0);
    await new Promise((r) => setTimeout(r, 0));
  }
  // 종류별 시간(비율 보기용): 재기를 켜고 따로 10장
  eng.setProfile(true);
  for (let i = 0; i < Math.min(10, frames); i++) {
    eng.renderFrame(ctx, scene.doc, (3 + i * 2) % scene.doc.meta.frameCount, { scale });
    ctx.getImageData(0, 0, 1, 1);
    await new Promise((r) => setTimeout(r, 0));
  }
  const prof = eng.getProfile();
  eng.dispose();
  ts.sort((a, b) => a - b);
  const avg = ts.reduce((a, b) => a + b, 0) / ts.length;
  const rows = Object.entries(prof.byKey).map(([k, v]) => ({ key: k, msPerFrame: v.ms / prof.frames })).sort((a, b) => b.msPerFrame - a.msPerFrame);
  const layersMs = rows.reduce((a, r) => a + r.msPerFrame, 0);
  const renderer_ = eng.stats?.().renderer;
  return { name: scene.name, scale, renderer: renderer_, avgMs: avg, medMs: ts[Math.floor(ts.length / 2)], fps: 1000 / avg, rows, otherMs: prof.totalMs / prof.frames - layersMs };
}
