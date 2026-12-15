// GPU 합성(R40) — 이미지·움직이는 이미지 레이어를 변형(이동·회전·크기·기울기)·투명도로 겹쳐 그린다.
//   DOM 금지 — 캔버스는 주입받은 createCanvas 로 엔진을 만들 때 한 번만 만든다(렌더 경로에서 새로 만들지 않음).
//   그리는 방식은 CPU(2D 캔버스 drawImage)와 같은 전제:
//     - 소재는 선형 보간(가장 가까운 4픽셀), 가장자리 바깥은 가장자리 색(CLAMP).
//     - 그림 가장자리는 "픽셀이 그림에 덮인 넓이"로 투명도를 준다(정확한 넓이 계산).
//     - 색은 미리 곱한 알파(premultiplied)로 겹친다(source-over).
//     - 단, 이동·크기만(축과 나란함, 90° 돌림 포함)이면 CPU 처럼 가장자리를 부드럽게 하지 않는다:
//       그릴 픽셀 범위 = [반올림(왼), 반올림(오른)) (반올림 = floor(x+0.5)).
//   CPU 와의 차이: 안쪽 픽셀은 같다. 회전된 가장자리 한 줄은 CPU 가 덮인 넓이를 어림하는 방식이 달라 최대 30 안팎 다르다(R40 측정).
//
//   createGpuCompositor(createCanvas) → null | { begin(w,h), draw(item), end() → canvas, stats(), dispose(),
//     gl, texPool, newFrame(w,h), prepFbo() — R41 프레임 판(frame-gpu.js)에 그릴 때 }
//     item = { source(캔버스·ImageBitmap), key(내용 열쇠 — 같으면 다시 올리지 않음), w, h, m:[a,b,c,d,e,f](소재 좌표 → 출력 픽셀), alpha }
import { createProgram } from './program.js';
import { createTexturePool } from './textures.js';

const VS = `#version 300 es
layout(location=0) in vec2 aP;      // 소재 좌표(픽셀)
uniform mat3 uM;                    // 소재 → 출력 픽셀
uniform vec2 uView;                 // 출력 크기
uniform vec2 uSize;                 // 소재 크기
uniform float uFbo;                 // 1 = 프레임 판(FBO, 위쪽 줄 = 0번 줄)에 그림 — 뒤집지 않음(R41)
out vec2 vUv;
void main() {
  vec3 q = uM * vec3(aP, 1.0);
  vec2 c = q.xy / uView * 2.0 - 1.0;
  gl_Position = vec4(c.x, uFbo > 0.5 ? c.y : -c.y, 0.0, 1.0);
  vUv = aP / uSize;
}`;

const FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uAlpha;
uniform vec3 uE[4];      // 네 변: 안쪽은 n·q <= c (화면 픽셀 좌표, y 아래로)
uniform float uViewH;
uniform float uFbo;
uniform float uHard;     // 1 = 축과 나란한 변형: 가장자리 부드럽게 하지 않음(CPU 와 같은 규칙)
uniform vec4 uRect;      // 축과 나란할 때 그릴 픽셀 범위 [x0, y0, x1, y1) — 정수
out vec4 o;
uniform sampler2D uBack; // R41 프레임 판 모드: 지금까지의 화면(같은 픽셀 자리)
uniform float uQ;        // 보간 가중치 칸 수(16 = CPU 와 같은 1/16 단계, 0 = 하드웨어 보간)
uniform vec4 uAx;        // R51: 축과 나란한 확대의 역변환 — 소재 x = (q[uSw.x] − uAx.x) / uAx.y, 소재 y = (q[uSw.y] − uAx.z) / uAx.w
uniform vec2 uSw;        //      q 에서 쓸 축(0 = 가로, 1 = 세로; 90° 돌림이면 바뀜)
// 선형 보간을 손으로: 네 텍셀(가장자리는 가장자리 색) × 가중치(1/uQ 단계로 내림). 0..255 정수 계산 후 /255.
//   R51: 읽을 자리는 그래픽 카드가 채워 주는 보간 변수(vUv)가 아니라 픽셀 위치 q 에서 역변환으로 바로 계산한다.
//   보간 변수는 기기·드라이버에 따라 아주 조금 치우쳐(Intel Arc 측정) 1/16 칸 경계에서 가중치가 넘어간다.
vec4 bilerp(vec2 uv, vec2 q) {
  if (uQ < 0.5) return texture(uTex, uv);
  ivec2 sz = textureSize(uTex, 0);
  float qx = uSw.x > 0.5 ? q.y : q.x, qy = uSw.y > 0.5 ? q.y : q.x;
  vec2 p = vec2((qx - uAx.x) / uAx.y, (qy - uAx.z) / uAx.w) - 0.5;
  vec2 f0 = floor(p);
  vec2 fr = floor((p - f0) * uQ);          // 0..uQ-1
  ivec2 i0 = clamp(ivec2(f0), ivec2(0), sz - 1);
  ivec2 i1 = clamp(ivec2(f0) + 1, ivec2(0), sz - 1);
  vec4 a = floor(texelFetch(uTex, ivec2(i0.x, i0.y), 0) * 255.0 + 0.5);
  vec4 b = floor(texelFetch(uTex, ivec2(i1.x, i0.y), 0) * 255.0 + 0.5);
  vec4 c = floor(texelFetch(uTex, ivec2(i0.x, i1.y), 0) * 255.0 + 0.5);
  vec4 d = floor(texelFetch(uTex, ivec2(i1.x, i1.y), 0) * 255.0 + 0.5);
  float x = fr.x, y = fr.y, Q = uQ;
  vec4 s = (a * (Q - x) + b * x) * (Q - y) + (c * (Q - x) + d * x) * y;
  return floor(s / (Q * Q)) / 255.0;
}
// 한 변(반평면)이 픽셀(1×1 정사각형)을 덮는 넓이 — 정확한 사다리꼴 식
float cov(vec3 e, vec2 q) {
  float a = abs(e.x), b = abs(e.y);
  if (a < b) { float t = a; a = b; b = t; }
  float t = (e.z - dot(e.xy, q)) + 0.5 * (a + b);
  if (t <= 0.0) return 0.0;
  if (t >= a + b) return 1.0;
  if (b < 1e-6) return clamp(t / a, 0.0, 1.0);
  if (t <= b) return t * t / (2.0 * a * b);
  if (t <= a) return (t - 0.5 * b) / a;
  float u = a + b - t;
  return 1.0 - u * u / (2.0 * a * b);
}
void main() {
  vec2 q = uFbo > 0.5 ? gl_FragCoord.xy : vec2(gl_FragCoord.x, uViewH - gl_FragCoord.y);
  float c;
  if (uHard > 0.5) {
    vec2 ip = floor(q);   // 픽셀 번호
    c = (ip.x >= uRect.x && ip.x < uRect.z && ip.y >= uRect.y && ip.y < uRect.w) ? 1.0 : 0.0;
  } else {
    c = cov(uE[0], q) * cov(uE[1], q) * cov(uE[2], q) * cov(uE[3], q);
  }
  if (c <= 0.0) discard;
  if (uFbo > 0.5) {
    // R41: 2D 캔버스(Skia)와 같은 정수 식으로 겹친다(R41 에서 픽셀로 맞춰 봄). A = 불투명도×255 반올림.
    //   A = 255: 결과 = 앞 + ((뒤 × (256 − 앞알파)) >> 8)
    //   그 밖:   앞알파' = ⌊앞알파 × (A+1) / 255⌋, 결과 = (앞 × (A+1) + 뒤 × (256 − 앞알파')) >> 8
    //   하드웨어 섞기(반올림)는 반투명 그림마다 0.5 씩 치우쳐 평균 차이가 커진다.
    vec4 s8 = floor(bilerp(vUv, q) * 255.0 + 0.5);
    float A = floor(uAlpha * c * 255.0 + 0.5);
    vec4 d = floor(texelFetch(uBack, ivec2(gl_FragCoord.xy), 0) * 255.0 + 0.5);
    if (A >= 255.0) { o = min(s8 + floor(d * (256.0 - s8.a) / 256.0), 255.0) / 255.0; return; }
    float ap = floor(s8.a * (A + 1.0) / 255.0);
    o = min(floor((s8 * (A + 1.0) + d * (256.0 - ap)) / 256.0), 255.0) / 255.0;
    return;
  }
  o = bilerp(vUv, q) * (uAlpha * c);   // 텍스처는 미리 곱한 알파로 올린다
}`;

const TEX_BUDGET_PX = 48 * 1024 * 1024;   // 올려 둔 소재 텍스처 상한(약 192MB). 넘으면 오래 안 쓴 것부터 놓는다.

export function createGpuCompositor(createCanvas) {
  if (typeof createCanvas !== 'function') return null;
  let canvas = null, gl = null;
  try {
    canvas = createCanvas(16, 16);
    gl = canvas?.getContext?.('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
  } catch { gl = null; }
  if (!gl) return null;

  let lost = false;
  if (typeof canvas.addEventListener === 'function') {
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault?.(); lost = true; }, false);
  }

  let prog;
  try { prog = createProgram(gl, VS, FS); } catch { return null; }
  const U = {
    M: gl.getUniformLocation(prog, 'uM'), view: gl.getUniformLocation(prog, 'uView'), size: gl.getUniformLocation(prog, 'uSize'),
    tex: gl.getUniformLocation(prog, 'uTex'), alpha: gl.getUniformLocation(prog, 'uAlpha'), E: gl.getUniformLocation(prog, 'uE'), viewH: gl.getUniformLocation(prog, 'uViewH'),
    hard: gl.getUniformLocation(prog, 'uHard'), fbo: gl.getUniformLocation(prog, 'uFbo'), back: gl.getUniformLocation(prog, 'uBack'), rect: gl.getUniformLocation(prog, 'uRect'), q: gl.getUniformLocation(prog, 'uQ'),
    ax: gl.getUniformLocation(prog, 'uAx'), sw: gl.getUniformLocation(prog, 'uSw'),
  };
  const vao = gl.createVertexArray();
  const vbuf = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
  gl.bufferData(gl.ARRAY_BUFFER, 8 * 4, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  const verts = new Float32Array(8);
  const edges = new Float32Array(12);

  const texPool = createTexturePool(gl);
  const _tex = new Map();    // key → { t(풀 텍스처), source, px, used }
  let _texPx = 0, _tick = 0, _uploads = 0, _draws = 0, _runs = 0;
  let W = 0, H = 0;

  function _evict() {
    if (_texPx <= TEX_BUDGET_PX) return;
    const arr = [..._tex.entries()].sort((a, b) => a[1].used - b[1].used);
    for (const [k, e] of arr) {
      if (_texPx <= TEX_BUDGET_PX * 0.8) break;
      if (e.used === _tick) continue;           // 이번 합성에 쓰는 것은 두기
      texPool.release(e.t); _texPx -= e.px; _tex.delete(k);
    }
  }

  function _texFor(item) {
    let e = _tex.get(item.key);
    if (e && e.source === item.source && e.t.w === item.w && e.t.h === item.h) { e.used = _tick; return e.t; }
    if (e) { texPool.release(e.t); _texPx -= e.px; _tex.delete(item.key); }
    const t = texPool.borrow(item.w, item.h);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, item.source);
    _uploads++;
    e = { t, source: item.source, px: item.w * item.h, used: _tick };
    _tex.set(item.key, e); _texPx += e.px;
    _evict();
    return t;
  }

  function begin(w, h) {
    _tick++; _runs++;
    W = Math.max(1, w | 0); H = Math.max(1, h | 0);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);   // 미리 곱한 알파 source-over
    gl.uniform2f(U.view, W, H);
    gl.uniform1f(U.viewH, H);
    gl.uniform1i(U.tex, 0);
    gl.uniform1f(U.fbo, 0);
    gl.activeTexture(gl.TEXTURE0);
  }

  // R41: 프레임 판(FBO)에 그리기 시작 — 판 묶기는 부르는 쪽(frame-gpu.js)이 한다. 프레임마다 newFrame 한 번.
  function newFrame(w, h) {
    _tick++; _runs++;
    W = Math.max(1, w | 0); H = Math.max(1, h | 0);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  }
  // 프레임 판 모드: 섞기는 셰이더가 한다(뒤 화면 = backTex, 텍스처 칸 1).
  function prepFbo(backTex) {
    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, backTex);
    gl.uniform1i(U.back, 1);
    gl.uniform2f(U.view, W, H);
    gl.uniform1f(U.viewH, H);
    gl.uniform1i(U.tex, 0);
    gl.uniform1f(U.fbo, 1);
    gl.activeTexture(gl.TEXTURE0);
  }

  // 그림이 닿는 화면 픽셀 사각형 [x0, y0, x1, y1) — 가장자리 넓이 계산 몫 2픽셀 포함, 화면 안으로 자름
  function bounds(item) {
    const [a, b, c, d, e, f] = item.m, w = item.w, h = item.h;
    const xs = [e, a * w + e, c * h + e, a * w + c * h + e], ys = [f, b * w + f, d * h + f, b * w + d * h + f];
    const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2), y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2);
    const x1 = Math.min(W, Math.ceil(Math.max(...xs)) + 2), y1 = Math.min(H, Math.ceil(Math.max(...ys)) + 2);
    return [x0, y0, Math.max(x0, x1), Math.max(y0, y1)];
  }

  function draw(item) {
    const { w, h, m, alpha } = item;
    const [a, b, c, d, e, f] = m;
    const t = _texFor(item);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    // 가장자리 넓이 계산이 닿도록 사각형을 화면 2픽셀만큼 밖으로 넓힌다
    const sx = Math.hypot(a, b) || 1, sy = Math.hypot(c, d) || 1;
    const px = 2 / sx, py = 2 / sy;
    verts.set([-px, -py, w + px, -py, -px, h + py, w + px, h + py]);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts);
    gl.uniformMatrix3fv(U.M, false, [a, b, 0, c, d, 0, e, f, 1]);
    gl.uniform2f(U.size, w, h);
    gl.uniform1f(U.alpha, alpha);
    // 화면 공간 네 변(안쪽 n·q <= c)
    const P = (x, y) => [a * x + c * y + e, b * x + d * y + f];
    const cs = [P(0, 0), P(w, 0), P(w, h), P(0, h)];
    const cen = P(w / 2, h / 2);
    for (let k = 0; k < 4; k++) {
      const [x0, y0] = cs[k], [x1, y1] = cs[(k + 1) % 4];
      let nx = y1 - y0, ny = -(x1 - x0);
      const L = Math.hypot(nx, ny) || 1; nx /= L; ny /= L;
      let cst = nx * x0 + ny * y0;
      if (nx * cen[0] + ny * cen[1] > cst) { nx = -nx; ny = -ny; cst = -cst; }
      edges[k * 3] = nx; edges[k * 3 + 1] = ny; edges[k * 3 + 2] = cst;
    }
    gl.uniform3fv(U.E, edges);
    // 축과 나란함(돌림 0·90·180·270°, 기울기 없음): CPU 처럼 반올림한 픽셀 범위로 딱 자른다
    const EPS = 1e-9;
    const axis = (Math.abs(b) < EPS && Math.abs(c) < EPS) || (Math.abs(a) < EPS && Math.abs(d) < EPS);
    // 보간 방식(R40 측정으로 맞춤): 크기가 바뀐 축 나란 그림 = CPU 처럼 1/16 단계 가중치, 그 밖(이동만·돌림) = 하드웨어 보간
    const unit = axis && Math.abs(Math.abs(a) + Math.abs(b) - 1) < 1e-6 && Math.abs(Math.abs(c) + Math.abs(d) - 1) < 1e-6;
    gl.uniform1f(U.q, axis && !unit ? 16 : 0);
    if (axis && !unit) {
      // R51: 역변환(출력 픽셀 중심 q → 소재 픽셀). 축과 나란하니 한 축씩 (q − 이동) ÷ 배율.
      //   X = a·x + e, Y = d·y + f (돌림 없음) 또는 X = c·y + e, Y = b·x + f (90°·270°)
      if (Math.abs(b) < EPS && Math.abs(c) < EPS) { gl.uniform4f(U.ax, e, a, f, d); gl.uniform2f(U.sw, 0, 1); }
      else { gl.uniform4f(U.ax, f, b, e, c); gl.uniform2f(U.sw, 1, 0); }
    }
    if (axis) {
      const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
      const r = (v) => Math.floor(v + 0.5);
      gl.uniform1f(U.hard, 1);
      gl.uniform4f(U.rect, r(Math.min(...xs)), r(Math.min(...ys)), r(Math.max(...xs)), r(Math.max(...ys)));
    } else gl.uniform1f(U.hard, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    _draws++;
  }

  function end() { gl.bindVertexArray(null); return canvas; }

  function isLost() { return lost || gl.isContextLost?.(); }
  function stats() { return { uploads: _uploads, draws: _draws, runs: _runs, textures: _tex.size, texPx: _texPx, created: texPool.stats().created }; }   // R48: created = 풀이 만든 텍스처 수
  function dispose() {
    for (const e of _tex.values()) texPool.release(e.t);
    _tex.clear(); _texPx = 0;
    texPool.dispose();
    try { gl.deleteBuffer(vbuf); gl.deleteVertexArray(vao); gl.deleteProgram(prog); } catch {}
    try { canvas.width = 0; canvas.height = 0; } catch {}
  }
  return { begin, draw, end, isLost, stats, dispose, canvas, gl, texPool, newFrame, prepFbo, bounds };
}
