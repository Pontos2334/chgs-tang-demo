import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const { unzipSync, strFromU8 } = require('fflate');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
});
async function ready(page) {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toHaveCount(0);
  await expect(page.locator('#map .leaflet-pane').first()).toBeAttached();
}
async function searchPlace(page, query, match) {
  await page.locator('#search-input').fill(query);
  const options = page.locator('#search-results [role=option]');
  await expect(options.first()).toBeVisible();
  await (match ? options.filter({ hasText: match }).first() : options.first()).click();
  await expect(page.locator('.notes-section')).toBeVisible();
  await expect(page.locator('.notes-state')).not.toHaveText('正在加载笔记…');
}

test('same-name selection is exact and its popup stays open', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page);
  await searchPlace(page, '长安县', '太原');
  await expect(page.locator('.learn-facts')).toContainText('太原');
  await expect(page.locator('#learning-body')).not.toContainText('汉唐时期尤其重要');
  await expect(page.locator('.leaflet-popup-content')).toContainText('太原');
  await page.waitForTimeout(4800);
  await expect(page.locator('.leaflet-popup-content')).toContainText('太原');
  await page.locator('.popup-jump-btn').click();
  await expect(page.locator('#current-year')).toContainText('417');
  expect(errors).toEqual([]);
});

test('notes survive place switches, refresh and a failed save', async ({ page }) => {
  await ready(page);
  await searchPlace(page, '长安县', '西安');
  await page.locator('.notes-new summary').click();
  await page.locator('.notes-new .nf-title').fill('不会丢失的草稿');
  await page.locator('.notes-new .nf-body').fill('第一行\n第二行，切换地点后继续写。');
  await searchPlace(page, '成都');
  await searchPlace(page, '长安县', '西安');
  await expect(page.locator('.notes-new .nf-title')).toHaveValue('不会丢失的草稿');
  await page.reload(); await expect(page.locator('#app-loading')).toHaveCount(0);
  await searchPlace(page, '长安县', '西安');
  await expect(page.locator('.notes-new .nf-body')).toHaveValue('第一行\n第二行，切换地点后继续写。');
  await page.route('**/api/notes', async route => { if (route.request().method() === 'POST') await route.abort('failed'); else await route.continue(); });
  await page.locator('.notes-new .nf-save').click();
  await expect(page.locator('.notes-new .inline-error')).toBeVisible();
  await expect(page.locator('.notes-new .nf-title')).toHaveValue('不会丢失的草稿');
  await expect(page.locator('.notes-new .nf-save')).toBeEnabled();
});

test('a slow note save preserves newer edits and prevents resubmission after switching places', async ({ page }) => {
  await ready(page);
  await searchPlace(page, '长安县', '西安');
  await page.locator('.notes-new summary').click();
  await page.locator('.notes-new .nf-title').fill('慢速提交的笔记 A');
  await page.locator('.notes-new .nf-body').fill('已经提交的正文 A');
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const pending = new Promise(resolve => { started = resolve; });
  let posts = 0;
  const handler = async route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++; started(); await gate; await route.continue();
  };
  await page.route('**/api/notes', handler);
  try {
    await page.locator('.notes-new .nf-save').click(); await pending;
    await searchPlace(page, '成都');
    await searchPlace(page, '长安县', '西安');
    await page.locator('.notes-new .nf-title').fill('切换后继续写的 B');
    await page.locator('.notes-new .nf-body').fill('不能被旧响应清除的正文 B');
    await page.locator('.notes-new .nf-save').click();
    await expect(page.locator('.notes-new .inline-error')).toContainText('正在保存');
    expect(posts).toBe(1);
    release();
    await expect(page.locator('#toast')).toContainText('笔记已保存');
    await page.reload(); await expect(page.locator('#app-loading')).toHaveCount(0);
    await searchPlace(page, '长安县', '西安');
    await expect(page.locator('.notes-new .nf-title')).toHaveValue('切换后继续写的 B');
    await expect(page.locator('.notes-new .nf-body')).toHaveValue('不能被旧响应清除的正文 B');
    await expect(page.locator('.note-title').filter({ hasText: '慢速提交的笔记 A' })).toHaveCount(1);
  } finally { release(); await page.unroute('**/api/notes', handler); }
});

