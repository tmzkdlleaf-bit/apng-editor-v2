// R35 UI — 내보내기 창에서 MP4 고르기 → 예상 용량·화질·빈 곳 색 표시 → 저장 → 영상 미리보기. 미지원 브라우저면 버튼이 꺼진다.
import { test, expect } from './helpers/fixtures.js';

async function addShape(page) {
  await page.evaluate(async () => {
    const { createLayer } = await import('/src/core/doc/schema.js');
    const s = createLayer('shape', { name: '네모' });
    s.shape = { kind: 'rect', w: 60, h: 60, fill: '#30a0ff', stroke: null };
    s.transform.x.value = window.__store.get().meta.width / 2;
    s.transform.y.value = window.__store.get().meta.height / 2;
    window.__store.apply({ type: 'addLayer', layer: s, index: 0 });
  });
}

test.describe('R35 영상 내보내기 UI', () => {
  test('MP4 고르기 → 설정 칸 → 저장 → 영상 미리보기', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__exportUI));
    await addShape(page);
    await page.evaluate(() => window.__exportUI.open());
    await page.waitForFunction(() => window.__exportUI.depsReady());

    await page.click('.ex-seg-btn[data-format="mp4"]');
    await expect(page.locator('.ex-seg-btn[data-format="mp4"]')).toHaveClass(/is-on/);
    // 영상에 맞는 칸만: 화질·빈 곳 색이 있고, 반복·투명 여백·목표 맞추기·함께 만들기는 없다.
    await expect(page.locator('.ex-dd[data-dd="videoQuality"]')).toBeVisible();
    await expect(page.locator('input[data-k="fillColor"]')).toBeVisible();
    await expect(page.locator('input[data-k="trim"]')).toBeHidden();
    await expect(page.locator('input[data-k="loopMode"]').first()).toBeHidden();
    await expect(page.locator('#ex-fit')).toBeHidden();
    await expect(page.locator('.ex-together-ctl')).toHaveCount(0);
    await expect(page.locator('#ex-size')).toContainText('예상');

    await page.evaluate(() => { window.__lastExport = null; });
    await page.click('#ex-run');
    await page.waitForFunction(() => window.__lastExport && window.__lastExport.bytes > 0, null, { timeout: 60000 });
    const r = await page.evaluate(() => window.__lastExport);
    expect(r.filename.endsWith('.mp4')).toBe(true);
    expect(r.mime).toBe('video/mp4');
    await expect(page.locator('video.ex-preview-video')).toBeVisible();
    await expect(page.locator('img.ex-preview')).toBeHidden();
    await expect(page.locator('#ex-step')).toContainText('저장 완료');

    // 다른 형식으로 돌아가면 그림 미리보기로 돌아온다.
    await page.click('.ex-seg-btn[data-format="apng"]');
    await expect(page.locator('img.ex-preview')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('video.ex-preview-video')).toBeHidden();
    await page.evaluate(() => window.__exportUI.close());
  });

  test('영상 압축이 없는 브라우저: MP4 버튼이 꺼지고 이유가 보인다', async ({ page }) => {
    await page.addInitScript(() => { delete window.VideoEncoder; });
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__exportUI));
    await page.evaluate(() => window.__exportUI.open());
    await page.waitForFunction(() => window.__exportUI.depsReady());
    const btn = page.locator('.ex-seg-btn[data-format="mp4"]');
    await expect(btn).toBeDisabled();
    await expect(btn).toHaveAttribute('title', /설치형 앱/);
    await page.evaluate(() => window.__exportUI.close());
  });

  test('영상 용도 프리셋을 고르면 MP4 로 바뀐다', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!(window.__store && window.__exportUI));
    await page.evaluate(() => window.__exportUI.open());
    await page.waitForFunction(() => window.__exportUI.depsReady());
    await page.locator('.ex-dd[data-dd="presetId"] button').first().click();
    await page.getByRole('option', { name: '영상 (MP4)' }).click();
    await expect(page.locator('.ex-seg-btn[data-format="mp4"]')).toHaveClass(/is-on/);
    const st = await page.evaluate(() => window.__exportUI.getState());
    expect(st.format).toBe('mp4');
    await page.evaluate(() => window.__exportUI.close());
  });
});

test('영상에는 반복 이음새 경고를 띄우지 않는다', async ({ page }) => {
  await page.goto('/?demo=1');
  await page.waitForFunction(() => !!(window.__store && window.__exportUI));
  await page.evaluate(() => window.__exportUI.open());
  await page.waitForFunction(() => window.__exportUI.depsReady());
  await page.click('.ex-seg-btn[data-format="apng"]');
  const apngWarn = await page.locator('#ex-warn').textContent();
  await page.click('.ex-seg-btn[data-format="mp4"]');
  await expect(page.locator('#ex-warn')).not.toContainText('루프 이음새');
  await page.evaluate(() => window.__exportUI.close());
  expect(typeof apngWarn).toBe('string');
});
