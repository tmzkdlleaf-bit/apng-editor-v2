// 화면 검수용 스크린샷(다크·라이트) → docs/screens/. 단언 최소, 파일 생성이 목적.
// item 13: 빈 선택·이미지·글자(끝까지 스크롤)·이펙트·드롭다운·추가 메뉴·모션 갤러리·이펙트 갤러리·
//   내보내기(결과 후)·프로젝트 목록·단축키 안내·레이어 행 호버·타임라인 키·클립.
import { test, expect } from './helpers/fixtures.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
// 기본(npm test)은 커밋되지 않는 test-results/screens/ 에 찍는다(.gitignore 됨).
// docs/screens/ 는 문서용 — npm run screens(SCREENS_DOCS=1)일 때만 갱신한다.
const OUT = process.env.SCREENS_DOCS
  ? join(__dir, '..', 'docs', 'screens')
  : join(__dir, '..', 'test-results', 'screens');

test.use({ viewport: { width: 1400, height: 900 } });

async function setTheme(page, theme) {
  await page.evaluate((t) => {
    try { localStorage.setItem('apng2.theme', t); } catch {}
    document.documentElement.setAttribute('data-theme', t);
  }, theme);
  await page.waitForTimeout(80);
}
function layerOfType(page, type) {
  return page.evaluate((t) => {
    const doc = window.__store.get();
    return Object.keys(doc.layers).find((id) => doc.layers[id]?.type === t) ?? null;
  }, type);
}
async function select(page, id) {
  await page.evaluate((i) => window.__editorState.set({ selection: i ? [i] : [], cameraActive: false }), id);
  await page.waitForTimeout(120);
}