test('my export and ZIP backup contain saved work and image bytes', async ({ page, request }) => {
  const response = await request.post('/api/custom-points', { data: { name: '自动测试地点', start_year: 700, end_year: 800, dynasty: '唐', type: '县', lng: 109, lat: 34 } });
  expect(response.status()).toBe(201); const point = await response.json();
  const noteResponse = await request.post('/api/notes', { data: { custom_point_id: point.properties._id, title: '备份验证', body: '正文完整保存' } });
  expect(noteResponse.status()).toBe(201); const note = await noteResponse.json();
  const bytes = Buffer.concat([png, Buffer.alloc(256 * 1024)]);
  const upload = await request.post('/api/images', { multipart: { note_id: String(note.id), file: { name: 'large.png', mimeType: 'image/png', buffer: bytes } } });
  expect(upload.status(), await upload.text()).toBe(201);
  await ready(page); await page.locator('#tab-editor').click();
  await page.locator('#export-scope').selectOption('mine');
  const downloadEvent = page.waitForEvent('download'); await page.locator('#export-btn').click();
  const download = await downloadEvent; const stream = await download.createReadStream();
  const chunks = []; for await (const chunk of stream) chunks.push(chunk);
  const exported = JSON.parse(Buffer.concat(chunks).toString());
  expect(exported.features.some(feature => feature.properties.name === '自动测试地点')).toBe(true);
  expect(exported.features.every(feature => !Object.keys(feature.properties).some(key => key.startsWith('_')))).toBe(true);
  const backup = await request.get('/api/backup'); expect(backup.status()).toBe(200);
  const archive = unzipSync(new Uint8Array(await backup.body()));
  const data = JSON.parse(strFromU8(archive['personal-data.json']));
  expect(data.custom_points.some(item => item.name === '自动测试地点')).toBe(true);
  expect(data.notes.some(item => item.title === '备份验证')).toBe(true);
  const images = Object.entries(archive).filter(([name]) => name.startsWith('uploads/'));
  expect(images.some(([,content]) => content.length === bytes.length)).toBe(true);
});

test('keyboard controls do not change years outside the timeline', async ({ page }) => {
  await ready(page);
  const year = await page.locator('#current-year').textContent();
  await page.locator('#tab-layers').focus(); await page.keyboard.press('ArrowRight');
  await expect(page.locator('#tab-figures')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#current-year')).toHaveText(year);
  await page.locator('#figure-dynasty').focus(); await page.keyboard.press('ArrowRight');
  await expect(page.locator('#current-year')).toHaveText(year);
  await page.locator('#year-jump-input').fill(''); await page.locator('#year-jump-input').press('Enter');
  await expect(page.locator('#current-year')).toHaveText(year);
  await page.locator('#year-jump-input').fill('618'); await page.locator('#year-jump-input').press('Enter');
  await expect(page.locator('#current-year')).toContainText('618');
});

test('disabled region layer is not downloaded and unavailable basemaps stay disabled', async ({ page }) => {
  const regions = []; page.on('request', request => { if (request.url().includes('/regions/')) regions.push(request.url()); });
  await ready(page);
  await page.waitForTimeout(1300);
  expect(regions).toHaveLength(0);
  await page.locator('#year-jump-input').fill('1700'); await page.locator('#year-jump-input').press('Enter');
  await expect(page.locator('#chk-histbase')).toBeDisabled();
  await expect(page.locator('#histbase-hint')).toContainText('尚未');
});

test('mobile map keeps the map usable and drawers can reopen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await ready(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await page.locator('#map').boundingBox()).width).toBeGreaterThanOrEqual(380);
  await page.locator('#sidebar-toggle').click(); await expect(page.locator('#sidebar')).toBeVisible();
  await page.locator('#sidebar-toggle').click(); await expect(page.locator('#sidebar')).not.toBeVisible();
  await page.locator('#learning-open-btn').click(); await expect(page.locator('#learning-panel')).toBeVisible();
  await page.locator('#learning-toggle').click(); await expect(page.locator('#learning-panel')).not.toBeVisible();
  await page.locator('#learning-open-btn').click(); await expect(page.locator('#learning-panel')).toBeVisible();
  await page.screenshot({ path: 'test-results/map-mobile.png' });
});

test('simplified figure search supports keyboard selection and keeps exploration on resize', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/figures.html');
  await page.locator('#fp-search-input').fill('苏轼');
  await expect(page.locator('#fp-results [role=option]').first()).toContainText('蘇軾');
  await page.locator('#fp-search-input').press('ArrowDown'); await page.locator('#fp-search-input').press('Enter');
  await expect(page.locator('#fp-detail-body')).toContainText('蘇軾');
  await expect(page).toHaveURL(/id=3/);
  await page.goto('/figures.html?id=1');
  await expect(page.locator('#fp-detail-body')).toContainText('李白');
  await page.waitForFunction(async () => { const graph = await import('/src/figureGraph.js'); return graph.getGraphData().nodes.length >= 2; });
  await page.evaluate(async () => { const graph = await import('/src/figureGraph.js'); await graph.expandNode(2); });
  const before = await page.evaluate(async () => { const graph = await import('/src/figureGraph.js'); return graph.getGraphData().nodes.length; });
  expect(before).toBeGreaterThanOrEqual(3);
  await page.setViewportSize({ width: 1000, height: 750 });
  await expect.poll(() => page.evaluate(async () => { const graph = await import('/src/figureGraph.js'); return graph.getGraphData().nodes.length; })).toBe(before);
  expect(errors).toEqual([]);
});

