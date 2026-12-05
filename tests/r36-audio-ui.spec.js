// R36 UI — 소리 파일 추가 → 속성(소리 섹션) → 타임라인 파형 끌기 → 재생 시 소리 일정 → MP4 저장(소리 포함) → 저장 파일 왕복.
import { test, expect } from './helpers/fixtures.js';

// 브라우저 안에서 WAV(16bit, 48kHz, 모노) 파일을 만든다. sec 초, hz 사인파.
async function makeWav(page, sec = 1, hz = 440) {
  return page.evaluateHandle(({ sec, hz }) => {
    const sr = 48000, n = Math.round(sr * sec);
    const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * hz * i / sr) * 12000), true);
    return new File([buf], '삐소리.wav', { type: 'audio/wav' });
  }, { sec, hz });
}

async function addAudio(page, sec = 1) {
  const file = await makeWav(page, sec);
  return page.evaluate((f) => window.__addAudioFile(f), file);
}

test.describe('R36 소리 UI', () => {
  test('추가 → 소리 섹션 → 그림용 칸 숨김 → 렌더 결과 그대로', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__addAudioFile));
    // 소리 넣기 전 그림
    const before = await page.evaluate(() => window.__stage?.sceneCanvas?.toDataURL?.() ?? null);
    const id = await addAudio(page, 1);
    expect(id).toBeTruthy();
    const st = await page.evaluate((id) => { const d = window.__store.get(); const l = d.layers[id]; return { type: l.type, start: l.audio.start, vol: l.audio.volume.value, dur: d.assets[l.assetId].durationMs, ver: d.version }; }, id);
    expect(st).toEqual({ type: 'audio', start: 0, vol: 1, dur: 1000, ver: 16 });   // R49: 문서 16
    await expect(page.locator('[data-section="audio"]')).toBeVisible();
    await expect(page.locator('[data-section="audio"]')).toContainText('1.00초');
    // 소리만 골랐을 때 배치 같은 그림용 칸은 숨김
    await expect(page.locator('.inspector-section:visible')).toHaveCount(1);
    // 소리 레이어는 그림을 바꾸지 않는다
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => window.__stage?.sceneCanvas?.toDataURL?.() ?? null);
    if (before && after) expect(after).toBe(before);
    // 재생선에서 시작
    await page.evaluate(() => window.__editorState.set({ f: 5 }));
    await page.click('.audio-here');
    expect(await page.evaluate((id) => window.__store.get().layers[id].audio.start, id)).toBe(5);
    // 크기 끄기
    await page.click('.audio-mute');
    expect(await page.evaluate((id) => window.__store.get().layers[id].audio.muted, id)).toBe(true);
    await page.evaluate(() => window.__store.undo());
    expect(await page.evaluate((id) => window.__store.get().layers[id].audio.muted, id)).toBe(false);
  });

  test('타임라인: 파형 막대를 끌면 시작 위치가 옮겨지고 되돌리기 1건', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__addAudioFile));
    const id = await addAudio(page, 0.5);
    await page.waitForTimeout(300);
    // 소리 레이어 줄 찾기: 레이어 목록에서 위치
    const row = page.locator('.tl-row', { hasText: '삐소리' }).first();
    const rb = await row.boundingBox();
    const canvas = page.locator('canvas.track-body-canvas');
    const cb = await canvas.boundingBox();
    const y = rb.y + rb.height / 2;
    const x = cb.x + 15;   // 0프레임 근처(막대 안)
    const undo0 = await page.evaluate(() => window.__store.undoDepth());
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + 30, y, { steps: 3 }); await page.mouse.move(x + 60, y, { steps: 3 });
    await page.mouse.up();
    const r = await page.evaluate((id) => ({ start: window.__store.get().layers[id].audio.start, depth: window.__store.undoDepth(), sel: window.__editorState.get().selection }), id);
    expect(r.start).toBeGreaterThan(0);
    expect(r.depth).toBe(undo0 + 1);
    expect(r.sel).toEqual([id]);
  });

  test('재생하면 소리 일정이 잡히고, 멈추면 풀린다', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__addAudioFile && window.__audioPreview));
    await addAudio(page, 1);
    await page.evaluate(() => window.__editorState.set({ f: 0 }));
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.__editorState.get().playing);
    await page.waitForFunction(() => window.__audioPreview._nodeCount() === 1, null, { timeout: 5000 });
    await page.keyboard.press('Space');
    await page.waitForFunction(() => !window.__editorState.get().playing);
    expect(await page.evaluate(() => window.__audioPreview._nodeCount())).toBe(0);
  });

  test('MP4 로 내보내면 소리 포함, 다른 형식은 안내', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__addAudioFile && window.__exportUI));
    await addAudio(page, 1);
    await page.evaluate(() => window.__exportUI.open());
    await page.waitForFunction(() => window.__exportUI.depsReady());
    await page.click('.ex-seg-btn[data-format="apng"]');
    await expect(page.locator('#ex-warn')).toContainText('소리가 들어가지 않습니다');
    await page.click('.ex-seg-btn[data-format="mp4"]');
    await expect(page.locator('#ex-warn')).not.toContainText('소리가 들어가지 않습니다');
    await page.evaluate(() => { window.__lastExport = null; });
    await page.click('#ex-run');
    await page.waitForFunction(() => window.__lastExport && window.__lastExport.bytes > 0, null, { timeout: 60000 });
    await expect(page.locator('#ex-step')).toContainText('소리 포함');
    await page.evaluate(() => window.__exportUI.close());
  });

  test('프로젝트 파일 왕복: 소리 레이어·에셋·설정이 그대로', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__addAudioFile));
    const id = await addAudio(page, 0.5);
    const r = await page.evaluate(async (id) => {
      const PF = await import('/src/core/io/project-file.js');
      const doc = structuredClone(window.__store.get());
      doc.layers[id].audio.start = -3;
      const file = JSON.parse(JSON.stringify(await PF.buildProjectFile(doc)));   // 파일로 썼다 읽은 것과 같게
      const back = await PF.importProjectFile(file);
      const d2 = back.doc;
      const l2 = d2.layers[id];
      const hasBytes = !!file.assets[l2.assetId]?.data;
      return { type: l2?.type, start: l2?.audio?.start, vol: l2?.audio?.volume?.value, assetType: d2.assets?.[l2?.assetId]?.type, dur: d2.assets?.[l2?.assetId]?.durationMs, ver: d2.version, hasBytes };
    }, id);
    expect(r).toEqual({ type: 'audio', start: -3, vol: 1, assetType: 'audio/wav', dur: 500, ver: 16, hasBytes: true });   // R49: 문서 16
  });

  test('복제해도 소리 설정이 따라간다', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__addAudioFile));
    const id = await addAudio(page, 0.5);
    const r = await page.evaluate((id) => {
      window.__store.apply({ type: 'setLayer', id, patch: { audio: { ...window.__store.get().layers[id].audio, start: 7, muted: true } } });
      window.__store.apply({ type: 'duplicateLayers', ids: [id] });
      const d = window.__store.get();
      const dup = Object.values(d.layers).find((l) => l.type === 'audio' && l.id !== id);
      return { start: dup.audio.start, muted: dup.audio.muted, asset: dup.assetId === d.layers[id].assetId, sameObj: dup.audio === d.layers[id].audio };
    }, id);
    expect(r).toEqual({ start: 7, muted: true, asset: true, sameObj: false });
  });
});