for (const theme of ['dark', 'light']) {
  test(`화면 검수 스크린샷 — ${theme}`, async ({ page }) => {
    const shot = (name) => page.screenshot({ path: join(OUT, `${theme}-${name}.png`) });

    await page.goto('/?demo=1');
    await page.waitForFunction(() => !!(window.__store && window.__stage && window.__exportUI), null, { timeout: 30000 });
    await page.waitForTimeout(300);
    await setTheme(page, theme);

    // 01 빈 선택
    await select(page, null);
    await shot('01-empty');

    // 02 이미지 선택
    const imgId = await layerOfType(page, 'image');
    if (imgId) { await select(page, imgId); await shot('02-image'); }

    // 03 글자 선택 — 속성 패널 끝까지 스크롤
    const textId = await layerOfType(page, 'text');
    if (textId) {
      await select(page, textId);
      await page.evaluate(() => {
        for (const h of document.querySelectorAll('[data-region="inspector"] .inspector-section.collapsed .inspector-section-header')) h.click();
        const sc = document.querySelector('[data-region="inspector"] .inspector-scroll'); if (sc) sc.scrollTop = sc.scrollHeight;
      });
      await page.waitForTimeout(120);
      await shot('03-text');
    }

    // 04 이펙트 선택
    const fxId = await layerOfType(page, 'effect');
    if (fxId) { await select(page, fxId); await shot('04-effect'); }

    // 05 블렌드 드롭다운 열림
    await select(page, imgId || (await page.evaluate(() => window.__store.get().order[0])));
    const blend = page.locator('.inspector-section .dropdown').first();
    if (await blend.count()) {
      await blend.scrollIntoViewIfNeeded();
      await blend.click();
      await page.waitForTimeout(120);
      await shot('05-dropdown');
      await page.keyboard.press('Escape');
    }

    // 06 레이어 추가 메뉴
    await page.click('.tl-layers-head .tl-add-btn');
    await page.waitForTimeout(120);
    await shot('06-addmenu');

    // 07 이펙트 갤러리(큰 창) — 추가 메뉴에서 이펙트
    const fxItem = page.locator('.layer-add-item[data-kind="effect"]');
    if (await fxItem.count()) {
      await fxItem.click();
      await page.waitForSelector('.gallery-panel', { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(200);
      await shot('07-effect-gallery');
      await page.keyboard.press('Escape');
    } else { await page.keyboard.press('Escape'); }

    // 08 모션 갤러리(큰 창) — 레이어 선택 후 움직임 섹션에서 모션 추가
    await select(page, imgId || (await page.evaluate(() => window.__store.get().order[0])));
    const addMotion = page.getByText('+ 모션 추가').first();
    if (await addMotion.count()) {
      await addMotion.scrollIntoViewIfNeeded();
      await addMotion.click();
      await page.waitForSelector('.gallery-panel', { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(200);
      await shot('08-motion-gallery');
      await page.keyboard.press('Escape');
    }

    // 09 레이어 행에 마우스 올린 상태(눈·잠금 아이콘 확인)
    const firstRow = page.locator('.tl-row[data-kind="layer"]').first();
    if (await firstRow.count()) { await firstRow.hover(); await page.waitForTimeout(80); await shot('09-row-hover'); }

    // 10 타임라인 키·클립이 있는 상태 — 타임라인 맨 위(보이는) 행에 넣어 화면에 나오게.
    const keyId = await page.evaluate(() => document.querySelector('.tl-row[data-kind="layer"]')?.dataset.id
      ?? window.__store.get().order[window.__store.get().order.length - 1]);
    await page.evaluate(async (id) => {
      window.__store.apply({ type: 'setProp', id, path: 'transform.x', value: 100, f: 0 });
      window.__store.apply({ type: 'setProp', id, path: 'transform.x', value: 300, f: 12 });
      try {
        const { createClip } = await import('/src/core/doc/schema.js');
        const { getMotion } = await import('/src/motions/registry.js');
        const clip = createClip(getMotion('test-float'), { start: 4 });
        window.__store.apply({ type: 'addClip', id, clip });
      } catch {}
    }, keyId);
    await select(page, keyId);
    await page.waitForTimeout(150);
    await shot('10-timeline-keys');

    // 11 내보내기 창(결과·미리보기 나온 뒤)
    await page.keyboard.press('Control+e');
    await expect(page.locator('.export-modal')).toBeVisible();
    // 미리보기 이미지가 뜰 때까지(인코딩 완료) 최대 8초 대기
    await page.waitForFunction(() => {
      const img = document.querySelector('.export-modal img');
      return img && img.getAttribute('src') && img.getAttribute('src').startsWith('blob:');
    }, null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(200);
    await shot('11-export');
    // 11b·11c R35 영상(MP4): 형식을 MP4 로 → 설정 칸, 내보낸 뒤 영상 미리보기
    const mp4Btn = page.locator('.ex-seg-btn[data-format="mp4"]');
    if (await mp4Btn.isEnabled()) {
      await mp4Btn.click();
      await page.waitForFunction(() => /예상/.test(document.querySelector('#ex-size')?.textContent ?? ''), null, { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(800);
      await shot('11b-export-mp4');
      await page.evaluate(() => { window.__lastExport = null; });
      await page.click('#ex-run');
      await page.waitForFunction(() => window.__lastExport && window.__lastExport.bytes > 0, null, { timeout: 60000 }).catch(() => {});
      await page.evaluate(() => { const v = document.querySelector('video.ex-preview-video'); if (v) { v.pause(); v.currentTime = 0.5; } });
      await page.waitForTimeout(400);
      await shot('11c-export-mp4-done');
      await page.click('.ex-seg-btn[data-format="apng"]');   // 다음 실행을 위해 형식 되돌리기
      await page.waitForTimeout(200);
    }
    await page.keyboard.press('Escape');

    // 16 R36 소리 레이어 — 타임라인 파형 + 속성 탭 "소리" 섹션 (찍은 뒤 되돌림)
    const wav = await page.evaluateHandle(() => {
      const sr = 48000, n = sr * 4, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
      const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      w(36, 'data'); v.setUint32(40, n * 2, true);
      // 박자처럼 0.25초마다 커졌다 작아지는 소리
      for (let i = 0; i < n; i++) { const t = i / sr; const env = Math.exp(-((t % 0.25) * 18)); v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * 220 * t) * 20000 * env), true); }
      return new File([buf], '배경음악.wav', { type: 'audio/wav' });
    });
    const depth0 = await page.evaluate(() => window.__store.undoDepth());
    const audioId = await page.evaluate((f) => window.__addAudioFile?.(f), wav);
    if (audioId) {
      await page.locator('.panel-tab[data-tab-id="props"]').click({ timeout: 3000 }).catch(() => {});
      // R37: 박자 찾기 + 장면 표시 하나(프레임 6)
      await page.locator('.audio-beat-find').click({ timeout: 3000 }).catch(() => {});
      await page.waitForFunction((id) => !!window.__store.get().layers[id]?.audio?.beat, audioId, { timeout: 5000 }).catch(() => {});
      await page.evaluate(() => window.__store.apply({ type: 'toggleMarker', f: 6 }));
      await page.waitForTimeout(500);
      await shot('16-audio');
      await page.evaluate((d0) => { while (window.__store.undoDepth() > d0) window.__store.undo(); window.__editorState.set({ selection: [] }); }, depth0);
      await page.waitForTimeout(150);
    }

    // 12 단축키 안내 — 메뉴 막대 "도움말 › 단축키 안내"(R23c)
    const helpTop = page.locator('.menu-top', { hasText: '도움말' });
    if (await helpTop.count()) {
      await helpTop.click();
      await page.locator('.menu-item', { hasText: '단축키 안내' }).click();
      await page.waitForSelector('.help-modal', { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(150);
      await shot('12-shortcuts');
      await page.keyboard.press('Escape');
    }

    // 13 프로젝트 목록 — 일반 모드로 전환해 라이브러리 열기(데모에는 저장 프로젝트가 없음)
    await page.evaluate(() => { try { localStorage.setItem('apng2.onboarded', '1'); } catch {} }); // 온보딩 말풍선 안 뜨게
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__stage), null, { timeout: 30000 });
    await page.waitForTimeout(300);
    const projBtn = page.locator('.project-name-btn');
    if (await projBtn.count()) {
      await projBtn.click();
      const lib = page.locator('[data-act="library"]');
      if (await lib.count()) {
        await lib.click();
        await page.waitForTimeout(300);
      }
      await shot('13-projects');
      await page.keyboard.press('Escape');   // 라이브러리 닫기
      await page.waitForTimeout(120);
    }

    // 14 메뉴 막대 "파일" 열림 (R23d — 드롭다운이 도구 막대에 가려지지 않고 맨 위에 보이는지)
    const fileTop = page.locator('.menu-top', { hasText: '파일' });
    if (await fileTop.count()) {
      await fileTop.click();
      await page.waitForTimeout(120);
      await shot('14-menu-open');

      // 15 "새 장면" 창 (R23d — 가운데에 모양 갖춰 뜨는지)
      const ns = page.locator('.menu-item', { hasText: '새 장면' });
      if ((await ns.count()) && (await ns.isEnabled())) {
        await ns.click();
        await page.waitForSelector('.newscene-modal', { timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(150);
        await shot('15-newscene');
        await page.keyboard.press('Escape');
      } else {
        await page.keyboard.press('Escape');
      }
    }
  });
}