test('mobile graph has usable canvas and accessible filter/detail drawers', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/figures.html?id=1');
  await expect(page.locator('#fp-detail-body')).toContainText('李白');
  if (await page.locator('#fp-backdrop').isVisible()) await page.locator('#fp-backdrop').click({ position: { x: 8, y: 200 } });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await page.locator('#fp-canvas-wrap').boundingBox()).width).toBeGreaterThanOrEqual(380);
  await page.locator('#fp-filter-toggle').click(); await expect(page.locator('#fp-side')).toBeVisible();
  await page.locator('#fp-filter-toggle').click(); await expect(page.locator('#fp-side')).not.toBeVisible();
  await page.locator('#fp-detail-toggle').click(); await expect(page.locator('#fp-detail')).toBeVisible();
  await page.screenshot({ path: 'test-results/figures-mobile.png' });
});

test('startup failure provides a working reload action', async ({ page }) => {
  await page.route(/\/src\/main\.js(?:\?.*)?$/, route => route.abort('failed'));
  await page.goto('/');
  await expect(page.locator('#app-loading')).toHaveAttribute('role', 'alert');
  await expect(page.locator('.loading-text')).toContainText('未能加载');
  await page.unroute(/\/src\/main\.js(?:\?.*)?$/);
  await page.locator('.loading-retry').click();
  await expect(page.locator('#app-loading')).toHaveCount(0);
});

test('view state restores and shared links retain the selected historical record', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await ready(page);
  await page.locator('#map-compare').check();
  await page.locator('#basemap-left').selectOption('terrain');
  await page.locator('#year-jump-input').fill('700');
  await page.locator('#year-jump-input').press('Enter');
  await searchPlace(page, '长安县', '太原');
  await page.locator('.app-menu > summary').click();
  await page.locator('#map-share-view').click();
  const shared = await page.evaluate(() => navigator.clipboard.readText());
  const params = new URL(shared).searchParams;
  expect(params.get('year')).toBe('700');
  expect(params.get('split')).toBe('1');
  expect(params.get('left')).toBe('terrain');
  expect(params.get('place')).toMatch(/^history:/);
  await page.reload();
  await expect(page.locator('#app-loading')).toHaveCount(0);
  await expect(page.locator('#current-year')).toContainText('700');
  await expect(page.locator('#map-compare')).toBeChecked();
  await expect(page.locator('#basemap-left')).toHaveValue('terrain');
  await page.goto(shared);
  await expect(page.locator('.learn-facts')).toContainText('太原');
  await page.screenshot({ path: 'test-results/map-desktop.png' });
});

test('new point form keeps a failed save as a recoverable draft', async ({ page }) => {
  await ready(page);
  await page.locator('.leaflet-pm-icon-marker').click();
  await page.locator('#map').hover({ position: { x: 180, y: 170 } });
  await expect.poll(() => page.locator('img.leaflet-marker-icon').first().evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.locator('#map').click({ position: { x: 180, y: 170 } });
  await expect(page.locator('#ef-start')).toHaveValue('741');
  await page.locator('#ef-name').fill('浏览器草稿地点');
  await page.locator('#ef-note').fill('关闭表单后仍可继续');
  await page.route('**/api/custom-points', async route => {
    if (route.request().method() === 'POST') await route.abort('failed');
    else await route.continue();
  });
  await page.locator('#ef-save').click();
  await expect(page.locator('.editor-form .inline-error')).toBeVisible();
  await expect(page.locator('#ef-name')).toHaveValue('浏览器草稿地点');
  await page.locator('#ef-cancel').click();
  await expect(page.locator('.editor-form')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#sidebar-toggle').click();
  await page.locator('#tab-editor').click();
  await page.locator('#restore-point-draft').click();
  await expect(page.locator('#sidebar')).not.toBeVisible();
  await expect(page.locator('#learning-panel')).not.toBeVisible();
  await expect(page.locator('.leaflet-popup')).toHaveCSS('opacity', '1');
  await expect(page.locator('.editor-form')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.leaflet-control-zoom')).not.toBeVisible();
  await expect(page.locator('#ef-name')).toHaveValue('浏览器草稿地点');
  await expect(page.locator('#ef-note')).toHaveValue('关闭表单后仍可继续');
  await page.screenshot({ path: 'test-results/point-form-mobile.png' });
  await page.unroute('**/api/custom-points');
  await page.locator('#ef-save').click();
  await expect(page.locator('.editor-form')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/map-mobile-clear.png' });
});
